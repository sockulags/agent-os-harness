"""Re-run the unchanged cold Rust test from the CI job, with its same Git fixture and Git control."""
from pathlib import Path
import tempfile,hashlib,json,sys,os,subprocess as sp,statistics,platform
assert __debug__
exe=Path(sys.argv[1]).resolve(strict=True)
ref=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())
build=json.loads((exe.parent/'build.json').read_text(encoding="utf-8-sig"))
def git(*args):return sp.check_output(['git',*args],text=True).strip()
assert build['sha256'].lower()==hashlib.sha256(exe.read_bytes()).hexdigest()
assert git('rev-parse','HEAD')==build['revision']=='139ec8d486e86a2b35596a54ec52f872e3763b9b'
assert not git('status','--porcelain')
result=dict(build=build,fixture=ref['fixture'],reference=ref['revision'],platform=platform.platform(),cpu=os.cpu_count(),git=git('--version'))
with tempfile.TemporaryDirectory(prefix='harness-reference-') as work:
    git('clone','--local','--no-hardlinks','--quiet','--no-checkout','.',work)
    git('-C',work,'checkout','--quiet','--detach',ref['fixture'])
    assert len(git('-C',work,'ls-files').splitlines())==495
    text=sp.check_output([exe,'isolated_thread_latency','--ignored','--nocapture'],text=True,timeout=600,env=dict(os.environ,STUDY_FIXTURE=work))
for key,prefix in [('workspace','WORKSPACE 1 '),('parallel','WORKSPACE 3 '),('floor','FLOOR ')]:
    rows=[line[len(prefix):].split() for line in text.splitlines() if line.startswith(prefix)]
    assert [int(r[0]) for r in rows]==list(range(23)),(key,text)
    times=[float(r[1]) for r in rows]
    result[key]=times
    print(key,statistics.median(times[3:]),sorted(times[3:])[18],flush=True)
Path(sys.argv[2]).write_text(json.dumps(result,indent=2))
