"""Run the unmodified thread benchmark with fresh directories on NTFS, including an accounting job per phase."""
import ctypes, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
version,first=sys.argv[1:]
temp=Path(os.environ['RUNNER_TEMP'])

build={}
executables={}
for side,source,rev in [('normal','candidate','498adbd4d34fa15a8c591a55fc9fe89e8f4ce8b1'),('limit','candidate','498adbd4d34fa15a8c591a55fc9fe89e8f4ce8b1')]:
    binary=temp/source/'thread-tests.exe'
    data=json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
    assert __debug__ and hashlib.sha256(binary.read_bytes()).hexdigest()==data['sha256'].lower()
    assert data['revision']==rev
    build[side]=data
    executables[side]=binary
assert build['normal']['rust']==build['limit']['rust']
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
    for name in (first,):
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
            binary=executables[name]
            cmd=['git','clone','--local','--no-hardlinks','--quiet',source,dest]
            output,meta=measure(cmd)
            report['volumes'][name]['setup']=meta
            assert sp.check_output(['git','-C',dest,'rev-parse','HEAD']).strip().decode()==fixture
            assert not (source/'README.md').samefile(dest/'README.md')
            homes=path/'checkouts'
            homes.mkdir()
            env=dict(os.environ,HARNESS_THREAD_HOME=str(homes),STUDY_FIXTURE=str(dest),HARNESS_CRAB_MODE='auto',TMP=t,TEMP=t)
            trace=path/'trace'
            trace.mkdir()
            env.update(GIT_TRACE2_EVENT=trace.as_posix(),GIT_TRACE2_MAX_FILES='0',GIT_TRACE2_EVENT_NESTING='10')
            output,meta=measure([binary,'isolated_thread_latency' if name=='normal' else 'concurrent_worker_latency','--ignored','--nocapture'],env)
            report['volumes'][name]['benchmark']=meta
            rows=[]
            import datetime as dt
            for f in trace.glob('*'):
                data=[json.loads(l) for l in f.read_text('utf-8').splitlines() if l.startswith('{')]
                # Aggregate durations only. Never expose argv, paths or environment.
                starts=[r for r in data if r['event']=='start']
                names=[r for r in data if r['event']=='cmd_name']
                ends=[r for r in data if r['event']=='exit']
                if not starts or not names or not ends:continue
                start=starts[0]
                args=start['argv']
                values={}
                for r in data:
                    if r['event']=='region_leave' and r.get('t_rel',0)>0.002:
                        k=r.get('category','')+':'+r.get('label','')
                        if not k.replace('/','').replace(':','').replace('-','').replace('_','').replace('.','').isalnum():continue
                        values[k]=values.get(k,0)+round(r['t_rel']*1000,3)
                rows.append(dict(operation=names[-1]['name'],group=names[-1]['hierarchy'],id=start['sid'].split('/')[-1].split('-')[-1],
                    origin=start['sid'].split('/')[0].split('-')[-1],time=dt.datetime.fromisoformat(start['time'].replace('Z','+00:00')).timestamp(),
                    ms=round(ends[-1]['t_abs']*1000,3),workers=next((int(a.split('=')[1]) for a in args if a.startswith('checkout.workers=')),None),
                    floor=any('floor-' in a for a in args),regions=values))
            assert rows
            initial=min(r['time'] for r in rows)
            for r in rows:r['time']=round(1000*(r['time']-initial),3)
            report['timelines']=sorted(rows,key=lambda r:r['time'])
            lines=output.splitlines()
            roots=[f.parent for f in homes.glob('thread-worktrees/*/README.md')]
            assert len(roots)==92,len(roots)
            for filename in ['README.md','.git']:
                ids={(f.stat().st_dev, f.stat().st_ino) for f in (root/filename for root in roots)}
                assert len(ids)==len(roots),len(ids)
            assert len({(root/'.git').read_text() for root in roots})==len(roots)
            report['volumes'][name]['independent']=len(roots)
            assert len(sp.check_output(['git','-C',dest,'ls-files','-z']).rstrip(b'\0').split(b'\0'))==495
            report.setdefault('warmups',{})[name]={}
            for key in ('FLOOR','WORKSPACE 1','WORKSPACE 3'):
                ordered=[(int(l.split()[-2]),float(l.split()[-1])) for l in lines if l.startswith(key+' ')]
                assert [i for i,_ in ordered]==list(range(23))
                report["warmups"][name][key]=[v for i,v in ordered if i<3]
                data=[v for i,v in ordered if i>=3]
                report['samples'].setdefault(name,{})[key]=data
                report['summary'].setdefault(name,{})[key]=dict(median=statistics.median(data),p95=sorted(data)[18])
            files=[Path(n.decode()) for n in sp.check_output(['git','-C',dest,'ls-files','-z']).split(b'\0') if n]
            assert len(files)==495
            def digest(path):
                return hashlib.sha256(path.read_bytes()).digest()
            for f in files:
                target=digest(source/f)
                ids=set()
                for folder in [source,dest,*roots]:
                    file=folder/f
                    assert digest(file)==target,f
                    info=file.stat()
                    ids.add((info.st_dev,info.st_ino))
                assert len(ids)==94
            report['volumes'][name]['verified_files']=len(files)*len(roots)
            print(name,report['summary'][name],flush=True)
Path(f'trace210-{version}-{first}.json').write_text(json.dumps(report,indent=2))
