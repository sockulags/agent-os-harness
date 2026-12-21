"""Compare sustained Windows Git worktrees with and without early file writeback."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import ctypes, json, os, platform, shutil, subprocess as sp, sys, tempfile, time

first=sys.argv[1]
assert first in ('early','git') and __debug__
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
    large=[p for p in files if sizes[p]>=256*1024]
    data.update(files=len(files),checkout_bytes=sum(sizes.values()))
    def checkout(p):
        git('-c','checkout.workers=1','worktree','add','--detach','--quiet',p,'HEAD')
    # Only newly created files of the disposable pinned repository are opened.
    # Request ordinary Windows file writeback, leaving every byte intact.
    def drain(folder):
        start=time.perf_counter()
        for file in large:
            with (folder/file).open('r+b') as fd:
                os.fsync(fd.fileno())
        return 1000*(time.perf_counter()-start)
    data.update(large_files=len(large),large_bytes=sum(sizes[p] for p in large))
    for strategy in (first, 'early' if first=='git' else 'git'):
        queue=[]
        with ThreadPoolExecutor(2) as background:
            for i in range(23):
                dests=[root/f'{strategy}-copy-{i:02d}-{j}' for j in range(3)]
                t=time.perf_counter()
                list(pool.map(checkout,dests))
                if strategy=='early':
                    queue.extend(background.submit(drain, p) for p in dests)
                elapsed=1000*(time.perf_counter()-t)
                data['samples'].append(dict(strategy=strategy,round=i,ms=elapsed,
                                             pending=sum(not f.done() for f in queue)))
                for dest in dests:
                    assert all((dest/f).stat().st_size==sizes[f] for f in files)
                    assert not (dest/'README.md').samefile(repo/'README.md')
            ended=time.perf_counter()
        if queue:
            data.update(tail_ms=1000*(time.perf_counter()-ended),drains=[f.result() for f in queue])
        print(strategy,flush=True)
        time.sleep(15)
Path(f'writeback-{first}-first.json').write_text(json.dumps(data,indent=2))
