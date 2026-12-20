"""Build and smoke-test the portable kit in a disposable Windows checkout."""
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess as sp
import sys
import tempfile
from urllib.request import urlopen
import zipfile

src = Path(__file__).parent.resolve()
revision = '7335b9ac14ad922ceb45f78851307f13977d6b40'
sp.run(['git', 'diff', '--exit-code', revision, '--', 'crates', 'Cargo.toml', 'Cargo.lock'], check=True)
out = Path('bundle')
out.mkdir()
uri = 'https://github.com/sockulags/crabos/releases/download/v1.1.1/CrabOS-1.1.1-windows-x64.zip'
blob = urlopen(uri, timeout=60).read()
assert sha256(blob).hexdigest() == '20a978a1806d43dfcc30907033d9860c82c78d67f8e853e97b27715a882a4bbf'
Path('verified.zip').write_bytes(blob)
with zipfile.ZipFile('verified.zip') as archive:
    for name in ['crab.exe', 'THIRD-PARTY.txt', 'field.py', 'benchmarks/soak.py']:
        (out / Path(name).name).write_bytes(archive.read(name))
for name in ['langtest.py', 'STARTA-HAR.md']:
    shutil.copyfile(src / name, out / name)

sys.path.insert(0, str(out.resolve()))
sys.dont_write_bytecode = True
import soak
client = Path('crates/acp/tests/client.rs')
text = client.read_text(encoding='utf-8')
old = 'env!("CARGO_BIN_EXE_fake-acp-agent").into()'
replacement = 'std::env::current_exe().unwrap().with_file_name("fake-acp-agent.exe").to_str().unwrap().to_owned()'
assert text.count(old) == 1
client.write_text(text.replace(old, replacement), encoding='utf-8')
binary = Path(soak.test_program('.', 'harness-acp', ['--test', 'client']))
shutil.copyfile(binary, out / 'client-test.exe')
compiled = sp.check_output(['cargo', 'build', '--locked', '--message-format=json', '-p',
                            'harness-acp', '--bin', 'fake-acp-agent'])
fake, = (item['executable'] for item in map(json.loads, compiled.splitlines())
         if item.get('executable') and item['target']['name'] == 'fake-acp-agent')
shutil.copyfile(fake, out / 'fake-acp-agent.exe')
shutil.copyfile(soak.test_program('.', 'harness-core', ['--lib']), out / 'core-test.exe')
manifest = dict(harness=revision, kit=sp.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip(),
                sha256={p.name: sha256(p.read_bytes()).hexdigest() for p in out.iterdir()})
(out / 'build.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
archive = Path('portable-soak.zip')
with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as z:
    for path in out.iterdir():
        z.write(path, path.name)
log = Path('short.jsonl').resolve()
with tempfile.TemporaryDirectory(prefix='Harness field test ') as folder:
    with zipfile.ZipFile(archive) as z:
        z.extractall(folder)
    sp.run([sys.executable, 'langtest.py', '--log', log], check=True, cwd=folder, timeout=90)
    result = sp.run([sys.executable, 'field.py', 'soak', log], cwd=folder, capture_output=True, text=True)
    print(result.stdout, result.stderr)
    report = json.loads(result.stdout)
    assert result.returncode == 2 and report['status'] == 'short' and report['cycles'] == 1
    assert report['longest_cycle_s'] > 0 and report['harness'] == revision
    (Path(folder) / 'fake-acp-agent.exe').write_bytes(b'changed')
    reject = sp.run([sys.executable, 'langtest.py', '--log', 'invalid.jsonl'], cwd=folder,
                    capture_output=True, timeout=30)
    assert reject.returncode != 0 and b'Kontrollsumman' in reject.stderr
    assert not (Path(folder) / 'invalid.jsonl').exists()
digest = sha256(archive.read_bytes()).hexdigest()
archive.with_suffix('.zip.sha256').write_text(f'{digest}  {archive.name}\n', encoding='ascii')
print(digest)
