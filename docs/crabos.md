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
