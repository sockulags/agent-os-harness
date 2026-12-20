"""Install measurement-only runtimes in a private, disposable build directory."""
from pathlib import Path, PurePosixPath
import hashlib
import io
import json
from urllib.request import urlopen
import zipfile

FILES = [
    ('https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip',
     '52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964'),
    ('https://files.pythonhosted.org/packages/b4/90/e2159492b5426be0c1fef7acba807a03511f97c5f86b3caeda6ad92351a7/psutil-7.2.2-cp37-abi3-win_amd64.whl',
     'eb7e81434c8d223ec4a219b5fc1c47d0417b12be7ea866e24fb5ad6e84b3d988'),
    ('https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip',
     'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f')
]


def build(folder):
    folder.mkdir()
    for url, expected in FILES:
        with urlopen(url, timeout=100) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != expected:
            raise RuntimeError('Unexpected archive digest from ' + url)
        print(url, expected, flush=True)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for name in archive.namelist():
                if name.endswith('/'):
                    continue
                target = PurePosixPath(name)
                if target.is_absolute() or '..' in target.parts or '\\' in name or ':' in name:
                    raise RuntimeError('Unexpected archive path')
                if 'nodejs.org/' in url:
                    prefix = 'node-v24.22.3-win-x64/'
                    if name not in (prefix + 'LICENSE', prefix + 'node.exe'):
                        continue
                    target = PurePosixPath('NODE-LICENSE.txt' if name.endswith('LICENSE') else 'node.exe')
                file = folder / target
                file.parent.mkdir(parents=True, exist_ok=True)
                with file.open('xb') as f:
                    f.write(archive.read(name))
    if hashlib.sha256((folder / 'node.exe').read_bytes()).hexdigest() != '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6':
        raise RuntimeError('Unexpected Node executable')
    (folder / 'sources.json').write_bytes(json.dumps([dict(url=u,sha256=h) for u,h in FILES],indent=2).encode())


if __name__ == '__main__':
    build(Path('Faltprov'))
