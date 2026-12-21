import subprocess as sp,json,os,platform
from pathlib import Path
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
with Path('crates/core/src/workers/tests.rs').open('a') as f:
    f.write('\n'+Path('.agent-os/verify/isolated-builders.rs').read_text())
lines=sp.check_output(['cargo','test','-p','harness-core','--locked','--lib','check_admitted_builder_isolation','--','--ignored','--nocapture'],env=dict(os.environ,STUDY_SHA=fixture),text=True)
data,=[json.loads(row[10:]) for row in lines.splitlines() if row.startswith('ISOLATION ')]
data['platform']=platform.platform()
data['source_tree']=sp.check_output(['git','rev-parse','HEAD:crates/core/src'],text=True).strip()
print(data)
Path('isolation.json').write_text(json.dumps(data,indent=2))
