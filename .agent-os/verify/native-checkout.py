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
    env=dict(os.environ)
    if exe==direct:
        env.update(MSYSTEM='MINGW64',HOME=os.environ['USERPROFILE'],PATH=f'{direct.parent};{direct.parents[2]}/usr/bin;'+env['PATH'])
    cmd(exe,'-C',repo,*flags,'worktree','add','--quiet','--detach',path,'HEAD',env=env)
    return round(time.monotonic()-stamp,4)

import sys
workers=int(sys.argv[1])
with ThreadPoolExecutor(3) as pool:
 for name in ['direct', 'directthin']:
    with tempfile.TemporaryDirectory(dir=os.environ['RUNNER_TEMP']) as root:
        root=Path(root)
        repo=root/'project'
        cmd('git','clone','--quiet','--local','--no-hardlinks','--no-checkout','.',repo)
        cmd('git','-C',repo,'checkout','--quiet','--detach',fixture)
        for i in range(23):
            copies=[root/f'thread-worktrees/thread-7ac5fc3d9d81355c-2a1c-{i*3+n:x}' for n in range(3)]
            dt=list(pool.map(sample,copies))
            data.append(dict(name=name,workers=workers,trial=i,secs=dt))
            assert all((p/'README.md').is_file() for p in copies)
        print(name,workers,statistics.median(max(v['secs']) for v in data if v['trial']>=3 and v['name']==name),flush=True)
Path('worktree.json').write_text(json.dumps(data))
