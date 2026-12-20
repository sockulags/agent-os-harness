"""Exercise the unpacked kit in a path containing a space. Never simulate a Windows client."""
import json
import os
from pathlib import Path
import subprocess as sp
from urllib.request import urlopen
import tempfile

import assemble
import runtimes

url = 'https://github.com/sockulags/crabos/releases/download/v1.1.1/CrabOS-1.1.1-windows-x64.zip'
with urlopen(url, timeout=100) as response:
    crab = response.read()
with tempfile.TemporaryDirectory(prefix='CrabOS test ') as folder:
    root = Path(folder)
    tools = root / 'Faltprov'
    runtimes.build(tools)
    assemble.assemble(root, Path('app'), crab, Path('crabos/tools'), Path('scripts/Starta-Harness.ps1'))
    command = [os.environ['ComSpec'], '/d', '/c', 'Faltprov.cmd']
    env = dict(os.environ, PATH=str(tools) + os.pathsep + os.environ['PATH'])
    def run(*args, expected=0):
        result = sp.run([*command, *args], cwd=root, capture_output=True, timeout=60)
        if result.returncode != expected:
            raise RuntimeError(args, result.returncode, result.stdout, result.stderr)
        if expected == 0:
            return json.loads(result.stdout)
    print(run('kontroll'))
    print((root/'SHA256.json').read_text())
    run('native1', expected=1)
    assert not (root/'Matningar').exists()
    powershell = dict(os.environ)
    powershell.pop('PSModulePath', None)
    for action in ('Check', 'Status'):
        sp.run(['powershell.exe', '-NoProfile', '-File', '.\\Starta-Harness.ps1', '-Action', action],
               cwd=root, env=powershell, check=True, timeout=120)
    assert run('status')['agents'] == 0
    day = run('dag1', '--seconds', '1')
    assert day['status'] == 'recorded' and day['jobs_at_last_sample'] == 0
    run('dag1', '--seconds', '1', expected=1)
    report = run('rapport')
    assert report['dag1'] == day and report['dag2'] == 'saknas' and report['desktop'] != 'counterbalanced'
    print('Empty queue, recording, overwrite refusal, incomplete results and server rejection verified.')
    py = tools/'python.exe'
    sp.run([py, '-B', tools/'desktop_series.py', '--help'], cwd=root, check=True)
    data = sp.check_output([py, '-B', 'benchmarks/node.py', '--repeat', '1'],
                           cwd=root/assemble.BUNDLE, env=env, timeout=180)
    measurements = json.loads(data)
    assert measurements['metadata']['node'] == 'v24.22.3'
    assert set(measurements['medians']) == {'direct5','manual2','crab2','shared5','pool2'}
    assert measurements['metadata']['crab'] == '602a41ac73326550d9df8ae962afcd508d3027be043e5667156b26dab03472cf'
    print('Five native modes on Windows Server completed with the embedded Node and Python runtimes.')
    (tools/'workday.py').write_text('raise RuntimeError("modified data")')
    run('kontroll', expected=1)
    print('A changed script failed the checksum check.')
