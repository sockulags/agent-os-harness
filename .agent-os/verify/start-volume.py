"""Run the unmodified thread benchmark with fresh directories on NTFS, including an accounting job per phase."""
import ctypes, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
version,first=sys.argv[1:]
temp=Path(os.environ['RUNNER_TEMP'])

binary=temp/'study-bin/thread-tests.exe'
build=json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
assert __debug__ and hashlib.sha256(binary.read_bytes()).hexdigest()==build['sha256'].lower()
assert build['revision']=='bd4abd89985eccbf35511bc991df0ff6b2e1498e'
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
report=dict(version=version,first=first,build=build,fixture=fixture,platform=platform.platform(),cores=os.cpu_count(),
            git=sp.check_output(['git','--version'],text=True).strip(),volumes={},samples={},summary={})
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

with tempfile.TemporaryDirectory(dir=temp) as tmp:
    sp.run(['git','clone','--local','--no-hardlinks','--quiet','--no-checkout','.',tmp],check=True)
    sp.run(['git','-C',tmp,'checkout','--quiet','--detach',fixture],check=True)
    source=Path(tmp)
    for name in (first,'stock' if first=='stream' else 'stream'):
        with tempfile.TemporaryDirectory(dir=temp) as t:
            path=Path(t)
            fs=ctypes.create_unicode_buffer(64)
            assert ctypes.windll.kernel32.GetVolumeInformationW(path.anchor,None,0,None,None,None,fs,64)
            assert fs.value.lower()=='ntfs'
            report['volumes'][name]=dict(drive=path.drive,filesystem=fs.value)
            unit=[ctypes.c_ulong() for i in range(4)]
            assert ctypes.windll.kernel32.GetDiskFreeSpaceW(path.anchor,*[ctypes.byref(n) for n in unit])
            report['volumes'][name]['cluster']=unit[0].value*unit[1].value
            dest=path/'project'
            cmd=['git','clone','--local','--no-hardlinks','--quiet',source,dest]
            output,meta=measure(cmd)
            report['volumes'][name]['setup']=meta
            assert sp.check_output(['git','-C',dest,'rev-parse','HEAD']).strip().decode()==fixture
            assert not (source/'README.md').samefile(dest/'README.md')
            homes=path/'checkouts'
            homes.mkdir()
            env=dict(os.environ,HARNESS_THREAD_HOME=str(homes),STUDY_FIXTURE=str(dest),HARNESS_CRAB_MODE='auto',TMP=t,TEMP=t)
            # Keep both configs outside the clone, with the same discovery rules.
            home=path/'home'
            home.mkdir()
            config=home/'.gitconfig'
            old=Path.home()/'.gitconfig'
            if old.is_file():
                sp.run(['git','config','--file',config,'include.path',old.as_posix()],check=True)
            if name=='stream':
                sp.run(['git','config','--file',config,'core.bigFileThreshold','256k'],check=True)
            env['HOME']=str(home)
            if name=='stream':
                assert sp.check_output(['git','-C',dest,'config','--get','core.bigFileThreshold'],env=env).strip()==b'256k'
            output,meta=measure([binary,'isolated_thread_latency','--ignored','--nocapture'],env)
            report['volumes'][name]['benchmark']=meta
            lines=output.splitlines()
            roots=[f.parent for f in homes.glob('thread-worktrees/*/README.md')]
            assert len(roots)==92,len(roots)
            for filename in ['README.md','.git']:
                ids={(f.stat().st_dev, f.stat().st_ino) for f in (root/filename for root in roots)}
                assert len(ids)==len(roots),len(ids)
            assert len({(root/'.git').read_text() for root in roots})==len(roots)
            report['volumes'][name]['independent']=len(roots)
            # Ensure the large checkout files match the clean source, after all timed calls.
            paths=sp.check_output(['git','-C',dest,'ls-files','-z']).decode().rstrip(chr(0)).split(chr(0))
            assert len(paths)==495
            control=hashlib.sha256()
            for filename in paths: control.update((dest/filename).read_bytes())
            report['volumes'][name]['control']=control.hexdigest()
            for root in roots:
                check=hashlib.sha256()
                for filename in paths: check.update((root/filename).read_bytes())
                assert check.digest()==control.digest()
            for key in ('FLOOR','WORKSPACE 1','WORKSPACE 3'):
                ordered=[(int(l.split()[-2]),float(l.split()[-1])) for l in lines if l.startswith(key+' ')]
                assert [i for i,_ in ordered]==list(range(23))
                data=[v for i,v in ordered if i>=3]
                report['samples'].setdefault(name,{})[key]=data
                report['summary'].setdefault(name,{})[key]=dict(median=statistics.median(data),p95=sorted(data)[18])
            print(name,report['summary'][name],flush=True)
Path(f'stream206-{version}-{first}.json').write_text(json.dumps(report,indent=2))
