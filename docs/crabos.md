# Optional managed launches with CrabOS

## Agent skills and live shared projects

With a CrabOS build supporting `mcp --session --thread`, copy its skills/crabos folder into the separate Harness home under skills/crabos. Set `HARNESS_CRAB_SESSION_MCP=1` only in the trusted launch environment, then launch Harness with `crab auto --`. Keep CRAB_HOME absolute. Leave the flag unset for older binaries. Type `/crabos Run the configured docs check` in a new thread. The optional crabos-session server exposes queue capacity and per-thread counts to main and worker sessions without granting check execution. Use named run_check for project commands. MCP clients may apply their own tool policies.

Refresh Settings → Resources for current connected clients and the cumulative number of repeat joins per live automatic Compose project. Includes waiting clients. Counts do not imply savings or distinct agents. Stop affects the whole shared project. Older queue responses work without these fields.

## Manual setup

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

A managed adapter uses the launcher home and cannot override HOME, USERPROFILE, HOMEDRIVE, HOMEPATH, CRAB_* or HARNESS_CRAB_* in its definition. An invalid mode or a missing wrapper for a managed launch causes an error. Outside Windows, the process sample for an adapter PID measures the wrapper alone. On Windows the Resources page sums the live process tree. Git operations internal to Harness, external servers and work launched outside a managed process tree are outside these budgets. Windows Job Objects enforce the process limits. Unix process groups provide weaker cleanup guarantees if the wrapper itself is killed. Trusted commands still have host user permissions.

To return to the original behavior, stop active sessions and remove HARNESS_CRAB_MODE from the launch environment. Remove HARNESS_CRAB_EXE to hide the queue.

## Automatic profile

Set `HARNESS_CRAB_MODE=auto` at launch with a trusted `HARNESS_CRAB_EXE`. This enables both adapters and named checks, including workers. The combined Resources view can filter by the owning Harness thread. The full generated thread ID is appended to the public job label after `@`. A long provider or check name is shortened first. Provider probes without a thread retain their existing labels. Manual, checks, agents and all keep their previous behavior.

Thread IDs include creation time. No prompt, project path or conversation title is attached. Labels are hints from a local process. They cannot authorize a stop. A stop still targets the full CrabOS job ID after confirmation. Use plain named check commands so the integration wraps each one just once. The existing permission check runs before launch.

On Windows, auto also defaults to one Git checkout worker per new overlapping start. A single start keeps its usual worker count. An explicit `threads.concurrentCheckoutWorkers` setting takes precedence, including zero. Existing checkouts keep their settings. No settings file is rewritten.

### Parked projects

CrabOS can return an execution slot while an entire detached project sleeps. The supervisor stays alive and remains cancellable by its original job ID. In version 1 queue responses the optional `parked` flag distinguishes these running supervisors. Resources shows them separately. An older client can count them as running. An incoming connection or explicit start joins the normal queue and is counted as queued while waiting for capacity. Refresh the snapshot to see the transition. Opening the panel and cancelling still use the configured local executable. There is no background polling.

### Windows 11 field checks with CrabOS 1.25

The [sanitized samples](crabos-workstation.json) cover two concurrent Harness 0.11.1 CLI probes. Each used its own empty HARNESS_HOME and the same disposable CRAB_HOME, with auto mode, three agent slots and one check slot. Both providers passed all nine checks, including a real prompt, read-only enforcement, cancellation and resume. No stored account data, prompts or replies are included. Four consecutive samples saw two Harness-owned agent jobs. Two intervals had positive CPU deltas on both jobs. The final sample at 150.6 seconds saw no jobs. Job memory includes child processes. The CLI adapter's own memory would omit them.

This short overlap demonstrates provider operation in scratch directories. Desktop interaction, sustained work and checks during live agent turns require separate evidence. The recorded probes ran in two processes because one invocation of probe_all iterates sequentially.

The optional test below uses six independent Harness check runners in the same immutable fixture. It verifies four concurrent readers, cancellation of one active reader, admission of a waiting reader, independent output, a common server PID and an empty queue. It does not need provider accounts. Run from the Harness root in a fresh shell with Node 24 on PATH. Point the first variable at the extracted Windows bundle.

```powershell
$bundle = (Resolve-Path .\CrabOS).Path
$env:HARNESS_CRAB_EXE = Join-Path $bundle crab.exe
$env:CRAB_PARALLEL = Join-Path $bundle examples/parallel
$env:HARNESS_CRAB_MODE = 'auto'
$env:CRAB_HOME = Join-Path ([IO.Path]::GetTempPath()) (New-Guid).ToString()
cargo test --locked -p harness-core --lib crab_parallel -- --ignored --nocapture
```

The queue directory must be new. Each check is a literal command of the form `crab compose exec --auto docs -- node read.cjs 0`. CrabOS recognizes this restricted argument syntax inside the managed check and avoids a second admission. Shell operators and quoting are outside this shortcut. Sharing requires the same directory and matching declared inputs. Independent writable checkouts are separate projects.

### Parallel provider sessions and idle release

Two real ThreadSession instances reviewed different benchmark inputs in separate scratch directories and then recovered their own identifiers after idle shutdown. This uses the current workflow with legacy_workflow disabled. Each live measurement sends two requests per provider and may consume paid usage. Run only after opting in to both accounts. Use reports from fresh successful probes of the same Harness build, keep the full reports private and use a new HARNESS_HOME for each pass.

```powershell
$env:CODEX_REPORT = (Resolve-Path .\probe-codex\result.json).Path
$env:CLAUDE_REPORT = (Resolve-Path .\probe-claude\result.json).Path
$env:HARNESS_HOME = Join-Path ([IO.Path]::GetTempPath()) (New-Guid).ToString()
$env:CRAB_HOME = Join-Path ([IO.Path]::GetTempPath()) (New-Guid).ToString()
$env:HARNESS_CRAB_MODE = 'auto'
& $env:HARNESS_CRAB_EXE --agents limit 3
cargo run --locked -p harness-cli --example workstation -- --live
```

For the direct control, use manual mode and a fresh home. The workstation example uses a ten second idle threshold in memory, waits eleven seconds, stops both providers through stop_if_idle, waits another four seconds and asks each thread for its original identifier. Both must give the right answer on the final line. An earlier exact message assertion failed because the adapter prepended a warning before a correct answer. The example reports that separately and rejects extra answer lines or a warning containing an identifier.

| Observed on Windows 11 build 26300 | [Manual](crabos-manual2.jsonl) | [Auto](crabos-auto2.jsonl) |
| --- | ---: | ---: |
| Both first replies verified, seconds from start | 12.70 | 13.55 |
| Both stopped, seconds from start | 23.83 | 24.74 |
| Both resumed answers verified, seconds from start | 35.75 | 35.86 |
| Peak sampled descendant private MiB | 1538.86 | 1538.70 |
| Observed descendants left after exit | 0 | 0 |

An external psutil 7.2.2 observer sampled all descendants of the test executable once per second and rechecked observed process identities three seconds after exit. Private memory and host use are in bytes. cpu_live is cumulative CPU seconds of processes still visible at each sample. Both modes had four consecutive samples with zero descendants during the idle interval. The automatic queue also drained. Active memory was effectively the same in this single pair. Idle release belongs to Harness in both modes. Model latency varies and these observations cannot establish a typical workday or a performance advantage.

### Two live agents with one check slot

Use the same private report paths and fresh homes as above. Set the check queue to one with `& $env:HARNESS_CRAB_EXE limit 1`. Run `cargo run --locked -p harness-cli --example workstation -- --live-checks` with Node 24 available. This sends one request to each signed-in provider. Each thread receives its own scratch directory containing a loopback HTTP test. Only the standard Harness run_check tool is requested. The example verifies both the successful check in the tool ledger and the matching request count in each reply. The 30 ms delay between requests makes queueing visible. This fixture does not measure maximum throughput.

On Windows 11, Claude verified 229 responses after 23.30 seconds and Codex verified 173 after 33.25 seconds. A [65-second observer run](crabos-parallel.json) saw both agent jobs in 22 samples, both agents and a check in 14 samples and a waiting job alongside those three processes in six samples. The observer had no gaps over 1.125 seconds, no stale jobs and no jobs in its last sample. Its provider_verified field stays false by design. The separate session assertions establish which providers ran the checks. This was a headless test with a fresh queue, distinct from the long observation.

### Measuring the agent processes on Windows

The 0.11.1 desktop test build displayed 8 MB for each of two managed main agents. The old measurement matched only the supervisor working set. At the same time independent private-byte measurements including descendants were 620.2 MiB and 359.8 MiB. A working set and private committed memory are different measurements.

The Windows Resources page now sums private bytes for each active agent and its live descendants. The total also includes the Harness executable itself. Separate workers have their own rows and a nested process is counted only at its nearest tracked agent. The sampler takes a parent snapshot without requesting memory for every process, then reads counters only for selected PIDs. It rejects older children of a reused parent where the recorded start times distinguish them. Windows process start times here have second resolution. Exited children, missing parents, inaccessible counters and processes arriving between samples can make totals incomplete. CPU covers consecutive observations of live processes in units of one logical core. The independent CrabOS panel still shows job lifetime peaks on manual refresh. Platform behavior outside Windows and the provider probe remain unchanged.

In a local desktop build, two independently resumed scratch threads displayed 579 and 355 MiB. A separate psutil walk of the same supervisors and descendants gave 578.98 and 354.71 MiB. Adding 19.09 MiB of private memory for the desktop process gave 952.78 MiB versus 953 MiB displayed. These are current values from one observation. They do not represent a memory saving. A Windows regression test holds a child allocation, releases it on a pipe signal and checks that the tree value drops before the root exits.
