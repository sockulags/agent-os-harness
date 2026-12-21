"""Diagnostic only. The plain-copy case is not an isolated Git checkout.
Measure sustained time to materialize all fixture bytes, excluding directories
and Git's object store from the plain source. All destinations are disposable.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import ctypes, json, os, platform, shutil, subprocess as sp, sys, tempfile, time

first=sys.argv[1]
assert first in ('plain','git') and __debug__
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
data=dict(os=platform.platform(),cpus=os.cpu_count(),fixture=fixture,first=first,samples=[])
with tempfile.TemporaryDirectory(dir=os.environ['RUNNER_TEMP']) as root,ThreadPoolExecutor(3) as pool:
    root=Path(root)
    flags=ctypes.c_uint()
    fs=ctypes.create_unicode_buffer(80)
    assert ctypes.windll.kernel32.GetVolumeInformationW(root.anchor,None,0,None,None,ctypes.byref(flags),fs,len(fs))
    data.update(fs=fs.value,block_cloning=bool(flags.value & 0x08000000))
    repo=root/'repo'
    def git(*args):
        return sp.check_output(['git','-C',repo,*args],timeout=60)
    sp.run(['git','clone','--local','--no-hardlinks','--quiet','--no-checkout','.',repo],check=True)
    git('checkout','--quiet','--detach',fixture)
    files=[Path(p.decode()) for p in git('ls-files','-z').split(b'\0') if p]
    sizes={p:(repo/p).stat().st_size for p in files}
    dirs=sorted({p.parent for p in files})
    data.update(files=len(files),checkout_bytes=sum(sizes.values()))
    def checkout(p):
        if strategy=='git':
            git('-c','checkout.workers=1','worktree','add','--detach','--quiet',p,'HEAD')
        else:
            for path in dirs:
                (p/path).mkdir(parents=True,exist_ok=True)
            for f in files:
                shutil.copyfile(repo/f,p/f)
    for strategy in (first, 'plain' if first=='git' else 'git'):
        for i in range(23):
            dests=[root/f'{strategy}-copy-{i:02d}-{j}' for j in range(3)]
            t=time.perf_counter()
            list(pool.map(checkout,dests))
            elapsed=1000*(time.perf_counter()-t)
            data['samples'].append(dict(strategy=strategy,round=i,ms=elapsed))
            for dest in dests:
                assert all((dest/f).stat().st_size==sizes[f] for f in files)
                assert not (dest/'README.md').samefile(repo/'README.md')
        print(strategy,flush=True)
Path(f'storage-{first}-first.json').write_text(json.dumps(data,indent=2))
