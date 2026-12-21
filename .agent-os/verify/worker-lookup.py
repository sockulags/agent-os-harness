"""Extract both sides of every alternating worker admission, without filtering outliers."""
import hashlib, json, os, platform, subprocess as sp, sys
from pathlib import Path
rev=sp.check_output(['git','rev-parse','HEAD'],text=True).strip()
origin=sp.check_output(['git','rev-parse','HEAD^'],text=True).strip()
assert origin=='e0c84dd8b699acc859f75b4b8b251a9555bd501e'
assert not sp.check_output(['git','status','--porcelain'])
exe=Path(sys.argv[1]).resolve(strict=True)
command=[exe,'workers::capacity::tests::worker_origin_latency','--exact','--ignored','--nocapture']
assert sp.run([exe,'workers::capacity','--test-threads=1'],timeout=60).returncode==0
result=sp.check_output(command,text=True,timeout=120)
samples=[]
for line in result.splitlines():
    if not line.startswith("ORIGIN "):continue
    _,i,twice,ns=line.split()
    assert twice in ['true','false'] and int(ns)>0
    samples.append(dict(i=int(i),calls=2 if twice=='true' else 1,ns=int(ns)))
assert [(r['i'],r['calls']) for r in samples]==[(i,k) for i in range(23) for k in ([2,1] if i%2==0 else [1,2])]
d=dict(revision=rev,origin=origin,platform=platform.platform(),cpus=os.cpu_count(),sha=hashlib.sha256(exe.read_bytes()).hexdigest(),samples=samples)
Path('origin.json').write_text(json.dumps(d,indent=2))
