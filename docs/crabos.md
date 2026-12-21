# Optional managed launches with CrabOS

Use a trusted, absolute path to the CrabOS 1.1 or later executable. The environment at Harness startup controls management. No project configuration can select the wrapper. Version 1.0 continues to support manual mode.

```powershell
$env:HARNESS_CRAB_EXE = 'C:\Tools\CrabOS\crab.exe'
$env:HARNESS_CRAB_MODE = 'all'
& $env:HARNESS_CRAB_EXE --agents limit 6
& $env:HARNESS_CRAB_EXE limit 2
```

Start Harness from that terminal. Use Resources to inspect the two queues together. The combined slot count is the sum of two independent limits. Refresh before confirming a stop. Cancellation by job ID can end an entire adapter session and all of its tools.

| Mode | Work managed automatically |
| --- | --- |
| manual or unset | None. The Resources panel is available with HARNESS_CRAB_EXE. |
| checks | Named run_check shell commands after the existing approval gate |
| agents | ACP provider launches, including their ordinary child processes |
| all | Both checks and adapters |

Use plain check commands with checks or all. Remove explicit `crab exec` wrappers first to avoid nesting, or use agents mode with existing CrabOS checks. Adapter launches relay ACP over stdin and stdout. Closing the pipe asks CrabOS to terminate the process tree. When agent capacity is exhausted a new provider launch fails promptly. Set the adapter limit high enough for all parallel sessions. Set hard Windows budgets separately for both queues and account for their sum. Keep credentials out of check names and provider IDs, which become public job labels for this OS account.

A managed adapter uses the launcher home and cannot override HOME, USERPROFILE, HOMEDRIVE, HOMEPATH, CRAB_* or HARNESS_CRAB_* in its definition. An invalid mode or a missing wrapper for a managed launch causes an error. The process sample for an adapter PID now measures the wrapper alone. Use the CrabOS job counters for Windows tree totals. Git operations internal to Harness, external servers and work launched outside a managed process tree are outside these budgets. Windows Job Objects enforce the process limits. Unix process groups provide weaker cleanup guarantees if the wrapper itself is killed. Trusted commands still have host user permissions.

To return to the original behavior, stop active sessions and remove HARNESS_CRAB_MODE from the launch environment. Remove HARNESS_CRAB_EXE to hide the queue.

## Automatic profile

Set `HARNESS_CRAB_MODE=auto` at launch with a trusted `HARNESS_CRAB_EXE`. This enables both adapters and named checks, including workers. The combined Resources view can filter by the owning Harness thread. The full generated thread ID is appended to the public job label after `@`. A long provider or check name is shortened first. Provider probes without a thread retain their existing labels. Manual, checks, agents and all keep their previous behavior.

Thread IDs include creation time. No prompt, project path or conversation title is attached. Labels are hints from a local process. They cannot authorize a stop. A stop still targets the full CrabOS job ID after confirmation. Use plain named check commands so the integration wraps each one just once. The existing permission check runs before launch.

On Windows, auto also defaults to one Git checkout worker per new overlapping start. A single start keeps its usual worker count. An explicit `threads.concurrentCheckoutWorkers` setting takes precedence, including zero. Existing checkouts keep their settings. No settings file is rewritten.

### Parked projects

CrabOS can return an execution slot while an entire detached project sleeps. The supervisor stays alive and remains cancellable by its original job ID. In version 1 queue responses the optional `parked` flag distinguishes these running supervisors. Resources shows them separately. An older client can count them as running. An incoming connection or explicit start joins the normal queue and is counted as queued while waiting for capacity. Refresh the snapshot to see the transition. Opening the panel and cancelling still use the configured local executable. There is no background polling.
