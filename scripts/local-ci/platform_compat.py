"""Cross-platform helpers shared by Taskfile local-ci and deployment scripts."""
import os
from pathlib import Path
import shutil
import sys

try:
    import fcntl
except ImportError:  # pragma: no cover - Windows
    fcntl = None

try:
    import msvcrt
except ImportError:  # pragma: no cover - POSIX
    msvcrt = None

IS_WINDOWS = os.name == 'nt'
IS_LINUX = sys.platform.startswith('linux')


class FileLock:
    """Non-blocking exclusive file lock supporting both POSIX (fcntl) and Windows (msvcrt)."""

    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._closed = False
        if fcntl is not None:
            self._stream = self.path.open('a', encoding='utf-8')
            try:
                fcntl.flock(self._stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BaseException:
                self._stream.close()
                raise
        elif msvcrt is not None:
            self._stream = self.path.open('a+b')
            try:
                self._stream.seek(0, os.SEEK_END)
                if self._stream.tell() == 0:
                    self._stream.write(b'\0')
                    self._stream.flush()
                self._stream.seek(0)
                try:
                    msvcrt.locking(self._stream.fileno(), msvcrt.LK_NBLCK, 1)
                except OSError as error:
                    raise BlockingIOError('Lock is already held by another process') from error
            except BaseException:
                self._stream.close()
                raise
        else:  # pragma: no cover
            raise RuntimeError('Unsupported platform: neither fcntl nor msvcrt is available')

    def close(self):
        if self._closed:
            return
        self._closed = True
        try:
            if msvcrt is not None and fcntl is None:
                try:
                    self._stream.seek(0)
                    msvcrt.locking(self._stream.fileno(), msvcrt.LK_UNLCK, 1)
                except OSError:
                    pass
        finally:
            self._stream.close()

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.close()


def acquire_lock(path):
    return FileLock(path)


def is_filesystem_root(path):
    resolved = Path(path).resolve()
    return resolved == resolved.parent


def has_path_separator(value):
    return '/' in value or '\\' in value or os.sep in value


def find_bash(env=None):
    search_path = (env or os.environ).get('PATH')
    if not IS_WINDOWS:
        found = shutil.which('bash', path=search_path)
        if not found:
            raise RuntimeError('Missing prerequisite: bash')
        return found
    candidates = []
    git = shutil.which('git', path=search_path)
    if git:
        git_root = Path(git).resolve().parent.parent
        candidates.extend([git_root / 'bin' / 'bash.exe', git_root / 'usr' / 'bin' / 'bash.exe'])
    for base in (os.environ.get('ProgramFiles'), os.environ.get('ProgramFiles(x86)')):
        if base:
            candidates.append(Path(base) / 'Git' / 'bin' / 'bash.exe')
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    # Fall back to PATH only if it is not a Windows WSL stub.
    for entry in (search_path or '').split(os.pathsep):
        if not entry:
            continue
        candidate = Path(entry) / 'bash.exe'
        low = str(candidate).lower()
        if candidate.is_file() and '\\system32\\' not in low and '\\windowsapps\\' not in low:
            return str(candidate)
    raise RuntimeError('Missing prerequisite: Git Bash (bash.exe)')


def docker_user_args():
    if hasattr(os, 'getuid') and hasattr(os, 'getgid'):
        return ['--user', f'{os.getuid()}:{os.getgid()}']
    return []


def docker_ca_mount_args(env):
    explicit = env.get('SSL_CERT_FILE') or env.get('LOCAL_CI_PROXY_CA') or env.get('CODEX_PROXY_CERT')
    if explicit:
        ca = Path(explicit)
        if not ca.is_file():
            raise RuntimeError('A valid CA bundle is required by the Rust release container')
        return [
            '--mount', f'type=bind,src={ca},dst=/run/ci-ca.pem,readonly',
            '-e', 'CARGO_HTTP_CAINFO=/run/ci-ca.pem',
            '-e', 'SSL_CERT_FILE=/run/ci-ca.pem',
        ]
    default_linux_ca = Path('/etc/ssl/certs/ca-certificates.crt')
    if IS_LINUX:
        if not default_linux_ca.is_file():
            raise RuntimeError('A valid CA bundle is required by the Rust release container')
        return [
            '--mount', f'type=bind,src={default_linux_ca},dst=/run/ci-ca.pem,readonly',
            '-e', 'CARGO_HTTP_CAINFO=/run/ci-ca.pem',
            '-e', 'SSL_CERT_FILE=/run/ci-ca.pem',
        ]
    return []


def link_or_copy_dir(source, destination):
    resolved = Path(source).resolve()
    dest = Path(destination)
    try:
        dest.symlink_to(resolved, target_is_directory=True)
    except OSError:
        shutil.copytree(resolved, dest)


def host_docker_env(base=None):
    """Preserve minimal Windows OS variables required for Docker CLI named pipes."""
    env = dict(base or {})
    if IS_WINDOWS:
        for key in ('SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'ProgramFiles', 'ProgramFiles(x86)', 'USERPROFILE', 'HOME', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP', 'PROGRAMDATA', 'DOCKER_CONFIG'):
            if key in os.environ and key not in env:
                env[key] = os.environ[key]
    return env
