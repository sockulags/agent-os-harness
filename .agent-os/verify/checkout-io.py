"""Measure Git's portion of Windows workspace adoption using the pinned fixture.

Standalone experiment, without Harness session work or changes to the CI gates.
Host CPU includes other processes. Validate each copy outside the timed interval.
"""
import ctypes
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import platform
import statistics
import subprocess as sp
import tempfile
import time


def cpu_seconds():
    idle, kernel, user = (ctypes.c_ulonglong() for _ in range(3))
    if not ctypes.windll.kernel32.GetSystemTimes(
            ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)):
        raise ctypes.WinError()
    return (kernel.value + user.value - idle.value) / 10_000_000


def git(repo, *args):
    return sp.check_output(['git', '-C', repo, *args], text=True, timeout=60).strip()


def batch(pool, repo, copies, workers, expected):
    def checkout(copy):
        try:
            git(repo, '-c', f'checkout.workers={workers}', 'worktree', 'add',
                '--quiet', '--detach', copy, 'HEAD')
            return True
        except sp.CalledProcessError:
            return False

    before = cpu_seconds()
    t = time.perf_counter()
    success = list(pool.map(checkout, copies))
    elapsed = time.perf_counter() - t
    cpu = cpu_seconds() - before
    for copy, ok in zip(copies, success):
        if ok and (git(copy, 'rev-parse', 'HEAD') != expected or not (copy / 'README.md').is_file()
                   or git(copy, 'status', '--porcelain')):
            raise RuntimeError('Unexpected checkout contents')
    return dict(workers=workers, width=len(copies), host_cpu_s=round(cpu, 5),
                elapsed_ms=round(elapsed * 1000, 3), failures=success.count(False))


def main():
    fixture = json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
    data = dict(os=platform.platform(), git=git('.', '--version'), cpus=os.cpu_count(),
                fixture=fixture, samples=[])
    print(data, flush=True)
    orders = [(12, 1, 8, 4), (1, 4, 12, 8), (4, 8, 1, 12), (8, 12, 4, 1)]
    with ThreadPoolExecutor(max_workers=3) as pool:
        for i in range(-3, 20):
            with tempfile.TemporaryDirectory(dir=os.environ['RUNNER_TEMP']) as root:
                repo = Path(root) / 'fixture'
                git('.', 'clone', '--local', '--no-hardlinks', '--quiet', '--no-checkout', '.', repo)
                git(repo, 'checkout', '--quiet', '--detach', fixture)
                for width in ((1, 3) if i % 2 == 0 else (3, 1)):
                    for workers in orders[(i + width) % len(orders)]:
                        targets = [repo.parent / f'thread-{width}-{workers}-{k}' for k in range(width)]
                        row = batch(pool, repo, targets, workers, fixture)
                        data['samples'].append(dict(row, trial=i))
                print('Finished trial', i, flush=True)

    for width in (1, 3):
        for workers in (1, 4, 8, 12):
            rows = [r for r in data['samples'] if r['width'] == width and
                    r['workers'] == workers and r['trial'] >= 0]
            print(width, workers, 'failures', sum(r['failures'] for r in rows), flush=True)
            valid = [r for r in rows if not r['failures']]
            if len(valid) == 20:
                print('elapsed ms median/p95', statistics.median(r['elapsed_ms'] for r in rows),
                      sorted(r['elapsed_ms'] for r in rows)[18], 'host CPU seconds median',
                      statistics.median(r['host_cpu_s'] for r in rows))
    Path('checkout-results.json').write_text(json.dumps(data, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
