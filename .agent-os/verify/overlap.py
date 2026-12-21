"""Measure three launches, starting the clock before requesting one asynchronous draft."""
import hashlib, json, os, platform, shutil, statistics, subprocess as sp, sys, tempfile
from pathlib import Path
assert __debug__
first=sys.argv[1]
rev={'204':'6e1b7e8a33cd4aaf5f6c9d40154affb196b847d5','205':'19cf2ad8caf5bc94ffacf20664466c7f3216a345'}
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
assert fixture=='6a281cb5886b6dd514ad3f479d65024e7eaaee32'
temp=Path(os.environ['RUNNER_TEMP'])
def git(*args):
    return sp.check_output(['git',*args],text=True).strip()
def blob(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
report=dict(versions=rev,first=first,platform=platform.platform(),fixture=fixture,git=git('--version'),binaries={},series=[])
folder=Path('apps/desktop/src-tauri/src/threads')
timing=folder/'queue_tests/messages/performance.rs'
admission=folder/'admission.rs'
def patch(path,old,new):
    text=path.read_text()
    assert text.count(old)==1,old
    path.write_text(text.replace(old,new))
for key,r in rev.items():
    git('switch','--detach',r)
    assert git('rev-parse','HEAD')==r
    assert not git('status','--porcelain')
    patch(admission,'return Ok((session, message, slot));','''DRAFT_HITS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                return Ok((session, message, slot));''')
    with admission.open('a') as f:
        f.write('''\npub(super) static DRAFT_HITS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);\n''')
    patch(timing,'time_launches(1, true, None).await;', 'time_launches(3, true, None).await;')
    patch(timing,'''        let ready = if warm {
            assert!(threads.request_draft(Some(project.clone())));
            threads.prepare_draft();
            Some(threads.ready_path().expect("prepared checkout"))
        } else {
            None
        };''','''        assert!(warm && width == 3);''')
    patch(timing,'let mut jobs = tokio::task::JoinSet::new();','''assert!(threads.request_draft(Some(project.clone())));
        let worker = threads.clone();
        let draft = tokio::task::spawn_blocking(move || worker.prepare_draft());
        let mut jobs = tokio::task::JoinSet::new();''')
    patch(timing,'''        if let Some(expected) = ready {
            assert!(
                copies.contains(&expected),
                "the timed session must use the prepared checkout"
            );
            println!(
                "PREPARED {i} {} {}",
                preparation.as_secs_f64() * 1000.,
                elapsed.as_secs_f64() * 1000.
            );
        }''','''        draft.await.unwrap();
        let hits = crate::threads::admission::DRAFT_HITS.swap(0, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(hits, 1);
        println!("OVERLAP {i} {hits} {}", elapsed.as_secs_f64() * 1000.);
        let _ = preparation;''')
    sp.run(['node','--test','.github/policy.test.mjs'],check=True)
    result=sp.check_output(['cargo','test','--locked','-p','harness-desktop','--lib','--no-run','--message-format=json'],text=True)
    builds=[x['executable'] for x in map(json.loads,result.splitlines()) if x.get('executable') and x.get('profile',{}).get('test')]
    assert len(builds)==1,builds
    exe=temp/(key+'.exe')
    shutil.copyfile(builds[0],exe)
    report['binaries'][key]=blob(exe)
    git('restore','--',str(timing),str(admission))
assert len(set(report['binaries'].values()))==2
with tempfile.TemporaryDirectory(dir=temp) as src:
    git('clone','--quiet','--local','--no-hardlinks','--no-checkout','.',src)
    git('-C',src,'checkout','--quiet','--detach',fixture)
    other='205' if first=='204' else '204'
    for key in [first,other,other,first]:
        with tempfile.TemporaryDirectory(dir=temp) as home:
            env=dict(os.environ,STUDY_FIXTURE=src,HARNESS_THREAD_HOME=home,HARNESS_CRAB_MODE='auto')
            p=sp.run([temp/(key+'.exe'),'prepared_checkout_latency','--ignored','--nocapture'],text=True,stdout=sp.PIPE,env=env,timeout=360)
            print(key,p.stdout,flush=True)
            assert p.returncode==0
            rows=[line.split() for line in p.stdout.splitlines() if line.startswith('OVERLAP ')]
            assert [int(x[1]) for x in rows]==list(range(23)) and all(x[2]=='1' for x in rows)
            roots=list(Path(home).glob('thread-worktrees/*/README.md'))
            assert len(roots)==len({f.stat().st_ino for f in roots})==len({(f.parent/'.git').read_text() for f in roots})==69
            raw=[float(x[3]) for x in rows]
            report['series'].append(dict(key=key,raw=raw,hits=len(rows),copies=len(roots),median=statistics.median(raw[3:]),p95=sorted(raw[3:])[18]))
Path('refresh-'+first+'.json').write_text(json.dumps(report,indent=2))
