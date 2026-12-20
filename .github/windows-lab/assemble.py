"""Create the exact portable layout from independently verified binary builds."""
from pathlib import Path
import hashlib
import io
import json
import zipfile

HERE = Path(__file__).parent.resolve()
BUNDLE = 'CrabOS-1.1.1'


def put(target, data):
    target.parent.mkdir(exist_ok=True, parents=True)
    with target.open('xb') as f:
        f.write(data)


def assemble(root, harness, crab, tools, launch):
    if hashlib.sha256(crab).hexdigest() != '20a978a1806d43dfcc30907033d9860c82c78d67f8e853e97b27715a882a4bbf':
        raise ValueError('Wrong CrabOS zip')
    app = (harness / 'harness-desktop.exe').read_bytes()
    if hashlib.sha256(app).hexdigest() != '03221ab684a9b45372b23859df988ecfaf62abfb12f3cf565613ebe49399a51b':
        raise ValueError('Wrong Harness executable')
    if json.loads((harness / 'build.json').read_bytes())['commit'] != '59fedb9159c025dddfd8a0f2788512d31720c0ca':
        raise ValueError('Unexpected commit')
    put(root/'harness-desktop.exe', app)
    put(root/'build.json', (harness / 'build.json').read_bytes())
    put(root/'Starta-Harness.ps1', launch.read_bytes().replace(b'\r\n', b'\n'))
    with zipfile.ZipFile(io.BytesIO(crab)) as archive:
        for name in archive.namelist():
            put(root/BUNDLE/name, archive.read(name))
        put(root/'Faltprov/field.py', archive.read('field.py'))
    for name in ('workday.py', 'desktop_series.py'):
        put(root/'Faltprov'/name, (tools/name).read_bytes().replace(b'\r\n', b'\n'))
    put(root/'Faltprov/prov.py', (HERE/'prov.py').read_bytes().replace(b'\r\n', b'\n'))
    put(root/'Faltprov.cmd', (HERE/'Faltprov.cmd').read_bytes().replace(b'\r\n', b'\n').replace(b'\n', b'\r\n'))
    hashes = {p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
              for p in sorted(root.rglob('*')) if p.is_file()}
    put(root/'SHA256.json', json.dumps(hashes, indent=2, sort_keys=True).encode())
    print('Manifest', hashlib.sha256((root/'SHA256.json').read_bytes()).hexdigest(), flush=True)
