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
assert first in ('before', 'after') and __debug__
tmp = Path(os.environ['RUNNER_TEMP'])
reference = json.loads(Path('.agent-os/verify/thread-reference.json').read_text())
results = dict(first=first, build={}, platform=platform.platform(), cpu_count=os.cpu_count(),
               git=sp.check_output(['git', '--version'], text=True).strip(),
               fixture=reference['fixture'], samples={}, medians={})
with tempfile.TemporaryDirectory(dir=tmp) as d:
    sp.run(['git', 'clone', '--local', '--no-hardlinks', '--quiet', '--no-checkout', '.', d], check=True)
    sp.run(['git', '-C', d, 'checkout', '--quiet', '--detach', reference['fixture']], check=True)
    for mode in (first, 'before' if first=='after' else 'after'):
        binary = tmp/mode/'thread-tests.exe'
        build = json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
        assert build['sha256'].lower() == hashlib.sha256(binary.read_bytes()).hexdigest()
        assert build['revision'] == {'after':'dc95029ecc9554d4295225c9b9dd9c2de8f28163','before':'9b7b9eac4e32a4d76679838cfad37001c024a8fa'}[mode]
        results["build"][mode]=build
        env = dict(os.environ, TEMP=str(tmp), TMP=str(tmp), STUDY_FIXTURE=d, HARNESS_CRAB_MODE='auto')
        lines = sp.check_output([binary,'isolated_thread_latency','--ignored','--nocapture'],
                                env=env, text=True, timeout=420).splitlines()
        for key in ('FLOOR','WORKSPACE 1','WORKSPACE 3'):
            data = [float(line.split()[-1]) for line in lines if line.startswith(key+' ') and int(line.split()[-2])>=3]
            assert len(data)==20, (key,len(data))
            results['samples'].setdefault(mode,{})[key]=data
            results['medians'].setdefault(mode,{})[key]=statistics.median(data)
        print(mode, results['medians'][mode], flush=True)
Path(f'starts-{first}-first.json').write_text(json.dumps(results,indent=2))
