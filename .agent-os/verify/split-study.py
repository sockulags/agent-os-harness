"""Windows Git-only storage diagnostic. Keep full detached working copies until cleanup."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib, json, os, platform, shutil, subprocess as sp, sys, tempfile, time
first=sys.argv[1]
assert first in ('single','split') and __debug__
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
data=dict(os=platform.platform(),cpus=os.cpu_count(),fixture=fixture,first=first,samples=[])
a=Path(os.environ['RUNNER_TEMP'])
b=Path(os.environ['LOCALAPPDATA'])/'Temp'
b.mkdir(exist_ok=True)
assert a.drive!=b.drive and shutil.disk_usage(a).free>13*1024**3 and shutil.disk_usage(b).free>4*1024**3
data.update(drives=[a.drive,b.drive])
gitdir=Path(shutil.which('git')).parent.parent
exe=next(x for x in gitdir.glob('*/bin/git.exe') if x.is_file())
env=dict(os.environ,MSYSTEM='MINGW64',HOME=os.environ['USERPROFILE'],PATH=f'{exe.parent};{gitdir}/usr/bin;'+os.environ['PATH'])
with tempfile.TemporaryDirectory(dir=a) as local,tempfile.TemporaryDirectory(dir=b) as other,ThreadPoolExecutor(3) as pool:
    local,other=Path(local),Path(other)
    repo=local/'repo'
    def git(*args):
        return sp.check_output([exe,'-C',repo,*args],env=env,timeout=70)
    sp.run(['git','clone','--local','--no-hardlinks','--quiet','--no-checkout','.',repo],check=True)
    git('checkout','--quiet','--detach',fixture)
    files=[Path(p.decode()) for p in git('ls-files','-z').split(bytes(1)) if p]
    sizes={p:(repo/p).stat().st_size for p in files}
    data.update(files=len(files),checkout_bytes=sum(sizes.values()))
    def checkout(p):
        t=time.perf_counter()
        git('-c','checkout.workers=1','worktree','add','--detach','--quiet',p,'HEAD')
        return 1000*(time.perf_counter()-t)
    def check(p):
        assert all((p/f).stat().st_size==sizes[f] for f in files)
        assert not (p/'README.md').samefile(repo/'README.md')
    for strategy in (first, 'single' if first=='split' else 'split'):
        copies=[]
        for i in range(23):
            paths=[(other if strategy=='split' and j==2 else local)/f'{strategy}-{i:02d}-{j}' for j in range(3)]
            t=time.perf_counter()
            durations=list(pool.map(checkout,paths))
            elapsed=1000*(time.perf_counter()-t)
            data['samples'].append(dict(strategy=strategy,round=i,ms=elapsed,individual=durations))
            copies.extend(paths)
        list(pool.map(check,copies))
        print(strategy,flush=True)
Path(f'split-{first}-first.json').write_text(json.dumps(data,indent=2))
