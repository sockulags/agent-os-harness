"""Compare the unmodified Harness test binary with and without Git parallel file writes."""
from hashlib import sha256
from pathlib import Path
import tempfile
import os
import subprocess as sp
import statistics
import json
import platform

root = Path(os.environ["RUNNER_TEMP"])
folder = root / 'thread-tests'
binary = folder / 'thread-tests.exe'
meta = json.loads((folder / 'build.json').read_text('utf-8-sig'))
assert sha256(binary.read_bytes()).hexdigest() == meta['sha256'].lower()
assert meta['revision'] == '7335b9ac14ad922ceb45f78851307f13977d6b40'
print(meta, flush=True)
fixture = json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
data = dict(os=platform.platform(), git=sp.check_output(['git', '--version'], text=True).strip(),
            cpus=os.cpu_count(), fixture=fixture, binary=meta, runs=[])
with tempfile.TemporaryDirectory(dir=root) as src:
    sp.run(['git', 'clone', '--local', '--no-hardlinks', '--quiet', '--no-checkout', '.', src], check=True)
    sp.run(['git', '-C', src, 'checkout', '--quiet', '--detach', fixture], check=True)
    for variant in ['default', 'serial', 'serial', 'default']:
        env = dict(os.environ, TEMP=str(root), TMP=str(root), STUDY_FIXTURE=src)
        if variant == 'serial':
            # Above the entire fixture. Keep the unmodified Harness binary and worker setting.
            i = int(env.get('GIT_CONFIG_COUNT', '0'))
            env['GIT_CONFIG_COUNT'] = str(i+1)
            env['GIT_CONFIG_KEY_'+str(i)] = 'checkout.thresholdForParallelism'
            env['GIT_CONFIG_VALUE_'+str(i)] = '500000'
        output = sp.check_output([binary, 'isolated_thread_latency', '--ignored', '--nocapture'],
                                 env=env, text=True, timeout=360)
        row = dict(variant=variant)
        for tag in ['WORKSPACE 1 ', 'WORKSPACE 3 ', 'FLOOR ']:
            samples = [float(line.split()[-1]) for line in output.splitlines()
                       if line.startswith(tag) and int(line.split()[-2]) >= 3]
            assert len(samples) == 20
            row[tag.strip()] = samples
            print(variant, tag, 'median', round(statistics.median(samples), 2),
                  'p95', round(sorted(samples)[18], 2), flush=True)
        data['runs'].append(row)
Path('harness-results.json').write_text(json.dumps(data, indent=2), encoding='utf-8')
