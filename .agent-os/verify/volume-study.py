"""Measure Git worktree preparation only. No provider or CrabOS daemon runs."""
import hashlib
import json
import os
from pathlib import Path
import platform
import statistics, shutil
import subprocess as sp
import sys
import tempfile

first = sys.argv[1]
assert first in ('runner', 'profile') and __debug__
tmp = Path(os.environ['RUNNER_TEMP'])
reference = json.loads(Path('.agent-os/verify/thread-reference.json').read_text())
results = dict(first=first, build={}, platform=platform.platform(), cpu_count=os.cpu_count(),
               git=sp.check_output(['git', '--version'], text=True).strip(),
               fixture=reference['fixture'], samples={}, medians={})
with tempfile.TemporaryDirectory(dir=tmp) as d:
    sp.run(['git', 'clone', '--local', '--no-hardlinks', '--quiet', '--no-checkout', '.', d], check=True)
    sp.run(['git', '-C', d, 'checkout', '--quiet', '--detach', reference['fixture']], check=True)
    for mode in (first, 'runner' if first=='profile' else 'profile'):
        binary = tmp/"tested"/'thread-tests.exe'
        build = json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
        assert build['sha256'].lower() == hashlib.sha256(binary.read_bytes()).hexdigest()
        assert build['revision'] == {'profile':'6d6884524cae3de64e91d7fd1ccaa25f262eb9a9','runner':'6d6884524cae3de64e91d7fd1ccaa25f262eb9a9'}[mode]
        results["build"][mode]=build
        volume = tmp if mode=="runner" else Path(os.environ["LOCALAPPDATA"])/"Temp"
        volume.mkdir(exist_ok=True)
        results.setdefault("locations",{})[mode]=dict(drive=volume.drive,free_gib=shutil.disk_usage(volume).free//(1024**3))
        assert results["locations"][mode]["free_gib"]>=11
        env = dict(os.environ, TEMP=str(volume), TMP=str(volume), STUDY_FIXTURE=d, HARNESS_CRAB_MODE='auto')
        lines = sp.check_output([binary,'isolated_thread_latency','--ignored','--nocapture'],
                                env=env, text=True, timeout=420).splitlines()
        for key in ('FLOOR','WORKSPACE 1','WORKSPACE 3'):
            data = [float(line.split()[-1]) for line in lines if line.startswith(key+' ') and int(line.split()[-2])>=3]
            assert len(data)==20, (key,len(data))
            results['samples'].setdefault(mode,{})[key]=data
            results['medians'].setdefault(mode,{})[key]=statistics.median(data)
        print(mode, results['medians'][mode], flush=True)
Path(f'volume-{first}-first.json').write_text(json.dumps(results,indent=2))
