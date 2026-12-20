"""Portable field check with two real Harness test clients and two shell checks."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import platform
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parent


def verify(inputs):
    for name, digest in inputs.items():
        if hashlib.sha256((ROOT / name).read_bytes()).hexdigest() != digest:
            raise RuntimeError(f'Kontrollsumman stämmer inte för {name}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--hours', type=int, choices=(0, 72), default=0)
    parser.add_argument('--log', required=True, type=Path)
    args = parser.parse_args()
    if not __debug__ or sys.platform != 'win32' or sys.version_info < (3, 11):
        parser.error('Använd Python 3.11 eller senare utan -O på Windows.')
    manifest = json.loads((ROOT / 'build.json').read_bytes())
    verify(manifest['sha256'])
    import soak
    crab = ROOT / 'crab.exe'
    programs = [
        (ROOT / 'client-test.exe', 'initializes_opens_a_session_and_prompts'),
        (ROOT / 'client-test.exe', 'allowed_permission_lets_the_agent_write'),
        (ROOT / 'core-test.exe', 'checks::tests::a_check_saves_its_output_and_answers_with_its_exit_code'),
        (ROOT / 'core-test.exe', 'checks::tests::a_long_check_answers_that_it_still_runs'),
    ]
    with args.log.open('x', encoding='utf-8') as log, tempfile.TemporaryDirectory(dir=Path.home()) as home:
        def record(**fields):
            fields['utc'] = datetime.now(timezone.utc).isoformat()
            row = json.dumps(fields)
            print(row, file=log, flush=True)
            print(row, flush=True)

        record(system=platform.platform(), provider='scripted ACP', hours=args.hours, interval=120,
               crab=manifest['sha256']['crab.exe'], harness=manifest['harness'],
               test_kit=manifest['kit'], fixture='sibling fake-acp-agent.exe')
        start = time.monotonic()
        count = 0
        try:
            while True:
                duration = soak.exercise(crab, programs, Path(home))
                count += 1
                elapsed = time.monotonic() - start
                record(cycle=count, seconds=duration, elapsed=round(elapsed, 2), remaining_jobs=0)
                if elapsed >= args.hours * 3600:
                    verify(manifest['sha256'])
                    record(completed=count, elapsed=elapsed)
                    break
                time.sleep(120)
        except BaseException as error:
            record(failure=type(error).__name__, completed=count)
            raise


if __name__ == '__main__':
    main()
