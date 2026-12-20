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

first = 'before'
assert first in ('before', 'after') and __debug__
tmp = Path(os.environ['RUNNER_TEMP'])
reference = json.loads(Path('.agent-os/verify/thread-reference.json').read_text())
results = dict(first=first, build={}, platform=platform.platform(), cpu_count=os.cpu_count(),
               git=sp.check_output(['git', '--version'], text=True).strip(),
               fixture=reference['fixture'], samples={}, medians={})
with tempfile.TemporaryDirectory(dir=tmp) as d:
    sp.run(['git', 'clone', '--local', '--no-hardlinks', '--quiet', '--no-checkout', '.', d], check=True)
    sp.run(['git', '-C', d, 'checkout', '--quiet', '--detach', reference['fixture']], check=True)
    for mode in [first]:
        binary = tmp/mode/'thread-tests.exe'
        build = json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
        assert build['sha256'].lower() == hashlib.sha256(binary.read_bytes()).hexdigest()
        assert build['revision'] == {'after':'e451712d46306acbecb7a2d4485941d6c25087fd','before':'a7bc750b1b796ce855e44beeaab76e57c492e188'}[mode]
        results["build"][mode]=build
        env = dict(os.environ, TEMP=str(tmp), TMP=str(tmp), STUDY_FIXTURE=d, HARNESS_CRAB_MODE='auto')
        env['GIT_TRACE2_EVENT'] = str(tmp/'events.json')
        lines = sp.check_output([binary,'isolated_thread_latency','--ignored','--nocapture'],
                                env=env, text=True, timeout=420).splitlines()
        for key in ('FLOOR','WORKSPACE 1','WORKSPACE 3'):
            data = [float(line.split()[-1]) for line in lines if line.startswith(key+' ') and int(line.split()[-2])>=3]
            assert len(data)==20, (key,len(data))
            results['samples'].setdefault(mode,{})[key]=data
            results['medians'].setdefault(mode,{})[key]=statistics.median(data)
        print(mode, results['medians'][mode], flush=True)
# Keep only operation names and timing; no raw environment, paths or arguments.
records = []
for line in (tmp/'events.json').read_text(encoding='utf8').splitlines():
    e = json.loads(line)
    if e['event'] in ['start','exit','region_leave','cmd_name','child_exit']:
        record = {k:e[k] for k in ['time','name','t_abs','t_rel','label','event','category'] if k in e}
        record['id'] = e['sid'].split('/')[-1]
        record['parent'] = e['sid'].split('/')[-2] if '/' in e['sid'] else None
        if e['event'] == 'start':
            record['worker'] = next((a for a in e['argv'] if a.startswith('checkout.workers=')), None)
        records.append(record)
results['trace'] = records
Path('regions.json').write_text(json.dumps(results,indent=2))
