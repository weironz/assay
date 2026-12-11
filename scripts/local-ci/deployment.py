#!/usr/bin/env python3
"""Crater deployment controller shared by local Task and GitHub Actions."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

from platform_compat import IS_LINUX, IS_WINDOWS

ROOT = Path(__file__).resolve().parents[2]
CRATER_VERSION = '0.3.6'
CRATER_REPO = 'weironz/crater'
SECRETS = ('ASSAY_RELEASE_GITHUB_TOKEN', 'DOCKERHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN',
           'DEPLOY_PASSWORD', 'DEPLOY_BECOME_PASSWORD')
REHEARSAL_FILES = (
    'db.sql.gz',
    'objects.tar.gz',
    'objects-manifest.json',
    'backup-info.txt',
    'source.json',
    'source-images.tar.gz',
    'SHA256.json',
)
PROFILE_TOOLS = {
    'default': (
        'scripts/backup.sh',
        'scripts/backup-s3.cjs',
        'scripts/local-ci/db_fingerprint.py',
        'scripts/local-ci/deploy_config.py',
        'scripts/local-ci/deploy.sh',
    ),
    'samba': (
        'deploy/samba-production/maintenance.py',
        'deploy/samba-production/verify_acl.py',
        'deploy/samba-production/backup.py',
        'scripts/local-ci/db_fingerprint.py',
        'scripts/local-ci/image_archive.py',
    ),
}


def _bool_env(name, default):
    raw = os.getenv(name)
    if raw is None or raw == '':
        return default
    lowered = raw.strip().lower()
    if lowered in ('true', '1', 'yes'):
        return True
    if lowered in ('false', '0', 'no'):
        return False
    raise RuntimeError(name + ' must be true or false')


def target():
    host, user, directory = (os.getenv('DEPLOY_' + name, '') for name in ('HOST', 'USER', 'DIR'))
    port = os.getenv('DEPLOY_PORT', '22')
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:-]*', host) or not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_-]*', user):
        raise RuntimeError('Explicit production SSH DEPLOY_HOST and DEPLOY_USER are required')
    if (not re.fullmatch(r'/[A-Za-z0-9_./-]+', directory) or directory == '/' or
            '..' in PurePosixPath(directory).parts or not port.isdigit() or not 1 <= int(port) <= 65535):
        raise RuntimeError('Set DEPLOY_DIR to the existing absolute Assay directory and DEPLOY_PORT to a valid port')
    if os.getenv('DEPLOY_OFFLINE', 'false') not in ('true', 'false'):
        raise RuntimeError('DEPLOY_OFFLINE must be true or false')
    for name in ('DEPLOY_KNOWN_HOSTS', 'DEPLOY_SSH_KEY', 'DEPLOY_SSH_CONFIG'):
        value = os.getenv(name)
        if name == 'DEPLOY_KNOWN_HOSTS' and not value:
            raise RuntimeError('DEPLOY_KNOWN_HOSTS must name a previously verified host-key file')
        if value and not Path(value).expanduser().is_file():
            raise RuntimeError(name + ' file is unavailable')
    return host, user, directory


def blueprint(profile='default'):
    if profile not in ('default', 'samba'):
        raise RuntimeError('Unknown Crater deployment profile')
    return ROOT / ('deploy/crater/samba.blueprint.yaml' if profile == 'samba' else 'deploy/crater/deploy.blueprint.yaml')


def find_crater():
    binary_name = 'crater.exe' if IS_WINDOWS else 'crater'
    explicit = os.getenv('CRATER_BIN')
    if explicit:
        path = Path(explicit).expanduser()
        if not path.is_file():
            raise RuntimeError('CRATER_BIN points to a missing file: ' + str(path))
        return str(path.resolve())
    candidates = [
        shutil.which('crater'),
        str(ROOT / '.local-ci/tools/crater' / binary_name),
        str(Path.home() / '.local/bin' / binary_name),
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(Path(candidate).resolve())
    raise RuntimeError('Install Crater with task tools:crater (or place crater on PATH)')


def command(profile='default'):
    return [find_crater(), 'apply', '-f', str(blueprint(profile))]


def connection_args(profile='default'):
    host, user, _directory = target()
    port = os.getenv('DEPLOY_PORT', '22')
    known_hosts = str(Path(os.environ['DEPLOY_KNOWN_HOSTS']).expanduser().resolve())
    args = [
        '--host', host,
        '--user', user,
        '--port', port,
        '--known-hosts', known_hosts,
        '--strict-host-key',
    ]
    if os.getenv('DEPLOY_SSH_KEY'):
        args += ['--key', str(Path(os.environ['DEPLOY_SSH_KEY']).expanduser().resolve())]
    if os.getenv('DEPLOY_SSH_CONFIG'):
        args += ['--ssh-config', str(Path(os.environ['DEPLOY_SSH_CONFIG']).expanduser().resolve())]
    if _bool_env('DEPLOY_BECOME', default=(profile == 'samba')):
        args.append('--become')
    return args


def _sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


def _release_asset():
    arch = platform.machine().lower()
    if arch not in ('x86_64', 'amd64'):
        raise RuntimeError(f'Unsupported CPU architecture for automatic Crater download: {arch}; install crater {CRATER_VERSION} manually')
    if IS_WINDOWS:
        return 'crater-x86_64-pc-windows-msvc.zip', 'crater.exe'
    if IS_LINUX:
        return 'crater-x86_64-unknown-linux-musl.tar.gz', 'crater'
    raise RuntimeError(f'No prebuilt Crater {CRATER_VERSION} archive for {platform.system()}; install crater manually and place it on PATH')


def install_tools():
    asset, binary_name = _release_asset()
    base_url = f'https://github.com/{CRATER_REPO}/releases/download/v{CRATER_VERSION}'
    install_dir = ROOT / '.local-ci/tools/crater'
    install_dir.mkdir(parents=True, exist_ok=True)
    destination = install_dir / binary_name
    with tempfile.TemporaryDirectory(prefix='assay-crater-install-') as tmp:
        tmp_path = Path(tmp)
        sums_path = tmp_path / 'SHA256SUMS'
        archive_path = tmp_path / asset
        urllib.request.urlretrieve(f'{base_url}/SHA256SUMS', sums_path)
        expected = None
        for line in sums_path.read_text(encoding='utf-8').splitlines():
            parts = line.strip().split()
            if len(parts) >= 2 and parts[-1].lstrip('*') == asset:
                expected = parts[0].lower()
                break
        if not expected or not re.fullmatch(r'[0-9a-f]{64}', expected):
            raise RuntimeError('SHA256SUMS does not contain a valid digest for ' + asset)
        urllib.request.urlretrieve(f'{base_url}/{asset}', archive_path)
        actual = _sha256_file(archive_path)
        if actual != expected:
            raise RuntimeError(f'Crater download checksum mismatch for {asset}: expected {expected}, got {actual}')
        staged = tmp_path / (binary_name + '.new')
        if asset.endswith('.zip'):
            with zipfile.ZipFile(archive_path) as archive:
                member = next((info for info in archive.infolist()
                               if not info.is_dir() and Path(info.filename).name == binary_name), None)
                if not member:
                    raise RuntimeError(f'Archive {asset} does not contain {binary_name}')
                with archive.open(member) as src, open(staged, 'wb') as dst:
                    shutil.copyfileobj(src, dst)
        else:
            with tarfile.open(archive_path, 'r:gz') as archive:
                member = next((info for info in archive.getmembers()
                               if info.isfile() and Path(info.name).name == binary_name), None)
                if not member:
                    raise RuntimeError(f'Archive {asset} does not contain {binary_name}')
                extracted = archive.extractfile(member)
                if extracted is None:
                    raise RuntimeError(f'Could not extract {binary_name} from {asset}')
                with extracted, open(staged, 'wb') as dst:
                    shutil.copyfileobj(extracted, dst)
        if not IS_WINDOWS:
            staged.chmod(0o755)
        shutil.move(str(staged), str(destination))
    version_out = subprocess.check_output([str(destination), '--version'], cwd=ROOT, text=True).strip()
    if CRATER_VERSION not in version_out:
        raise RuntimeError(f'Installed Crater version mismatch: expected {CRATER_VERSION}, got {version_out}')
    print(f'Installed {version_out} -> {destination}', flush=True)


def environment(syntax=False):
    env = os.environ.copy()
    for name in SECRETS:
        env.pop(name, None)
    # Never inherit a caller's weakened host-key checking, credentials, or overrides.
    for name in list(env):
        if name.startswith(('CRATER_', 'ANSIBLE_')):
            env.pop(name)
    if not syntax:
        env['CRATER_KNOWN_HOSTS'] = str(Path(os.environ['DEPLOY_KNOWN_HOSTS']).expanduser().resolve())
        if os.getenv('DEPLOY_PASSWORD'):
            env['CRATER_SSH_PASSWORD'] = os.environ['DEPLOY_PASSWORD']
        if os.getenv('DEPLOY_BECOME_PASSWORD'):
            env['CRATER_BECOME_PASSWORD'] = os.environ['DEPLOY_BECOME_PASSWORD']
    return env


def _local_path_param(value):
    if not value:
        return ''
    return Path(value).expanduser().resolve().as_posix()


def _set_args(params):
    args = []
    for key, value in params.items():
        args += ['--set', f'{key}={value}']
    return args


def _fetch_rehearsal(proof, rehearsal_directory, profile='samba'):
    backup_dir = proof.get('backup', '')
    if (not isinstance(backup_dir, str) or not re.fullmatch(r'/[A-Za-z0-9_./-]+', backup_dir) or
            backup_dir == '/' or '..' in PurePosixPath(backup_dir).parts):
        raise RuntimeError('Remote backup proof did not report a valid backup directory')
    if not rehearsal_directory:
        raise RuntimeError('Rehearsal destination directory is required for company backup')
    destination = Path(rehearsal_directory).expanduser().resolve()
    if not destination.is_dir():
        raise RuntimeError('Rehearsal destination directory does not exist: ' + str(destination))
    crater = find_crater()
    conn = connection_args(profile)
    env = environment()
    for item in REHEARSAL_FILES:
        subprocess.run(
            [crater, 'fetch', *conn, '--src', f'{backup_dir}/rehearsal/{item}',
             '--dst', str(destination / item), '--chmod', '0600'],
            cwd=ROOT, env=env, check=True,
        )


def _stage_tools(profile, destination):
    """Stage remote text tools with LF line endings so Windows CRLF checkouts run cleanly on Linux."""
    for rel in PROFILE_TOOLS[profile]:
        source = ROOT / rel
        if not source.is_file():
            raise RuntimeError('Missing deployment tool file: ' + rel)
        target_path = destination / rel
        target_path.parent.mkdir(parents=True, exist_ok=True)
        target_path.write_bytes(source.read_bytes().replace(b'\r\n', b'\n'))
    return destination.resolve().as_posix()


def execute(values, profile='default'):
    target()  # Validate before even starting Crater or making remote changes.
    if profile not in ('default', 'samba'):
        raise RuntimeError('Unknown Crater deployment profile')
    operation = values.get('assay_operation')
    if not isinstance(operation, str) or not operation:
        raise RuntimeError('Explicit remote operation path is required')
    with tempfile.TemporaryDirectory(prefix='assay-crater-') as name:
        private = Path(name)
        result = private / 'completion.json'
        repo = _stage_tools(profile, private / 'tools-src')
        if profile == 'default':
            arguments = values.get('assay_arguments')
            mode = values.get('assay_mode', 'online')
            if (not isinstance(arguments, list) or len(arguments) != 12 or
                    arguments[1] != operation or mode not in ('online', 'offline')):
                raise RuntimeError('Controller deployment arguments failed pre-execution validation')
            args_file = private / 'args.json'
            args_file.write_text(json.dumps(arguments), encoding='utf-8')
            args_file.chmod(0o600)
            params = {
                'operation': operation,
                'repo': repo,
                'args_file': args_file.as_posix(),
                'mode': mode,
                'bundle': _local_path_param(values.get('assay_bundle', '')) if mode == 'offline' else '',
                'sums': _local_path_param(values.get('assay_sums', '')) if mode == 'offline' else '',
                'result': result.as_posix(),
            }
        else:
            parameters = values.get('assay_parameters')
            if not isinstance(parameters, dict):
                raise RuntimeError('Controller maintenance parameters failed pre-execution validation')
            params_file = private / 'parameters.json'
            params_file.write_text(json.dumps(parameters), encoding='utf-8')
            params_file.chmod(0o600)
            bundle = values.get('assay_bundle', '') or ''
            mode = 'offline' if bundle else 'online'
            params = {
                'operation': operation,
                'repo': repo,
                'params_file': params_file.as_posix(),
                'mode': mode,
                'bundle': _local_path_param(bundle) if bundle else '',
                'result': result.as_posix(),
            }
        invocation = [*command(profile), *connection_args(profile), *_set_args(params)]
        subprocess.run(invocation, cwd=ROOT, env=environment(), check=True)
        try:
            proof = json.loads(result.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            raise RuntimeError('Remote deployment did not produce a complete verified result') from None
        if not isinstance(proof, dict):
            raise RuntimeError('Remote deployment did not produce a complete verified result')
        if profile == 'samba' and values.get('assay_parameters', {}).get('action') == 'backup':
            _fetch_rehearsal(proof, values.get('assay_rehearsal_directory', ''), profile=profile)
        return proof


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--syntax-check', action='store_true')
    group.add_argument('--install-tools', action='store_true')
    parser.add_argument('--profile', choices=['default', 'samba'], default='default')
    args = parser.parse_args()
    try:
        if args.install_tools:
            install_tools()
        else:
            subprocess.run(
                [find_crater(), 'lint', '--strict', str(blueprint(args.profile))],
                cwd=ROOT, env=environment(syntax=True), check=True,
            )
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
