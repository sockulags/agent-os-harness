"""Keep profile and source on NTFS. Move only the thread-worktrees path."""
import ctypes, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
version,first=sys.argv[1:]
temp=Path(os.environ['RUNNER_TEMP'])
refs=Path(os.environ['STUDY_DISK_ROOT'])
binary=temp/'study-bin/thread-tests.exe'
build=json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
assert __debug__ and hashlib.sha256(binary.read_bytes()).hexdigest()==build['sha256'].lower()
assert build['revision']=='1b180645459e80fc705cab6b8b4ab47d61af028c'
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
report=dict(placement='threads only',version=version,first=first,build=build,fixture=fixture,platform=platform.platform(),cores=os.cpu_count(),
            git=sp.check_output(['git','--version'],text=True).strip(),volumes={},samples={},summary={})
with tempfile.TemporaryDirectory(dir=temp) as tmp:
    sp.run(['git','clone','--local','--no-hardlinks','--quiet','--no-checkout','.',tmp],check=True)
    sp.run(['git','-C',tmp,'checkout','--quiet','--detach',fixture],check=True)
    for name in (first,'ntfs' if first=='refs' else 'refs'):
        with tempfile.TemporaryDirectory(dir=temp) as t, tempfile.TemporaryDirectory(dir=refs) as separate:
            path=Path(separate) if name=='refs' else Path(t)
            fs=ctypes.create_unicode_buffer(64)
            assert ctypes.windll.kernel32.GetVolumeInformationW(path.anchor,None,0,None,None,None,fs,64)
            assert fs.value.lower()==name
            report['volumes'][name]=dict(drive=path.drive,filesystem=fs.value)
            env=dict(os.environ,STUDY_FIXTURE=tmp,HARNESS_CRAB_MODE='auto',TMP=t,TEMP=t)
            env.pop('HARNESS_THREAD_HOME',None)
            if name=='refs': env['HARNESS_THREAD_HOME']=separate
            p=sp.Popen([binary,'isolated_thread_latency','--ignored','--nocapture'],
                       env=env,text=True,stdout=sp.PIPE)
            deadline=time.monotonic()+70
            observed=False
            while p.poll() is None and not observed and time.monotonic()<deadline:
                observed=any(path.glob('thread-worktrees/*/README.md' if name=='refs' else '*/thread-worktrees/*/README.md'))
                time.sleep(.25)
            lines=p.communicate(timeout=420)[0].splitlines()
            assert p.returncode==0 and observed,lines[-5:]
            if name=='refs':
                folders=sorted(x for x in (path/'thread-worktrees').iterdir() if x.is_dir())
                assert len(folders)==92,len(folders)
                assert all((x/'.git').is_file() and (x/'README.md').is_file() for x in folders)
                for i,folder in enumerate(folders):
                    (folder/'README.md').write_text(f'local {i}')
                assert all((f/'README.md').read_text()==f'local {i}' for i,f in enumerate(folders))
                report['verified_independent']=len(folders)
            for key in ('FLOOR','WORKSPACE 1','WORKSPACE 3'):
                ordered=[(int(l.split()[-2]),float(l.split()[-1])) for l in lines if l.startswith(key+' ')]
                assert [i for i,_ in ordered]==list(range(23))
                data=[v for i,v in ordered if i>=3]
                report['samples'].setdefault(name,{})[key]=data
                report['summary'].setdefault(name,{})[key]=dict(median=statistics.median(data),p95=sorted(data)[18])
            print(name,report['summary'][name],flush=True)
Path(f'mixed-{version}-{first}.json').write_text(json.dumps(report,indent=2))
