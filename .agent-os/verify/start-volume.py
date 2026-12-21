"""Run the unmodified thread benchmark with fresh directories on each file system."""
import ctypes, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
version,first=sys.argv[1:]
temp=Path(os.environ['RUNNER_TEMP'])
refs=Path(os.environ['STUDY_DISK_ROOT'])
binary=temp/'study-bin/thread-tests.exe'
build=json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
assert __debug__ and hashlib.sha256(binary.read_bytes()).hexdigest()==build['sha256'].lower()
assert build['revision']=='55e4dc36930e4aa0d861250969da54a0f2bc437a'
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
report=dict(version=version,first=first,build=build,fixture=fixture,platform=platform.platform(),cores=os.cpu_count(),
            git=sp.check_output(['git','--version'],text=True).strip(),volumes={},samples={},summary={})
with tempfile.TemporaryDirectory(dir=temp) as tmp:
    sp.run(['git','clone','--local','--no-hardlinks','--quiet','--no-checkout','.',tmp],check=True)
    sp.run(['git','-C',tmp,'checkout','--quiet','--detach',fixture],check=True)
    source=Path(tmp)
    for name in (first,'ntfs' if first=='refs' else 'refs'):
        with tempfile.TemporaryDirectory(dir=refs if name=='refs' else temp) as t:
            path=Path(t)
            fs=ctypes.create_unicode_buffer(64)
            assert ctypes.windll.kernel32.GetVolumeInformationW(path.anchor,None,0,None,None,None,fs,64)
            assert fs.value.lower()==name
            report['volumes'][name]=dict(drive=path.drive,filesystem=fs.value)
            unit=[ctypes.c_ulong() for i in range(4)]
            assert ctypes.windll.kernel32.GetDiskFreeSpaceW(path.anchor,*[ctypes.byref(n) for n in unit])
            report['volumes'][name]['cluster']=unit[0].value*unit[1].value
            if name=='refs': assert report['volumes'][name]['cluster']==65536
            dest=path/'prepared'
            cmd=['node','scripts/prepare-parallel-clone.mjs',source,dest]
            run=sp.run(cmd,capture_output=True,text=True,timeout=190)
            assert run.returncode==0,(run.stdout,run.stderr)
            details=json.loads(run.stdout)
            assert details.pop('target') and details['revision']==fixture
            assert sp.check_output(['git','-C',dest,'rev-parse','HEAD']).strip().decode()==fixture
            assert not (source/'README.md').samefile(dest/'README.md')
            report['volumes'][name]['prepared']=details
            homes=path/'checkouts'
            homes.mkdir()
            env=dict(os.environ,HARNESS_THREAD_HOME=str(homes),STUDY_FIXTURE=str(dest),HARNESS_CRAB_MODE='auto',TMP=t,TEMP=t)
            p=sp.Popen([binary,'isolated_thread_latency','--ignored','--nocapture'],
                       env=env,text=True,stdout=sp.PIPE)
            deadline=time.monotonic()+70
            observed=False
            while p.poll() is None and not observed and time.monotonic()<deadline:
                observed=any(homes.glob('thread-worktrees/*/README.md'))
                time.sleep(.25)
            lines=p.communicate(timeout=420)[0].splitlines()
            assert p.returncode==0 and observed,lines[-5:]
            roots=[f.parent for f in homes.glob('thread-worktrees/*/README.md')]
            assert len(roots)==92,len(roots)
            for filename in ['README.md','.git']:
                ids={(f.stat().st_dev, f.stat().st_ino) for f in (root/filename for root in roots)}
                assert len(ids)==len(roots),len(ids)
            assert len({(root/'.git').read_text() for root in roots})==len(roots)
            report['volumes'][name]['independent']=len(roots)
            for key in ('FLOOR','WORKSPACE 1','WORKSPACE 3'):
                ordered=[(int(l.split()[-2]),float(l.split()[-1])) for l in lines if l.startswith(key+' ')]
                assert [i for i,_ in ordered]==list(range(23))
                data=[v for i,v in ordered if i>=3]
                report['samples'].setdefault(name,{})[key]=data
                report['summary'].setdefault(name,{})[key]=dict(median=statistics.median(data),p95=sorted(data)[18])
            print(name,report['summary'][name],flush=True)
Path(f'fresh205-{version}-{first}.json').write_text(json.dumps(report,indent=2))
