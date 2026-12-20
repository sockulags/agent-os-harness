"""Portable field assistant. Reads only the explicit local test installation."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess as sp
import sys

BIN = Path(__file__).resolve().parent
ROOT = BIN.parent
BUNDLE = ROOT / 'CrabOS-1.1.1'
RESULTS = ROOT / 'Matningar'
PHASES = {'native1': ('Native', 'prov1'), 'desktop1': ('Desktop', 'prov1'),
          'desktop2': ('Desktop', 'prov2'), 'native2': ('Native', 'prov2')}
IMAGE = 'node:24.22.3-bookworm-slim'


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def verify():
    manifest = json.loads((ROOT / 'SHA256.json').read_bytes())
    for name, value in manifest.items():
        path = (ROOT / name).resolve(strict=True)
        if not path.is_relative_to(ROOT) or digest(path) != value:
            raise ValueError('Kontrollsumman stämmer inte. Använd en ren uppackning.')
    import psutil
    node = sp.check_output([BIN / 'node.exe', '-v'], text=True).strip()
    crab = sp.check_output([BUNDLE / 'crab.exe', '--version'], text=True).strip()
    if (node, crab, psutil.__version__, sys.version_info[:3]) != (
            'v24.22.3', 'crab 1.1.1', '7.2.2', (3, 14, 11)):
        raise ValueError('Fel version av provverktygen.')
    win = sys.getwindowsversion()
    return dict(files=len(manifest), node=node, crab=crab, psutil=psutil.__version__,
                python=sys.version.split()[0], windows_build=win.build,
                windows_client=win.product_type == 1 and win.build >= 22000)


def series():
    import desktop_series
    return desktop_series.compare(RESULTS / 'prov1', RESULTS / 'prov2')


def collect(step):
    import field
    mode, folder = PHASES[step]
    for name, (earlier, previous) in PHASES.items():
        if name == step:
            break
        if not (RESULTS / previous / (earlier + '-inputs.json')).is_file():
            raise ValueError('Kör först ' + name)
    image = IMAGE if mode == 'Desktop' else None
    if step == 'desktop2':
        field.compare(RESULTS / 'prov1')
    # A calling PowerShell 7 process can pass a module path incompatible with
    # Windows PowerShell. Let the child resolve its own system modules.
    os.environ.pop('PSModulePath', None)
    report = field.collect(argparse.Namespace(bundle=BUNDLE, directory=RESULTS / folder,
                                              mode=mode, image=image))
    if step == 'native2':
        return series()
    return dict(step=step, status=report['status'])


def main():
    parser = argparse.ArgumentParser(description='Lokala fältprov. Se LAS-MIG.md.')
    parser.add_argument('action', nargs='?', default='kontroll',
                        choices=('kontroll', *PHASES, 'status', 'dag1', 'dag2', 'rapport'))
    parser.add_argument('--seconds', type=int, default=28800)
    args = parser.parse_args()
    action = args.action
    check = verify()
    if action == 'kontroll':
        return check
    if action in PHASES:
        if not check['windows_client']:
            raise ValueError('Jämförelsen kräver en Windows 11-klient.')
        return collect(action)
    import workday
    if action == 'rapport':
        reports = {}
        if all((RESULTS / folder / (mode + '-inputs.json')).is_file() for mode, folder in PHASES.values()):
            reports['desktop'] = series()
        else:
            reports['desktop'] = 'ofullständig'
        for day in ('dag1', 'dag2'):
            log = RESULTS / (day + '.jsonl')
            reports[day] = workday.report(log) if log.is_file() else 'saknas'
        return reports
    session = workday.Session(BUNDLE / 'crab.exe', ROOT / 'harness-desktop.exe',
                              Path(os.environ['LOCALAPPDATA']) / 'Harness-CrabOS-Preview/queue')
    if action == 'status':
        data = session.snapshot()
        data['host_cpu_percent'] = None
        return data
    RESULTS.mkdir(exist_ok=True)
    log = RESULTS / (action + '.jsonl')
    print('Mätningen pågår. Låt det här fönstret vara öppet.', file=sys.stderr, flush=True)
    workday.record(session, log, 15, args.seconds)
    return workday.report(log)


if __name__ == '__main__':
    try:
        result = main()
        print(json.dumps(result, indent=2, allow_nan=False))
        sys.exit(2 if result.get('status') == 'unfinished' else 0)
    except FileExistsError:
        sys.exit('Mätfilen finns redan. Behåll tidigare prov i en separat mapp.')
    except FileNotFoundError:
        sys.exit('Fil eller kö saknas. Kontrollera paketet och starta Harness före arbetsdagsprovet.')
    except (ValueError, KeyError, TypeError, ImportError, OSError, sp.SubprocessError) as error:
        print('Provet kunde inte slutföras. Se LAS-MIG.md.', type(error).__name__, file=sys.stderr)
        if isinstance(error, ValueError) and not isinstance(error, json.JSONDecodeError):
            print(str(error), file=sys.stderr)
        sys.exit(1)
