"""Compare the same three linked worktrees on the same host, alternating test order."""
import ctypes, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
temp=Path(os.environ['RUNNER_TEMP'])
assert __debug__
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
            assert info.processes>=8 and not info.active, (info.processes,info.active)
            assert ctypes.sizeof(ctypes.c_size_t)==8
            counts=(ctypes.c_uint64*12)()
            assert K.QueryInformationJobObject(h,8,ctypes.byref(counts),ctypes.sizeof(counts),None)
            extended=(ctypes.c_uint64*18)()
            assert K.QueryInformationJobObject(h,9,ctypes.byref(extended),ctypes.sizeof(extended),None)
            assert extended[17]>0
            return stdout,dict(write_bytes=counts[10],user=info.user/1e7,kernel=info.kernel/1e7,processes=info.processes,wall=elapsed,peak_commit_bytes=extended[17])
    finally:
        K.CloseHandle(h)

bins={k:Path(sys.argv[i+1]).resolve() for i,k in enumerate(['before','after'])}
report=dict(platform=platform.platform(),cpus=os.cpu_count(),git=sp.check_output(['git','--version'],text=True).strip(),binaries={k:hashlib.sha256(v.read_bytes()).hexdigest() for k,v in bins.items()},samples=[])
assert report['binaries']['before']!=report['binaries']['after']
with tempfile.TemporaryDirectory(dir=temp) as t:
    base=Path(t)
    def git(*args,here=base):
        return sp.check_output(['git',*args],cwd=here,timeout=90)
    git('init','-q')
    for path in ['staged','unstaged','gone']:
        (base/path).write_text('old')
    git('add','.')
    git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','initial')
    env=dict(os.environ,STAMP_PROJECTS=t)
    for i in range(3):
        git('worktree','add','--quiet','--detach',f'copy-{i}','HEAD')
    for count in (0,4096):
        for i in range(3):
            root=base/f'copy-{i}'
            if count:
                (root/'gone').unlink()
                (root/'staged').write_text(f'changed-{i}')
                git('add','staged',here=root)
                (root/'unstaged').write_text('changed')
                for j in range(32):
                    folder=root/f'generated-{j}'
                    folder.mkdir()
                    for k in range(count//32):
                        (folder/f'file {k}.txt').write_text(f'value-{i}-{j}-{k}')
            assert len(git('status','--porcelain=v1','-z','-uall','--no-renames',here=root).split(b'\0'))-1==(count+3 if count else 0)
        expected=None
        for i in range(23):
            for side in (['after','before'] if i%2 else ['before','after']):
                out,cost=measure([bins[side],'--exact','parallel_stamps','--nocapture'],env)
                row,=[l for l in out.splitlines() if l.startswith('STAMPS ')]
                _,ms,*stamps=row.split()
                if expected is None:expected=stamps
                assert stamps==expected and len(set(stamps))==3
                report['samples'].append(dict(mode=side,untracked=count,index=i,ms=float(ms),stamps=stamps,**cost))
        print(count,'OK',flush=True)
for group in (0,4096):
    for mode in bins:
        series=[s for s in report["samples"] if s["mode"]==mode and s["untracked"]==group and s["index"]>=3]
        assert len(series)==20 and sum(s["user"] for s in series)>0 and sum(s["kernel"] for s in series)>0
Path('stamp-cost.json').write_text(json.dumps(report,indent=2))
