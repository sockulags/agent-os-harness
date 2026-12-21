"""Account for one six-job batch in a nested Windows job after creating the fixture."""
from pathlib import Path
import ctypes as c
from ctypes import wintypes as w
import time,json,os,platform,subprocess as sp,sys,tempfile
dll=c.WinDLL('kernel32', use_last_error=True)

def function(name,result,*args):
    f=getattr(dll,name)
    f.restype=result
    f.argtypes=args
    return f

create=function('CreateJobObjectW',w.HANDLE,c.c_void_p,w.LPCWSTR)
assign=function('AssignProcessToJobObject',w.BOOL,w.HANDLE,w.HANDLE)
query=function('QueryInformationJobObject',w.BOOL,w.HANDLE,c.c_int,c.c_void_p,w.DWORD,c.POINTER(w.DWORD))
close=function('CloseHandle',w.BOOL,w.HANDLE)
class Accounting(c.Structure):
    _fields_=[('user',c.c_int64),('kernel',c.c_int64),('last_user',c.c_int64),('last_kernel',c.c_int64),
              ('faults',w.DWORD),('processes',w.DWORD),('active',w.DWORD),('terminated',w.DWORD),
              ('read_ops',c.c_uint64),('write_ops',c.c_uint64),('other_ops',c.c_uint64),
              ('reads',c.c_uint64),('writes',c.c_uint64),('other',c.c_uint64)]
assert c.sizeof(Accounting)==96

def require(ok):
    if not ok:raise c.WinError(c.get_last_error())

def snapshot(job):
    counts=Accounting()
    require(query(job,8,c.byref(counts),c.sizeof(counts),None))
    return counts

def sample(exe,env,mode):
    with tempfile.TemporaryDirectory() as control:
        gate=Path(control)
        p=sp.Popen([exe,'measure_builder_queue','--ignored','--nocapture'],env=dict(env,STUDY_CONTROL=control),
                   stdout=sp.PIPE,text=True)
        def wait(name):
            deadline=time.monotonic()+90
            while not (gate/name).exists():
                if p.poll() is not None: raise ValueError(p.stdout.read())
                assert time.monotonic()<deadline
                time.sleep(.01)
        job=create(None,None)
        require(job)
        try:
            wait('ready')
            require(assign(job,int(p._handle)))
            before=snapshot(job)
            (gate/'start').touch()
            wait('done')
            after=snapshot(job)
            (gate/'finish').touch()
            lines=p.communicate(timeout=60)[0].splitlines()
            assert p.returncode==0
            points=[json.loads(line[7:]) for line in lines if line.startswith('SAMPLE ')]
            assert len(points)==6 and [x['copies'] for x in points] == ([0]*6 if mode=='new' else list(range(1,7)))
            assert after.processes-before.processes>=6 and after.active==1
            return dict(cpu_ms=(after.user-before.user+after.kernel-before.kernel)/10000,
                        write_bytes=after.writes-before.writes,read_bytes=after.reads-before.reads,
                        descendants=after.processes-before.processes,points=points)
        finally:
            close(job)
            if p.poll() is None:
                (gate/'start').touch()
                (gate/'finish').touch()
                p.wait(timeout=120)
first=sys.argv[1]
assert __debug__ and first in ['old','new']
result=dict(first=first,os=platform.platform(),revisions=dict(old='f71c66fb933e8eefa55db0ed5c28da1f1a31c419',new='bb6a3b5bf80e4ff69d526b76aa11790cd5dd7e84'),runs={})
def git(*args):
    return sp.check_output(['git',*args],text=True).strip()
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
study=Path('.agent-os/verify/builder-process.rs').read_text()
tests=Path('crates/core/src/workers/tests.rs')
with tempfile.TemporaryDirectory(dir=os.environ['RUNNER_TEMP']) as tmp:
    src=Path(tmp)/'fixture'
    git('clone','--local','--no-hardlinks','--quiet','--no-checkout','.',src)
    git('-C',src,'checkout','--quiet','--detach',fixture)
    env=dict(os.environ,STUDY_FIXTURE=str(src),STUDY_SHA=fixture)
    for mode in [first,'new' if first=='old' else 'old']:
        rev=result['revisions'][mode]
        git('restore','--source='+rev,'--','crates/core/src')
        assert not git('diff','--name-only',rev,'--','crates/core/src')
        with tests.open('a') as f: f.write('\n'+study)
        meta=sp.check_output(['cargo','test','--locked','-p','harness-core','--lib','--no-run','--message-format=json'],text=True,env=env,timeout=960)
        exe,=[item['executable'] for item in map(json.loads,meta.splitlines()) if item.get('executable') and item['target']['name']=='harness_core']
        result['runs'][mode]=[sample(exe,env,mode) for i in range(3)]
        print(mode,result['runs'][mode],flush=True)
result['fixture']=fixture
Path('job-cost-'+first+'.json').write_text(json.dumps(result,indent=2))
