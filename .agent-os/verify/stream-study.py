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
    boundary=(size-1) & ~4095
    with open(src,'rb',buffering=0) as f,open(dst,'x+b',buffering=0) as g:
        if boundary<size:
            f.seek(boundary)
            g.seek(boundary)
            tail=f.read(size-boundary)
            assert len(tail)==size-boundary and g.write(tail)==len(tail)
        extent=Extent(msvcrt.get_osfhandle(f.fileno()),0,0,boundary)
        length=c.c_ulong()
        if not duplicate(msvcrt.get_osfhandle(g.fileno()),0x98344,c.byref(extent),c.sizeof(extent),None,0,c.byref(length),None):
            raise c.WinError(c.get_last_error())

def git(*args,at=None,stdin=None):
    return sp.check_output(['git',*args],cwd=at or project,input=stdin,timeout=40).decode().strip()

def digest(path):
    return hashlib.sha256(path.read_bytes()).digest()

volume=Path(os.environ['STUDY_DISK_ROOT'])
with tempfile.TemporaryDirectory(dir=volume) as tmp,ThreadPoolExecutor(3) as pool,ThreadPoolExecutor(12) as clone_pool:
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
    units=[c.c_ulong() for i in range(4)]
    assert kernel.GetDiskFreeSpaceW(str(volume),*[c.byref(x) for x in units]) and units[0].value*units[1].value==4096
    data['aligned_bytes']=sum(sizes[p] & ~4095 for p in big)
    data['writes_avoided_per_triple']=3*data['aligned_bytes']
    for file in big:
        with open(project/file,'r+b') as f:os.fsync(f)
    print(data['writes_avoided_per_triple'],flush=True)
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
            list(clone_pool.map(lambda q:clone(project/q,p/q,sizes[q]),big))
        written=time.perf_counter()
        if mode=='clone':
            try:
                git('-c','core.bigFileThreshold=32k','update-index','--refresh',at=p)
            except sp.CalledProcessError:
                print('wrong content', [q.as_posix() for q in names if digest(p/q)!=digests[q]][:10],flush=True)
                raise
        assert git('rev-parse','HEAD','--symbolic-full-name','HEAD',at=p).splitlines()==[fixture,'HEAD']
        return written
    for mode in [first, 'clone' if first=='git' else 'git']:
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
        def verify(path):
            ids=set()
            for folder in [project,*dests]:
                f=folder/path
                assert digest(f)==digests[path],str(path)
                stat=f.stat()
                ids.add((stat.st_dev,stat.st_ino))
            assert len(ids)==len(dests)+1
        list(pool.map(verify,names))
        biggest=max(sizes,key=sizes.get)
        for i,target in enumerate(dests):
            with (target/biggest).open('r+b') as g:
                g.write(f'test-{i:04d}'.encode())
                g.seek(-9,2)
                g.write(f'tail-{i:04d}'.encode())
        assert digest(project/biggest)==digests[biggest]
        for i,target in enumerate(dests):
            raw=(target/biggest).read_bytes()
            assert raw[:9]==f'test-{i:04d}'.encode() and raw[-9:]==f'tail-{i:04d}'.encode()
        data[mode].update(isolation=True,verified=len(dests))
        Path(f'stream215-{version}-{first}.json').write_text(json.dumps(data,indent=2))
