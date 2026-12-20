"""Compare adoptions with and without the global concurrent checkout worker override."""
from hashlib import sha256
from pathlib import Path
import tempfile
import os
import subprocess as sp
import statistics
import json
import platform
import ctypes
import time


def cpu_seconds():
    idle, kernel, user = (ctypes.c_ulonglong() for _ in range(3))
    if not ctypes.windll.kernel32.GetSystemTimes(
            ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)):
        raise ctypes.WinError()
    return (kernel.value + user.value - idle.value) / 10_000_000


root = Path(os.environ["RUNNER_TEMP"])
folder = root / 'thread-tests'
binary = folder / 'thread-tests.exe'
meta = json.loads((folder / 'build.json').read_text('utf-8-sig'))
assert sha256(binary.read_bytes()).hexdigest() == meta['sha256'].lower()
assert meta['revision'] in ('59fedb9159c025dddfd8a0f2788512d31720c0ca',
                            '13388f85ddb45d41f7f7a6a351fffb582308011e')
print(meta, flush=True)
fixture = json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
data = dict(os=platform.platform(), git=sp.check_output(['git', '--version'], text=True).strip(),
            cpus=os.cpu_count(), fixture=fixture, binary=meta, runs=[])
with tempfile.TemporaryDirectory(dir=root) as src:
    sp.run(['git', 'clone', '--local', '--no-hardlinks', '--quiet', '--no-checkout', '.', src], check=True)
    sp.run(['git', '-C', src, 'checkout', '--quiet', '--detach', fixture], check=True)
    for variant in ['default', 'overlap', 'overlap', 'default']:
        env = dict(os.environ, TEMP=str(root), TMP=str(root), STUDY_FIXTURE=src)
        test = 'concurrent_worker_latency' if variant == 'overlap' else 'isolated_thread_latency'
        cpu = cpu_seconds()
        start = time.monotonic()
        output = sp.check_output([binary, test, '--ignored', '--nocapture'],
                                 env=env, text=True, timeout=360)
        row = dict(variant=variant, host_cpu_s=round(cpu_seconds()-cpu, 3),
                   elapsed_s=round(time.monotonic()-start, 3))
        print('Full invocation', row, flush=True)
        for tag in ['WORKSPACE 1 ', 'WORKSPACE 3 ', 'FLOOR ']:
            samples = [float(line.split()[-1]) for line in output.splitlines()
                       if line.startswith(tag) and int(line.split()[-2]) >= 3]
            assert len(samples) == 20
            row[tag.strip()] = samples
            print(variant, tag, 'median', round(statistics.median(samples), 2),
                  'p95', round(sorted(samples)[18], 2), flush=True)
        data['runs'].append(row)
Path('harness-results.json').write_text(json.dumps(data, indent=2), encoding='utf-8')
