"""Read system counters immediately after actual Harness timing samples."""
import ctypes as ct
from pathlib import Path
import hashlib, json, os, platform, subprocess as sp, tempfile, time

pdh=ct.WinDLL("pdh")
class Raw(ct.Structure):
    _fields_=[("status",ct.c_uint32),("stamp",ct.c_uint32*2),("a",ct.c_int64),
              ("b",ct.c_int64),("count",ct.c_uint32)]
query=ct.c_void_p()
assert __debug__ and pdh.PdhOpenQueryW(None,None,ct.byref(query))==0
tmp=Path(os.environ["RUNNER_TEMP"])
disk=rf"\LogicalDisk({tmp.drive})"
names={"disk_bytes":disk+r"\Disk Write Bytes/sec","disk_ops":disk+r"\Disk Writes/sec",
       "queue":disk+r"\Current Disk Queue Length","dirty":r"\Cache\Dirty Pages",
       "threshold":r"\Cache\Dirty Page Threshold","flushed":r"\Cache\Lazy Write Pages/sec",
       "modified_bytes":r"\Memory\Modified Page List Bytes",
       "free_mib":r"\Memory\Available MBytes"}
counters={}
for k,path in names.items():
    handle=ct.c_void_p()
    if pdh.PdhAddEnglishCounterW(query,path,None,ct.byref(handle))==0:
        counters[k]=handle
def snapshot():
    out={"clock_s":time.perf_counter()}
    assert not pdh.PdhCollectQueryData(query)
    for k,h in counters.items():
        raw=Raw()
        if not pdh.PdhGetRawCounterValue(h,None,ct.byref(raw)) and raw.status in (0,1):
            out[k]=raw.a
    return out
binary=tmp/"tested"/"thread-tests.exe"
build=json.loads(binary.with_name("build.json").read_text("utf-8-sig"))
assert build["sha256"].lower()==hashlib.sha256(binary.read_bytes()).hexdigest()
assert build["revision"]=="449a347527b26f48845df475e6d92832f1c0a98f"
fixture=json.loads(Path(".agent-os/verify/thread-reference.json").read_text())["fixture"]
rows=[]
with tempfile.TemporaryDirectory(dir=tmp) as src:
    sp.run(["git","clone","--local","--no-hardlinks","--quiet","--no-checkout",".",src],check=True)
    sp.run(["git","-C",src,"checkout","--quiet","--detach",fixture],check=True)
    env=dict(os.environ, TEMP=str(tmp), TMP=str(tmp), STUDY_FIXTURE=src,HARNESS_CRAB_MODE="auto")
    initial=snapshot()
    proc=sp.Popen([binary,"isolated_thread_latency","--ignored","--nocapture"],env=env,stdout=sp.PIPE,text=True)
    with proc:
        for line in proc.stdout:
            if line.startswith(("WORKSPACE ","FLOOR ")):
                entry=snapshot()
                flow,i,ms=line.strip().rsplit(" ",2)
                rows.append(dict(flow=flow,i=int(i),ms=float(ms),**entry))
    assert proc.returncode==0 and len(rows)==69
    last=snapshot()
pdh.PdhCloseQuery(query)
data=dict(build=build,os=platform.platform(),counters=names,fixture=fixture,
          cpus=os.cpu_count(),initial=initial,samples=rows,last=last)
print(initial,last)
Path("pressure-"+os.environ["SLOT"]+".json").write_text(json.dumps(data,indent=2))
