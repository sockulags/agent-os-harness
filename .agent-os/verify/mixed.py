"""Time the queue ownership check independently of checkout and adoption."""
import os, json, hashlib, shutil, subprocess as sp, tempfile, sys, platform, statistics, time, ctypes
from pathlib import Path
server=sys.argv[1]
temp=Path(os.environ['RUNNER_TEMP'])
base='505f4c2ce6a8afe4c5c11a86c78fc4bf54611fa9'
next_rev='0bcfd6806b8028f27a2dd38600d82e74b3378d4e'
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
result=dict(server=server,platform=platform.platform(),git=sp.check_output(['git','--version'],text=True).strip(),fixture=fixture,revisions={'base':base,'candidate':next_rev},binaries={},measurements=[])
K=ctypes.WinDLL('kernel32',use_last_error=True)
K.CreateJobObjectW.restype=ctypes.c_void_p
class Metrics(ctypes.Structure):
    _fields_=[(x,ctypes.c_int64) for x in ['user','kernel','user_period','kernel_period']]+[(x,ctypes.c_uint32) for x in ['faults','processes','active','terminated']]
def measure(argv,env=None):
    h=ctypes.c_void_p(K.CreateJobObjectW(None,None))
    assert h.value
    gate='import subprocess,sys;assert input()=="start";sys.exit(subprocess.run(sys.argv[1:]).returncode)'
    try:
        with sp.Popen([sys.executable,'-c',gate,*argv],stdin=sp.PIPE,stdout=sp.PIPE,text=True,env=env) as child:
            if not K.AssignProcessToJobObject(h,ctypes.c_void_p(int(child._handle))):
                child.kill()
                raise ctypes.WinError(ctypes.get_last_error())
            start=time.monotonic()
            stdout=child.communicate('start\n',timeout=440)[0]
            elapsed=time.monotonic()-start
            assert child.returncode==0,stdout[-300:]
            info=Metrics()
            for _ in range(100):
                assert K.QueryInformationJobObject(h,1,ctypes.byref(info),ctypes.sizeof(info),None)
                if not info.active: break
                time.sleep(.02)
            assert info.processes>=2 and not info.active and info.user>0
            assert ctypes.sizeof(ctypes.c_size_t)==8
            extended=(ctypes.c_uint64*18)()
            assert K.QueryInformationJobObject(h,9,ctypes.byref(extended),ctypes.sizeof(extended),None)
            assert extended[17]>0
            return stdout,dict(user=info.user/1e7,kernel=info.kernel/1e7,processes=info.processes,wall=elapsed,peak_commit_bytes=extended[17])
    finally:
        K.CloseHandle(h)

with tempfile.TemporaryDirectory(dir=temp) as r:
    root=Path(r)
    copy=root/'source'
    sp.run(['git','clone','--quiet','--local','--no-hardlinks','--no-checkout','.',copy],check=True)
    for key,rev in result['revisions'].items():
        sp.run(['git','checkout','--detach','-q',rev],cwd=copy,check=True)
        assert sp.check_output(['git','rev-parse','HEAD'],cwd=copy,text=True).strip()==rev
        shutil.copyfile('.agent-os/verify/mixed.rs',copy/'crates/core/examples/mixed.rs')
        sp.run(['cargo','build','--locked','-p','harness-core','--example','mixed'],cwd=copy,env=dict(os.environ,CARGO_TARGET_DIR=str(Path.cwd()/'target'),CARGO_PROFILE_DEV_DEBUG='0'),check=True)
        binary=root/(key+'.exe')
        shutil.copyfile('target/debug/examples/mixed.exe',binary)
        result['binaries'][key]=hashlib.sha256(binary.read_bytes()).hexdigest()
    assert len(set(result['binaries'].values()))==2
    projects=[]
    for i in range(4):
        p=root/('project '+str(i))
        sp.run(['git','clone','--quiet','--local','--no-hardlinks','--no-checkout','.',p],check=True)
        sp.run(['git','checkout','--detach','-q',fixture],cwd=p,check=True)
        assert len(sp.check_output(['git','ls-files','-z'],cwd=p).rstrip(b'\x00').split(b'\x00'))==495
        projects.append(p)
    assert len(set((d/'README.md').stat().st_ino for d in projects))==4
    for i,key in enumerate(['base','candidate','candidate','base']):
        cmd=[root/(key+'.exe'),*projects]
        out,m=measure(cmd)
        rows=[list(map(float,l.split())) for l in out.splitlines()]
        assert [r[0] for r in rows]==list(range(23))
        result['measurements'].append(dict(key=key,metrics=m,rows=rows))
    result['git_calls']={}
    for key in result['revisions']:
        trace=root/(key+'.trace')
        sp.run([root/(key+'.exe'),*projects],env=dict(os.environ,GIT_TRACE2_EVENT=trace.as_posix()),check=True,stdout=sp.DEVNULL)
        calls=sum(json.loads(line).get('name')=='rev-parse' for line in trace.read_text('utf-8').splitlines() if '"cmd_name"' in line)
        result['git_calls'][key]=calls
        assert calls==(92 if key=='base' else 23),calls
    for p in projects:
        assert sp.check_output(['git','status','--porcelain'],cwd=p)==b''
        assert sp.check_output(['git','rev-parse','HEAD'],cwd=p,text=True).strip()==fixture
Path('mixed.json').write_text(json.dumps(result,indent=2))
