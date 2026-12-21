"""Observe an untouched Windows benchmark from a separate process. Host counters include other applications."""
import ctypes as c, hashlib, json, os, platform, statistics, subprocess as sp, sys, tempfile, time
from pathlib import Path
temp=Path(os.environ['RUNNER_TEMP'])
binary=temp/'candidate/thread-tests.exe'
build=json.loads(binary.with_name('build.json').read_text('utf-8-sig'))
assert __debug__ and hashlib.sha256(binary.read_bytes()).hexdigest()==build['sha256'].lower()
assert build['revision']=='620ab6d82c025bec0822a902f616c36177c448c5'
fixture=json.loads(Path('.agent-os/verify/thread-reference.json').read_text())['fixture']
report=dict(host=int(sys.argv[1]),build=build,fixture=fixture,platform=platform.platform(),cores=os.cpu_count(),
            git=sp.check_output(['git','--version'],text=True).strip(),samples=[],counters={})
K=c.WinDLL('kernel32',use_last_error=True)
K.CreateJobObjectW.restype=c.c_void_p
class Account(c.Structure):
    _fields_=[(x,c.c_int64) for x in ['user','kernel','user_period','kernel_period']]+[(x,c.c_uint32) for x in ['faults','processes','active','terminated']]+[(x,c.c_uint64) for x in ['reads','writes','other','read_bytes','write_bytes','other_bytes']]
assert c.sizeof(Account)==96
class Value(c.Structure):
    _fields_=[('state',c.c_uint32),('value',c.c_double)]

P=c.WinDLL('pdh')
q=c.c_void_p()
assert P.PdhOpenQueryW(None,0,c.byref(q))==0
counters={}
for key,path in {
        'modified':r'\Memory\Modified Page List Bytes',
        'available':r'\Memory\Available Bytes',
        'write_Bps':r'\PhysicalDisk(_Total)\Disk Write Bytes/sec',
        'write_s':r'\PhysicalDisk(_Total)\Avg. Disk sec/Write',
        'queue':r'\PhysicalDisk(_Total)\Avg. Disk Write Queue Length',
        'lazy_pages':r'\Cache\Lazy Write Pages/sec',
        'cpu':r'\Processor(_Total)\% Processor Time'}.items():
    handle=c.c_void_p()
    if not P.PdhAddEnglishCounterW(q,path,0,c.byref(handle)):
        counters[key]=handle
        report['counters'][key]=path
assert P.PdhCollectQueryData(q)==0

def sample(job,name,num,ms,started):
    begin=time.perf_counter()
    info=Account()
    assert K.QueryInformationJobObject(job,8,c.byref(info),c.sizeof(info),None)
    row=dict(series=name,index=num,ms=ms,observed=begin-started,cpu_s=(info.user+info.kernel)/1e7,
             bytes=info.write_bytes,read_bytes=info.read_bytes,processes=info.processes,host={})
    if not P.PdhCollectQueryData(q):
        for key,h in counters.items():
            out=Value()
            if not P.PdhGetFormattedCounterValue(h,0x200,None,c.byref(out)) and out.state in (0,1):
                row['host'][key]=out.value
    row['poll_ms']=1000*(time.perf_counter()-begin)
    report['samples'].append(row)

with tempfile.TemporaryDirectory(dir=temp) as tmp:
    base=Path(tmp)
    source=base/'project'
    homes=base/'checkouts'
    homes.mkdir()
    sp.run(['git','clone','--local','--no-hardlinks','--quiet','--no-checkout','.',source],check=True)
    sp.run(['git','-C',source,'checkout','--quiet','--detach',fixture],check=True)
    assert len(sp.check_output(['git','-C',source,'ls-files','-z']).rstrip(b'\0').split(b'\0'))==495
    env=dict(os.environ,HARNESS_THREAD_HOME=str(homes),STUDY_FIXTURE=str(source),HARNESS_CRAB_MODE='auto',TMP=tmp,TEMP=tmp)
    h=c.c_void_p(K.CreateJobObjectW(None,None))
    assert h.value
    gate='import subprocess,sys;assert input()=="start";sys.exit(subprocess.run(sys.argv[1:]).returncode)'
    with sp.Popen([sys.executable,'-c',gate,binary,'isolated_thread_latency','--ignored','--nocapture'],
                  stdin=sp.PIPE,stdout=sp.PIPE,env=env,text=True) as child:
        if not K.AssignProcessToJobObject(h,c.c_void_p(int(child._handle))):
            child.kill()
            raise c.WinError(c.get_last_error())
        started=time.perf_counter()
        child.stdin.write('start\n')
        child.stdin.close()
        for line in child.stdout:
            if line.startswith(('WORKSPACE ','FLOOR ')):
                name,num,ms=line.strip().rsplit(' ',2)
                sample(h,name,int(num),float(ms),started)
        assert child.wait(timeout=20)==0
    K.CloseHandle(h)
    P.PdhCloseQuery(q)
    roots=[p.parent for p in homes.glob('thread-worktrees/*/README.md')]
    assert len(roots)==len({(root/'.git').read_text() for root in roots})==92
    for file in ['README.md','.git']:
        assert len({(root/file).stat().st_ino for root in roots})==92
    report['independent']=len(roots)
    for key in ['FLOOR','WORKSPACE 1','WORKSPACE 3']:
        rows=[r for r in report['samples'] if r['series']==key]
        assert [r['index'] for r in rows]==list(range(23))
        times=[r['ms'] for r in rows[3:]]
        print(key,statistics.median(times),sorted(times)[18])
Path(f'counters207-{sys.argv[1]}.json').write_text(json.dumps(report,indent=2))
