"""Run the unmodified thread benchmark with fresh directories on NTFS, including an accounting job per phase."""
import ctypes, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
binary=Path(sys.argv[1]).resolve()
temp=Path(os.environ['RUNNER_TEMP'])
assert __debug__
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
report=dict(fixture=fixture,platform=platform.platform(),cores=os.cpu_count(),samples=[],
            sha256=hashlib.sha256(binary.read_bytes()).hexdigest(),git=sp.check_output(['git','--version'],text=True).strip())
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
            counts=(ctypes.c_uint64*12)()
            assert K.QueryInformationJobObject(h,8,ctypes.byref(counts),ctypes.sizeof(counts),None)
            extended=(ctypes.c_uint64*18)()
            assert K.QueryInformationJobObject(h,9,ctypes.byref(extended),ctypes.sizeof(extended),None)
            assert extended[17]>0
            return stdout,dict(write_bytes=counts[10],user=info.user/1e7,kernel=info.kernel/1e7,processes=info.processes,wall=elapsed,peak_commit_bytes=extended[17])
    finally:
        K.CloseHandle(h)

with tempfile.TemporaryDirectory(dir=temp) as tmp:
    sp.run(['git','clone','--local','--no-hardlinks','--quiet','--no-checkout','.',tmp],check=True)
    sp.run(['git','-C',tmp,'checkout','--quiet','--detach',fixture],check=True)
    source=Path(tmp)
    files=sp.check_output(['git','-C',source,'ls-files','-z']).decode().rstrip(chr(0)).split(chr(0))
    report.update(files=len(files),bytes=sum((source/f).stat().st_size for f in files))
    assert len(files)==495
    for i in range(23):
        for mode in (['skip','complete'] if i%2 else ['complete','skip']):
            env=dict(os.environ,PROBE_MODE=mode,PROBE_SOURCE=tmp)
            output,meta=measure([binary,'--exact','navigation','--nocapture'],env)
            result,=[line for line in output.splitlines() if line.startswith('NAV ')]
            prepare,total=map(float,result.split()[1:])
            report['samples'].append(dict(index=i,mode=mode,prepare_ms=prepare,total_ms=total,**meta))
    assert not sp.check_output(['git','-C',source,'status','--porcelain'])
Path('navigation.json').write_text(json.dumps(report,indent=2))
