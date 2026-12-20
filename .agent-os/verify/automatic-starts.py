"""Measure Git worktree preparation only. No provider or CrabOS daemon runs."""
import hashlib
import json
import os
from pathlib import Path
import platform
import statistics
import subprocess as sp
import sys
import tempfile

first = sys.argv[1]
assert first in ('manual', 'auto') and __debug__
tmp = Path(os.environ['RUNNER_TEMP'])
binary = tmp/'thread-tests/thread-tests.exe'
build = json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
assert build['sha256'].lower() == hashlib.sha256(binary.read_bytes()).hexdigest()
assert build['revision'] == 'd835f2bad567d0bc0ea5a8a2179c7c193e552659'
reference = json.loads(Path('.agent-os/verify/thread-reference.json').read_text())
results = dict(first=first, build=build, platform=platform.platform(), cpu_count=os.cpu_count(),
               git=sp.check_output(['git', '--version'], text=True).strip(),
               fixture=reference['fixture'], samples={}, medians={})
with tempfile.TemporaryDirectory(dir=tmp) as d:
    sp.run(['git', 'clone', '--local', '--no-hardlinks', '--quiet', '--no-checkout', '.', d], check=True)
    sp.run(['git', '-C', d, 'checkout', '--quiet', '--detach', reference['fixture']], check=True)
    for mode in (first, 'manual' if first=='auto' else 'auto'):
        env = dict(os.environ, TEMP=str(tmp), TMP=str(tmp), STUDY_FIXTURE=d, HARNESS_CRAB_MODE=mode)
        lines = sp.check_output([binary,'isolated_thread_latency','--ignored','--nocapture'],
                                env=env, text=True, timeout=420).splitlines()
        for key in ('FLOOR','WORKSPACE 1','WORKSPACE 3'):
            data = [float(line.split()[-1]) for line in lines if line.startswith(key+' ') and int(line.split()[-2])>=3]
            assert len(data)==20, (key,len(data))
            results['samples'].setdefault(mode,{})[key]=data
            results['medians'].setdefault(mode,{})[key]=statistics.median(data)
        print(mode, results['medians'][mode], flush=True)
Path(f'starts-{first}-first.json').write_text(json.dumps(results,indent=2))
