from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile, json, statistics, time, subprocess as sp, os

fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
data=[]
def cmd(git, *args, **kw):return sp.check_output([git,*args],text=True,timeout=60,**kw).strip()
import shutil
root_git=Path(shutil.which('git')).parent.parent
exec_path=Path(cmd('git','--exec-path'))
paths=list(root_git.glob('*/bin/git.exe'))+[exec_path/'git.exe']
direct=next((x for x in paths if x.is_file()),Path(shutil.which('git')))
print('git',shutil.which('git'),exec_path,direct,flush=True)
def sample(path):
    stamp=time.monotonic()
    exe=direct if name.startswith('direct') else 'git'
    flags=['-c','checkout.workers='+str(workers)]
    if name.endswith('cache'):flags+=['-c','core.fscache=true']
    elif name.endswith('plain'):flags+=['-c','core.fscache=false','-c','core.preloadindex=false']
    elif name.endswith('thin'):flags+=['-c','core.bigFileThreshold=1m']
    elif name.endswith('nosync'):flags+=['-c','core.fsync=-all']
    log=path.with_suffix('.log')
    trace={'GIT_TRACE2_EVENT':str(log)} if i%3==0 else {}
    env=dict(os.environ,**trace)
    if exe==direct:
        env.update(MSYSTEM='MINGW64',HOME=os.environ['USERPROFILE'],PATH=f'{direct.parent};{direct.parents[2]}/usr/bin;'+env['PATH'])
    cmd(exe,'-C',repo,*flags,'worktree','add','--quiet','--detach',path,'HEAD',env=env)
    return round(time.monotonic()-stamp,4)

settings=[('default',12),('direct',1),('direct',4),('direct',12),('directcache',4),('directplain',4),('directthin',4),('directnosync',4)]
with tempfile.TemporaryDirectory(dir=os.environ['RUNNER_TEMP']) as root,ThreadPoolExecutor(3) as pool:
    root=Path(root)
    repo=root/'project'
    cmd('git','clone','--quiet','--local','--no-hardlinks','--no-checkout','.',repo)
    cmd('git','-C',repo,'checkout','--quiet','--detach',fixture)
    for i in range(10):
        for name,workers in (settings[i%8:]+settings[:i%8]):
            copies=[root/f't-{i}-{name}-{workers}-{n}' for n in range(3)]
            try:
                dt=list(pool.map(sample,copies))
                rows=[]
                for p in copies:
                    log=p.with_suffix('.log')
                    if log.is_file():
                        events=[json.loads(line) for line in log.read_text().splitlines()]
                        rows.append([(e.get('label',e.get('event')),e.get('category'),e.get('t_rel')) for e in events if e.get('t_rel',0)>.04])
                data.append(dict(name=name,workers=workers,trial=i,secs=dt,trace=rows))
                assert all((p/'README.md').is_file() for p in copies)
            finally:
                for p in copies:
                    if (p/'.git').is_file():cmd('git','-C',repo,'worktree','remove','--force',p)
        print(i,[(name,w,round(statistics.median(max(v['secs']) for v in data if v['workers']==w and v['name']==name),3)) for name,w in settings],flush=True)
Path('worktree.json').write_text(json.dumps(data))
