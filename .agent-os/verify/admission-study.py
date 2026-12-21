from pathlib import Path
import json,os,platform,subprocess as sp,sys,tempfile
first=sys.argv[1]
assert __debug__ and first in ['old','new']
result=dict(first=first,os=platform.platform(),revisions=dict(old='fb8a45d73f34cd6a7408cbb9530d0ee28fabd3c8',new='a5472dcb5a66022d0bb56cd785d02b3ee954ca76'),runs={})
def git(*args):
    return sp.check_output(['git',*args],text=True).strip()
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
study=Path('.agent-os/verify/admission-study.rs').read_text()
messages=Path('apps/desktop/src-tauri/src/threads/queue_tests/messages.rs')
child=messages.with_suffix('')/'admission_study.rs'
with tempfile.TemporaryDirectory(dir=os.environ['RUNNER_TEMP']) as tmp:
    src=Path(tmp)/'fixture'
    git('clone','--local','--no-hardlinks','--quiet','--no-checkout','.',src)
    git('-C',src,'checkout','--quiet','--detach',fixture)
    env=dict(os.environ,STUDY_FIXTURE=str(src),HARNESS_CRAB_MODE="auto")
    for mode in [first,'new' if first=='old' else 'old']:
        rev=result['revisions'][mode]
        git('restore','--source='+rev,'--','apps/desktop/src-tauri/src','crates/core/src')
        assert not git('diff','--name-only',rev,'--','apps/desktop/src-tauri/src','crates/core/src')
        assert not child.exists()
        code=study
        child.write_text(code)
        with messages.open('a') as f: f.write('\nmod admission_study;\n')
        lines=sp.check_output(['cargo','test','--locked','-p','harness-desktop','--lib','measure_admission_effects','--','--ignored','--nocapture'],text=True,env=env,timeout=960).splitlines()
        child.unlink()
        owner=[float(line.split()[2]) for line in lines if line.startswith('OWNER ')]
        refused=[(float(line.split()[2]),int(line.split()[3])) for line in lines if line.startswith('REFUSED ')]
        assert len(owner)==23 and len(refused)==6
        assert [x[1] for x in refused] == ([0]*6 if mode=='new' else list(range(1,7)))
        result['runs'][mode]=dict(owner_ms=owner,refused=refused)
        print(mode,owner,refused,flush=True)
result['fixture']=fixture
Path('admission-'+first+'.json').write_text(json.dumps(result,indent=2))
