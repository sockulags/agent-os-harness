from pathlib import Path
import json,os,platform,subprocess as sp,sys,tempfile
first=sys.argv[1]
assert __debug__ and first in ['old','new']
result=dict(first=first,os=platform.platform(),revisions=dict(old='07c68cdd577f3d77b1a75c3ee3d6b9a6284df173',new='25fa739c0d4539a966dbac1169190318747efd1a'),runs={})
def git(*args):
    return sp.check_output(['git',*args],text=True).strip()
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
study=Path('.agent-os/verify/builder-queue.rs').read_text()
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
        lines=sp.check_output(['cargo','test','--locked','-p','harness-core','--lib','measure_builder_queue','--','--ignored','--nocapture'],text=True,env=env,timeout=960).splitlines()
        points=[json.loads(line[7:]) for line in lines if line.startswith('SAMPLE ')]
        assert len(points)==6 and [x['copies'] for x in points] == ([0]*6 if mode=='new' else list(range(1,7)))
        result['runs'][mode]=points
        print(mode,points,flush=True)
result['fixture']=fixture
Path('builder-'+first+'.json').write_text(json.dumps(result,indent=2))
