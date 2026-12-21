"""Storage experiment only. A fixed clean fixture cannot stand in for arbitrary worktree edits."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import ctypes as c, hashlib, json, msvcrt, os, platform, shutil, statistics, subprocess as sp, sys, tempfile, time

version,first=sys.argv[1:]
assert first in ('git','clone') and __debug__
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
data=dict(version=version,os=platform.platform(),cpus=os.cpu_count(),fixture=fixture,first=first,samples=[])
kernel=c.WinDLL('kernel32',use_last_error=True)
duplicate=kernel.DeviceIoControl
duplicate.argtypes=(c.c_void_p,c.c_ulong,c.c_void_p,c.c_ulong,c.c_void_p,c.c_ulong,c.POINTER(c.c_ulong),c.c_void_p)
duplicate.restype=c.c_int

class Extent(c.Structure):
    _fields_=[('file',c.c_void_p),('source',c.c_int64),('destination',c.c_int64),('count',c.c_int64)]

def clone(src,dst,size):
    rounded=(size+65535)&~65535
    with open(src,'rb') as f,open(dst,'x+b') as g:
        g.truncate(rounded)
        extent=Extent(msvcrt.get_osfhandle(f.fileno()),0,0,rounded)
        length=c.c_ulong()
        if not duplicate(msvcrt.get_osfhandle(g.fileno()),0x98344,c.byref(extent),c.sizeof(extent),None,0,c.byref(length),None):
            raise c.WinError(c.get_last_error())
        g.truncate(size)

def git(*args,at=None,stdin=None):
    return sp.check_output(['git',*args],cwd=at or project,input=stdin,timeout=40).decode().strip()

def digest(path):
    return hashlib.sha256(path.read_bytes()).digest()

volume=Path(os.environ['STUDY_DISK_ROOT'])
with tempfile.TemporaryDirectory(dir=volume) as tmp,ThreadPoolExecutor(3) as pool:
    root=Path(tmp)
    project=root/'repo'
    git('clone','--local','--no-hardlinks','--quiet','--no-checkout','.',project,at=Path.cwd())
    git('checkout','--quiet','--detach',fixture)
    names=[Path(p) for p in git('ls-files','-z').strip('\0').split('\0')]
    sizes={p:(project/p).stat().st_size for p in names}
    big=[p for p in names if sizes[p]>=262144]
    small=b''.join(p.as_posix().encode()+b'\0' for p in names if sizes[p]<262144)
    assert len(big)==94
    parents=sorted({p.parent for p in big})
    digests={p:digest(project/p) for p in names}
    data.update(files=len(names),checkout_bytes=sum(sizes.values()),clone_bytes=sum(sz for sz in sizes.values() if sz>=262144))
    assert len(names)==495 and not git('status','--porcelain')
    def checkout(p):
        prefix=['-c','checkout.workers=1','worktree','add','--quiet','--detach']
        if mode=='git':
            git(*prefix,p,'HEAD')
        else:
            git(*prefix,'--no-checkout',p,'HEAD')
            git('read-tree','HEAD',at=p)
            git('checkout-index','-u','-z','--stdin',at=p,stdin=small)
            for folder in parents:
                (p/folder).mkdir(parents=True,exist_ok=True)
            for path in big:
                clone(project/path,p/path,sizes[path])
        written=time.perf_counter()
        if mode=='clone':
            try:
                git('update-index','--refresh',at=p)
            except sp.CalledProcessError as err:
                print("refresh diagnostics",err.output[:800],flush=True)
                missing=[path.as_posix() for path in names if not (p/path).is_file()]
                changed=[path.as_posix() for path in names if path.as_posix() not in missing and digest(p/path)!=digests[path]]
                print('missing',missing[:8],'changed',changed[:8],flush=True)
                print('diff-files',git('diff-files','--name-status',at=p)[:500],flush=True)
                print('status',git('status','--porcelain',at=p)[:500],flush=True)
                raise
        assert git('rev-parse','HEAD','--symbolic-full-name','HEAD',at=p).splitlines()==[fixture,'HEAD']
        return written
    for mode in [first]:
        dests=[]
        free=shutil.disk_usage(volume).free
        for i in range(23):
            paths=[root/f'{mode}-{i:02d}-{j}' for j in range(3)]
            start=time.perf_counter()
            materialized=max(pool.map(checkout,paths))
            data['samples'].append(dict(method=mode,round=i,written=1000*(materialized-start),ms=1000*(time.perf_counter()-start)))
            dests.extend(paths)
        times=[s['ms'] for s in data['samples'] if s['method']==mode and s['round']>=3]
        data[mode]=dict(median=statistics.median(times),p95=sorted(times)[18],used=free-shutil.disk_usage(volume).free)
        print(mode,data[mode],flush=True)
        assert all(not git('status','--porcelain',at=p) for p in dests)
        def verify(p):
            assert all(digest(p/path)==digests[path] and not (p/path).samefile(project/path) for path in names)
        list(pool.map(verify,dests))
        biggest=max(sizes,key=sizes.get)
        for i,target in enumerate(dests):
            with (target/biggest).open('r+b') as g:
                g.write(f'test-{i:04d}'.encode())
        assert digest(project/biggest)==digests[biggest] and len(set(digest(p/biggest) for p in dests))==len(dests)
        data[mode].update(isolation=True,verified=len(dests))
Path(f'extents207-{version}-{first}.json').write_text(json.dumps(data,indent=2))
