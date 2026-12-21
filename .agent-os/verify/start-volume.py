"""Compare identical independent cold Git worktrees on ReFS using two pack encodings in disposable source clones."""
import ctypes, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
version,first=sys.argv[1:]
temp=Path(os.environ['RUNNER_TEMP'])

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
    for name in (first,'stock' if first=='stored' else 'stored'):
        with tempfile.TemporaryDirectory(dir=temp) as source:
            sp.run(['git','clone','--local','--no-hardlinks','--quiet','--no-checkout',tmp,source],check=True)
            def git(*args):
                return sp.check_output(['git','-C',source,*args],timeout=120)
            assert git('rev-parse','HEAD').strip().decode()==fixture
            started=time.perf_counter()
            if name=='stored':
                git('-c','pack.compression=0','repack','-a','-d','-f','-F','--window=0','-q')
            prep=1000*(time.perf_counter()-started)
            git('fsck','--connectivity-only','--no-dangling')
            assert len(git('ls-tree','-r','--name-only','-z',fixture).strip(b'\0').split(b'\0'))==495
            size=sum(f.stat().st_size for f in (Path(source)/'.git/objects').rglob('*') if f.is_file())
            with tempfile.TemporaryDirectory(dir=Path(os.environ['STUDY_DISK_ROOT'])) as t:
                path=Path(t)
                fs=ctypes.create_unicode_buffer(64)
                assert ctypes.windll.kernel32.GetVolumeInformationW(path.anchor,None,0,None,None,None,fs,64)
                assert fs.value.lower()=='refs'
                report['volumes'][name]=dict(drive=path.drive,filesystem=fs.value,prep_ms=prep,bytes=size)
                unit=[ctypes.c_ulong() for i in range(4)]
                assert ctypes.windll.kernel32.GetDiskFreeSpaceW(path.anchor,*[ctypes.byref(n) for n in unit])
                report['volumes'][name]['cluster']=unit[0].value*unit[1].value

                homes=path/'checkouts'
                homes.mkdir()
                env=dict(os.environ,HARNESS_THREAD_HOME=str(homes),STUDY_FIXTURE=source,HARNESS_CRAB_MODE='auto',TMP=t,TEMP=t)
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
Path(f'encoded205-{version}-{first}.json').write_text(json.dumps(report,indent=2))
