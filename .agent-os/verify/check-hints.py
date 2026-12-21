"""Paired comparisons of one and 32 recent owner hints in the same executable."""
import hashlib, json, platform, sys, subprocess as sp, os
from pathlib import Path
binary=Path('candidate/thread-tests.exe')
build=json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
assert __debug__ and build['revision']=='f59f71b6c24a58c6fbe045c2cfee65a9672f786d'
assert hashlib.sha256(binary.read_bytes()).hexdigest()==build['sha256'].lower()
report=dict(server=sys.argv[1],os=platform.platform(),build=build,cpus=os.cpu_count(),observations=[])
out=sp.check_output([binary,'alternating_project_history','--ignored','--nocapture'],text=True,timeout=230)
for line in out.splitlines():
    if line.startswith('HISTORY '):
        _,i,narrow,ms,scans=line.split()
        assert narrow in ['true','false'] and float(ms)>0
        row=dict(index=int(i),capacity=1 if narrow=='true' else 32,elapsed_ms=float(ms),scans=int(scans))
        if int(i)>=3:
            assert int(scans)==(3 if narrow=='true' else (0 if int(i)%2 else 1)),row
        report['observations'].append(row)
assert [s['index'] for s in report['observations']]==[i//2 for i in range(46)]
print(report['observations'][-4:])
Path('history.json').write_text(json.dumps(report,indent=2))
