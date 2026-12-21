"""Ordinary and selective local clones on the same temporary ReFS drive."""
import ctypes, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
version,first=sys.argv[1:]
temp=Path(os.environ['RUNNER_TEMP'])

build={}
executables={}
import shutil,contextlib
base="200c2cb5cfaacaf6a3cfa8c890174f22f6ba632a"
for side,source,rev in [('stock','candidate','f3bdff32b1ba29a83a3a6196ee1478893ba3f199'),('selected','candidate','f3bdff32b1ba29a83a3a6196ee1478893ba3f199')]:
    binary=temp/source/'thread-tests.exe'
    data=json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
    assert __debug__ and hashlib.sha256(binary.read_bytes()).hexdigest()==data['sha256'].lower()
    assert data['revision']==rev
    build[side]=data
    executables[side]=binary
assert build['stock']['rust']==build['selected']['rust']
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
    old=source.parent/("old-"+source.name+'.mjs')
    old.write_bytes(sp.check_output(['git','show',base+':scripts/prepare-parallel-clone.mjs']))
    report['setup_comparison']=[]
    report['previous']=base
    report['current']='46d5e677e68675bbf74b53ac795e20fcf5ec3249'
    methods=['stock','selected'] if first=='stock' else ['selected','stock']
    for i in range(4):
        for method in (methods if i%2==0 else methods[::-1]):
            with tempfile.TemporaryDirectory(dir=Path(os.environ["STUDY_DISK_ROOT"])) as t:
                dst=Path(t)/'clone'
                script=old if method=='stock' else 'scripts/prepare-parallel-clone.mjs'
                out,stats=measure(['node',script,source,dst])
                details=json.loads(out)
                assert details.pop('target') and details['revision']==fixture and details['checkout']['blobs']==114
                assert ('checkoutMs' in details)==(method=='selected')
                assert sp.check_output(['git','-C',dst,'status','--porcelain'])==b''
                assert sp.check_output(['git','-C',dst,'fsck','--full','--no-dangling'])==b''
                report['setup_comparison'].append(dict(pair=i,method=method,metrics=stats,details=details))
    old.unlink()
    for name in (first,'stock' if first=='selected' else 'selected'):
        with tempfile.TemporaryDirectory(dir=Path(os.environ["STUDY_DISK_ROOT"])) as t,contextlib.ExitStack() as stack:
            path=Path(t)
            fs=ctypes.create_unicode_buffer(64)
            assert ctypes.windll.kernel32.GetVolumeInformationW(path.anchor,None,0,None,None,None,fs,64)
            assert fs.value.lower()=='refs'
            report['volumes'][name]=dict(drive=path.drive,filesystem=fs.value)
            unit=[ctypes.c_ulong() for i in range(4)]
            assert ctypes.windll.kernel32.GetDiskFreeSpaceW(path.anchor,*[ctypes.byref(n) for n in unit])
            report['volumes'][name]['cluster']=unit[0].value*unit[1].value
            dest=path/'project'
            binary=executables[name]
            cmd=(['node','scripts/prepare-parallel-clone.mjs',source,dest] if name=='selected' else ['git','clone','--local','--no-hardlinks','--quiet',source,dest])
            output,meta=measure(cmd)
            report['volumes'][name]['setup']=meta
            if name=='selected':
                details=json.loads(output)
                assert details.pop('target') and details['revision']==fixture
                report['volumes'][name]['prepared']=details
            report['volumes'][name]['store_bytes']=sum(f.stat().st_size for f in (dest/'.git'/'objects').rglob('*') if f.is_file())
            assert sp.check_output(['git','-C',dest,'rev-parse','HEAD']).strip().decode()==fixture
            assert not (source/'README.md').samefile(dest/'README.md')
            fixed=Path(stack.enter_context(tempfile.TemporaryDirectory(dir=temp)))
            homes=path
            assert shutil.disk_usage(homes).free>10*(1<<30)
            assert ctypes.windll.kernel32.GetVolumeInformationW(homes.anchor,None,0,None,None,None,fs,64)
            assert fs.value.lower()=='refs'
            assert ctypes.windll.kernel32.GetDiskFreeSpaceW(homes.anchor,*[ctypes.byref(n) for n in unit])
            report['volumes'][name]['copy_cluster']=unit[0].value*unit[1].value
            report['volumes'][name].update(copy_drive=homes.drive,copy_filesystem=fs.value)
            env=dict(os.environ,HARNESS_THREAD_HOME=str(fixed),HARNESS_THREAD_ROOTS=t,STUDY_FIXTURE=str(dest),HARNESS_CRAB_MODE='auto',TMP=t,TEMP=t)
            output,meta=measure([binary,'isolated_thread_latency','--ignored','--nocapture'],env)
            report['volumes'][name]['benchmark']=meta
            lines=output.splitlines()
            assert not (fixed/'thread-worktrees').exists()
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
Path(f'disk212-{version}-{first}.json').write_text(json.dumps(report,indent=2))
