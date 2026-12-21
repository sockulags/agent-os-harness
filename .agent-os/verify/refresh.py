"""Measure write bytes and CPU for an already prepared draft after another commit."""
from pathlib import Path
import ctypes as c,hashlib,json,sys,tempfile,platform,os,subprocess as sp
exe=Path(sys.argv[1]).resolve(strict=True)
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
data=dict(os=platform.platform(),cpus=os.cpu_count(),fixture=fixture,samples=[],exe=hashlib.sha256(exe.read_bytes()).hexdigest(),
          rev=sp.check_output(['git','rev-parse','HEAD^'],text=True).strip())
assert __debug__ and data['rev']=='8077e8517a5cf0f485962de01c13f8ffbf33f003'
K=c.WinDLL('kernel32',use_last_error=True)
K.CreateJobObjectW.restype=c.c_void_p
h=c.c_void_p(K.CreateJobObjectW(None,None))
assert h.value and c.sizeof(c.c_void_p)==8
def metrics():
    # JOBOBJECT_BASIC_AND_IO_ACCOUNTING_INFORMATION / EXTENDED_LIMIT_INFORMATION
    bio=(c.c_uint64*12)()
    assert K.QueryInformationJobObject(h,8,c.byref(bio),c.sizeof(bio),None)
    mem=(c.c_uint64*18)()
    assert K.QueryInformationJobObject(h,9,c.byref(mem),c.sizeof(mem),None)
    return dict(cpu_ticks=bio[0]+bio[1],read=bio[9],write=bio[10],processes=bio[4]>>32,peak_commit=mem[17])
def sha(f):return hashlib.sha256(f.read_bytes()).digest()
with tempfile.TemporaryDirectory() as t:
    project=Path(t)/'fixture'
    sp.run(['git','clone','--quiet','--local','--no-checkout','--no-hardlinks','.',project],check=True)
    sp.run(['git','-C',project,'checkout','-b','timing-sample','--quiet',fixture],check=True)
    names=[Path(n.decode()) for n in sp.check_output(['git','-C',project,'ls-files','-z']).split(b'\0') if n]
    assert len(names)==495
    big=max(names,key=lambda f:(project/f).stat().st_size)
    want={p:sha(project/p) for p in names}
    cmd=[exe,'measure_advanced_draft','--ignored','--nocapture']
    with sp.Popen(cmd,env=dict(os.environ,ISOLATED_MEASUREMENT=str(project)),stdin=sp.PIPE,stdout=sp.PIPE,text=True) as test:
        try:
            assert K.AssignProcessToJobObject(h,c.c_void_p(int(test._handle)))
            def read(tag):
                for s in test.stdout:
                    if s.startswith(tag+' '): return s.strip()[len(tag)+1:]
                raise RuntimeError('missing '+tag)
            def go():
                test.stdin.write('go\n')
                test.stdin.flush()
            for i in range(23):
                for expected in [1-i%2,i%2]:
                    j,u,src=read('BEFORE').split(' ',2)
                    assert int(j)==i and int(u)==expected
                    prior=(Path(src)/big).stat().st_ino
                    before=metrics()
                    go()
                    ns,path=read('AFTER').split(' ',1)
                    after=metrics()
                    row={k:after[k]-before[k] for k in before if k!='peak_commit'}
                    assert row['processes']>0 and row['write']>0 and row['cpu_ticks']>0
                    dest=Path(path)
                    assert ((dest/big).stat().st_ino==prior)==bool(expected)
                    want[Path('README.md')]=sha(project/'README.md')
                    for p in names:
                        assert sha(dest/p)==want[p] and not (project/p).samefile(dest/p),p
                    assert not sp.check_output(['git','-C',dest,'status','--porcelain'])
                    with (dest/big).open('r+b') as out:
                        original=out.read(8)
                        out.seek(0)
                        out.write(b'isolated')
                    assert sha(project/big)==want[big]!=sha(dest/big)
                    with (dest/big).open('r+b') as out:out.write(original)
                    assert sha(dest/big)==want[big]
                    row.update(i=i,update=bool(expected),ns=int(ns),files=len(names),isolated=True)
                    data['samples'].append(row)
                    print(row,flush=True)
                    go()
            assert test.wait(timeout=45)==0
            data['peak_commit_bytes']=metrics()['peak_commit']
        finally:
            if test.poll() is None:test.kill()
K.CloseHandle(h)
Path('refresh.json').write_text(json.dumps(data,indent=2))
