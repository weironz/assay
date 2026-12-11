#!/usr/bin/env python3
"""Local release pipeline. All containers and outputs are isolated from deployments."""
import argparse
import contextlib
import datetime
import gzip
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

from platform_compat import (
    IS_LINUX,
    IS_WINDOWS,
    acquire_lock,
    docker_ca_mount_args,
    docker_user_args,
    find_bash,
    has_path_separator,
    is_filesystem_root,
    link_or_copy_dir,
)

ROOT = Path(__file__).resolve().parents[2]
STEPS = ('test-deployment', 'test-web', 'test-api', 'test-cli', 'test-agent', 'build-images', 'build-cli', 'smoke')
SERVICES = {'api': 'apps/api', 'web': 'apps/web', 'samba-agent': 'agents/samba'}
ASSETS = ('assay-x86_64-unknown-linux-musl', 'assay-x86_64-pc-windows-msvc.exe', 'assay-samba-agent-x86_64-unknown-linux-musl')


def call(args, *, cwd=ROOT, env=None, capture=False, data=None, check=True):
    result = subprocess.run([str(a) for a in args], cwd=cwd, env=env,
                            input=data, text=True, encoding='utf-8', errors='replace', check=check,
                            stdout=subprocess.PIPE if capture else None,
                            stderr=subprocess.PIPE if capture else None)
    return result.stdout.strip() if capture else result


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def source():
    commit = call(['git', 'rev-parse', 'HEAD'], capture=True)
    digest = hashlib.sha256()
    paths = call(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], capture=True)
    for name in sorted(set(paths.split('\0')) - {''}):
        path = ROOT / name
        digest.update(name.encode() + b'\0')
        if path.is_symlink():
            digest.update(os.readlink(path).encode())
        elif path.is_file():
            digest.update(str(path.stat().st_mode & 0o111).encode())
            digest.update(bytes.fromhex(sha256(path)))
        else:
            digest.update(b'deleted')
    return {'commit': commit, 'sourceSha256': digest.hexdigest()}


def clean_source():
    if call(['git', 'status', '--porcelain', '--untracked-files=all'], capture=True):
        raise RuntimeError('Commit source changes before recording verification or publishing')
    return source()


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, indent=2) + '\n', encoding='utf-8')
    temporary.replace(path)


def inspect_image_id(reference, env):
    """Return the canonical OCI config digest on both classic Docker and containerd stores."""
    inspected = json.loads(call(['docker', 'image', 'inspect', reference], capture=True, env=env))
    if not inspected or not isinstance(inspected[0], dict):
        raise RuntimeError('Could not inspect local image: ' + reference)
    entry = inspected[0]
    descriptor = entry.get('Descriptor') or {}
    annotations = descriptor.get('annotations') or {}
    config = annotations.get('config.digest')
    if isinstance(config, str) and re.fullmatch(r'sha256:[0-9a-f]{64}', config):
        return config
    return entry['Id']


class Pipeline:
    def __init__(self):
        self.version = os.getenv('LOCAL_CI_VERSION') or json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['version']
        if not re.fullmatch(r'\d+\.\d+\.\d+', self.version):
            raise ValueError('VERSION must be an explicit X.Y.Z, never latest')
        self.namespace = os.getenv('LOCAL_CI_DOCKERHUB_NAMESPACE', 'willdockerhub')
        self.repository = os.getenv('LOCAL_CI_GITHUB_REPOSITORY', 'weironz/assay')
        if not re.fullmatch(r'[a-z0-9][a-z0-9_-]*', self.namespace):
            raise ValueError('Invalid Docker Hub namespace')
        if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', self.repository):
            raise ValueError('Invalid GitHub repository')
        state = Path(os.getenv('LOCAL_CI_STATE_DIR', ROOT / '.local-ci')).resolve()
        # This is an output/cache directory, never a deployment directory.
        if state in (ROOT, Path('/data/assay').resolve()) or is_filesystem_root(state):
            raise ValueError('Use a dedicated local CI output directory')
        self.state = state / self.version
        self.dist = self.state / 'dist'
        self.state.mkdir(parents=True, exist_ok=True)
        self.dist.mkdir(exist_ok=True)
        self.env = os.environ.copy()
        # Publication credentials are selected only for the commands that need
        # them, never forwarded to compilers or Docker build commands.
        for key in ('ASSAY_RELEASE_GITHUB_TOKEN', 'DOCKERHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN',
                    'DEPLOY_PASSWORD', 'DEPLOY_BECOME_PASSWORD'):
            self.env.pop(key, None)
        for key in list(self.env):
            if key.startswith('COMPOSE_'):
                self.env.pop(key)
        cargo = os.getenv('CARGO', 'cargo')
        if has_path_separator(cargo):
            self.env['PATH'] = str(Path(cargo).parent) + os.pathsep + self.env.get('PATH', '')
        self.cargo = cargo

    def github_env(self):
        env = self.env.copy()
        token = os.getenv('ASSAY_RELEASE_GITHUB_TOKEN') or os.getenv('GH_TOKEN') or os.getenv('GITHUB_TOKEN')
        if not token:
            raise RuntimeError('Export ASSAY_RELEASE_GITHUB_TOKEN (or GH_TOKEN/GITHUB_TOKEN) for GitHub operations')
        # Keep the platform's inherited authentication unchanged elsewhere.
        env['GH_TOKEN'] = token
        return env

    def gh(self, *arguments, capture=False):
        return call(['gh', *arguments], env=self.github_env(), capture=capture)

    @contextlib.contextmanager
    def dockerhub_login(self):
        token = os.getenv('DOCKERHUB_TOKEN')
        if not token:
            raise RuntimeError('Export DOCKERHUB_TOKEN for publication; saved Docker logins are not used')
        username = os.getenv('DOCKERHUB_USERNAME', '')
        if not re.fullmatch(r'[a-z0-9][a-z0-9_-]*', username):
            raise RuntimeError('Set DOCKERHUB_USERNAME to the login account when binding DOCKERHUB_TOKEN')
        with tempfile.TemporaryDirectory(prefix='assay-docker-auth-') as directory:
            env = self.env.copy()
            # Keep the selected local endpoint while isolating login state.
            endpoint = env.get('DOCKER_HOST')
            if env.get('DOCKER_CONTEXT') or not endpoint:
                context = env.get('DOCKER_CONTEXT') or call(['docker', 'context', 'show'], env=env, capture=True)
                endpoint = call(['docker', 'context', 'inspect', context, '--format', '{{(index .Endpoints "docker").Host}}'], env=env, capture=True)
            if not endpoint.startswith(('unix://', 'npipe://')):
                raise RuntimeError('Publication refuses remote Docker daemons')
            original = Path(env.get('DOCKER_CONFIG', Path.home() / '.docker'))
            config = json.loads((original / 'config.json').read_text(encoding='utf-8')) if (original / 'config.json').is_file() else {}
            private = Path(directory) / 'config.json'
            private.write_text(json.dumps({'proxies': config.get('proxies', {})}), encoding='utf-8')
            private.chmod(0o600)
            if (original / 'cli-plugins').is_dir():
                link_or_copy_dir(original / 'cli-plugins', Path(directory) / 'cli-plugins')
            env.update(DOCKER_CONFIG=directory, DOCKER_HOST=endpoint)
            env.pop('DOCKER_CONTEXT', None)
            result = subprocess.run(['docker', 'login', '--username', username, '--password-stdin'],
                                    input=token + '\n', text=True, env=env, capture_output=True)
            if result.returncode:
                raise RuntimeError('Docker Hub login failed; check the configured publication credentials')
            print('Docker Hub login succeeded (temporary credentials)', flush=True)
            yield env

    def auth_check(self):
        self.local_docker()
        with self.dockerhub_login():
            pass
        self.gh('api', 'user', '--jq', '.login')
        self.gh('api', 'repos/' + self.repository, '--jq', '.full_name')
        print('Authentication and repository access checked; image pushes and Release uploads are checked during publication', flush=True)

    def version_check(self):
        values = [json.loads((ROOT / f).read_text(encoding='utf-8'))['version'] for f in ['package.json', 'apps/api/package.json', 'apps/web/package.json']]
        for directory in ['cli', 'agents/samba']:
            values.append(re.search(r'^version = "([^"]+)"', (ROOT / directory / 'Cargo.toml').read_text(encoding='utf-8'), re.M)[1])
        if any(value != self.version for value in values):
            raise RuntimeError('VERSION must match root/API/Web/CLI/Agent package versions')

    def local_docker(self):
        endpoint = self.env.get('DOCKER_HOST')
        explicit_context = self.env.get('DOCKER_CONTEXT')
        if explicit_context or not endpoint:
            context = explicit_context or call(['docker', 'context', 'show'], capture=True, env=self.env)
            endpoint = call(['docker', 'context', 'inspect', context, '--format', '{{(index .Endpoints "docker").Host}}'], capture=True, env=self.env)
        if not endpoint.startswith(('unix://', 'npipe://')):
            raise RuntimeError('Local CI refuses remote Docker daemons; production uses the explicit SSH deploy task')
        call(['docker', 'info', '--format', 'Docker {{.ServerVersion}}'], env=self.env)

    def doctor(self):
        self.version_check()
        required = ['docker', 'gh', 'git', self.cargo]
        if not IS_WINDOWS:
            required += ['cargo-xwin', 'clang-cl', 'lld-link', 'llvm-lib', 'llvm-dlltool']
        for tool in required:
            if not shutil.which(tool, path=self.env.get('PATH')):
                raise RuntimeError('Missing prerequisite: ' + tool)
        self.local_docker()
        call(['docker', 'compose', 'version'], env=self.env)
        call([self.cargo, '--version'], env=self.env)
        call([self.cargo, 'fmt', '--version'], env=self.env)
        call([self.cargo, 'clippy', '--version'], env=self.env)
        if not IS_WINDOWS:
            call([self.cargo, 'xwin', '--version'], env=self.env)
            call(['clang-cl', '--version'], env=self.env)
            call(['lld-link', '--version'], env=self.env)
        print('Version and local prerequisites checked; Docker Hub write access is checked on push', flush=True)

    def mark(self, step, **outputs):
        write_json(self.state / (step + '.json'), {**source(), 'version': self.version,
                   'step': step, 'passedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), **outputs})

    def receipt(self, step):
        path = self.state / (step + '.json')
        if not path.is_file():
            raise RuntimeError('Run the missing task first: ' + step)
        value = json.loads(path.read_text())
        current = source()
        if value.get('version') != self.version or any(value.get(k) != v for k, v in current.items()):
            raise RuntimeError('Source changed; rerun the stale task: ' + step)
        return value

    def build_flags(self):
        flags = ['--platform', 'linux/amd64', '--provenance=false', '--sbom=false']
        ca = os.getenv('LOCAL_CI_PROXY_CA') or os.getenv('CODEX_PROXY_CERT')
        if ca:
            if not Path(ca).is_file():
                raise RuntimeError('Configured proxy CA file is missing')
            flags += ['--secret', 'id=proxy_ca,src=' + ca]
        return flags

    def image(self, service, test=False):
        return f'assay-local/{service}{"-test" if test else ""}:{self.version}-{source()["commit"][:12]}'

    def docker_build(self, service, test=False):
        self.local_docker()
        self.version_check()
        args = ['docker', 'buildx', 'build', *self.build_flags(), '--load', '-t', self.image(service, test)]
        args += ['--label', 'org.opencontainers.image.revision=' + source()['commit'],
                 '--label', 'org.opencontainers.image.version=' + self.version]
        if test:
            args += ['--target', 'builder']
        if service == 'web':
            args += ['--build-arg', 'VITE_API_BASE_URL=']
        if service == 'samba-agent' and not test:
            artifact = self.rust_release('agents/samba', 'assay-samba-agent')
            context = self.state / 'agent-image-artifact'
            context.mkdir(exist_ok=True)
            shutil.copy2(artifact, context / 'assay-samba-agent')
            self.agent_build_sha256 = sha256(artifact)
            args += ['--build-arg', 'BUILD_FROM=prebuilt-artifact', '--build-context', 'release-artifacts=' + str(context)]
        call([*args, str(ROOT / SERVICES[service])], env=self.env)
        if os.getenv('LOCAL_CI_PRUNE_BUILD_CACHE') == 'true':
            self.local_docker()
            output=call(['docker','builder','prune','--all','--force'],env=self.env,capture=True)
            print('Dedicated local builder cache cleaned: '+output.splitlines()[-1],flush=True)
        return self.image(service, test)

    def rust_release(self, directory, binary):
        target = self.state.parent / 'cache' / ('target-agent-musl' if directory == 'agents/samba' else 'target-cli-musl')
        cargo_home = self.state.parent / 'cache/cargo-musl'
        registry = Path(self.env.get('CARGO_HOME', Path.home() / '.cargo')) / 'registry'
        for path in [target, cargo_home, registry]:
            path.mkdir(parents=True, exist_ok=True)
        ca_args = docker_ca_mount_args(self.env)
        call(['docker', 'run', '--rm', '--platform', 'linux/amd64', *docker_user_args(),
              '--mount', f'type=bind,src={ROOT / directory},dst=/source,readonly',
              '--mount', f'type=bind,src={target},dst=/target',
              '--mount', f'type=bind,src={cargo_home},dst=/cargo',
              '--mount', f'type=bind,src={registry},dst=/cargo/registry',
              *ca_args,
              '-e', 'CARGO_HOME=/cargo',
              '-w', '/source', self.env.get('LOCAL_CI_RUST_IMAGE', 'rust:1.99-alpine'),
              'cargo', 'build', '--locked', '--release', '--target-dir', '/target', '--bin', binary], env=self.env)
        return target / 'release' / binary

    @contextlib.contextmanager
    def sandbox(self, purpose, images=None):
        self.local_docker()
        project = 'assay-local-ci-' + purpose + '-' + secrets.token_hex(5)
        env = self.env.copy()
        env['LOCAL_CI_TEST_PORT'] = str(free_port())
        env['LOCAL_CI_TEST_URL'] = 'http://127.0.0.1:' + env['LOCAL_CI_TEST_PORT']
        if images:
            env.update(LOCAL_CI_API_IMAGE=images['api'], LOCAL_CI_WEB_IMAGE=images['web'])
        command = ['docker', 'compose', '--project-directory', str(ROOT), '--env-file', os.devnull,
                   '-p', project, '-f', str(ROOT / 'deploy/local-ci/docker-compose.yaml')]
        if purpose == 'upgrade':
            # The default stack seeds an empty database. A production-copy
            # rehearsal must exercise the no-seed upgrade startup instead.
            env['LOCAL_CI_UPGRADE_ADMIN_EMAIL'] = 'admin@example.com'
            command += ['-f', str(ROOT / 'deploy/local-ci/upgrade.compose.yaml')]
        def compose(*args, **kwargs):
            return call([*command, *args], env=env, **kwargs)
        try:
            yield compose, env, project + '_default'
        finally:
            # Only our unique project and its disposable volumes are eligible.
            if not re.fullmatch(r'assay-local-ci-[a-z]+-[0-9a-f]{10}', project):
                raise RuntimeError('Invalid sandbox cleanup project')
            compose('--profile', 'smoke', 'down', '--volumes', '--remove-orphans')

    def test_deployment(self):
        for directory in ['deploy/aliyun/tests', 'deploy/aliyun-Cloudflare-Tunnel/tests', 'deploy/samba-production', 'scripts/local-ci/tests']:
            call([sys.executable, '-m', 'unittest', 'discover', '-s', directory, '-p', 'test_*.py'], env=self.env)
        call([find_bash(self.env), 'scripts/test-backup.sh'], env=self.env)
        call(['node', '--test', 'scripts/test-backup-s3.cjs'], env=self.env)
        call(['node', '--test', 'deploy/samba-test/tests/test-origin.test.cjs'], env=self.env)
        self.mark('test-deployment')

    def test_web(self):
        image = self.docker_build('web', True)
        # One contract test imports the server's scope definitions relative to
        # the web tree. Keep that source relationship without baking API files
        # or credentials into the production Web image.
        call(['docker', 'run', '--rm', '--mount',
              f'type=bind,src={ROOT / "apps/api/src"},dst=/api/src,readonly',
              image, 'bun', 'run', 'test'], env=self.env)
        runtime = self.docker_build('web')
        probe = ('/docker-entrypoint.d/15-assay-trusted-proxies.sh; result=$?; '
                 'test ! -e /tmp/proxy-injection || exit 99; '
                 'test "$result" = 0 || exit 42; '
                 'cat /etc/nginx/assay-trusted-proxies.conf; nginx -t')
        for addresses, valid in [('', True), ('172.19.0.6,172.19.0.12', True),
                                 ('172.19.0.0/16', False), ('256.1.2.3', False),
                                 ('172.19.0.6;touch /tmp/proxy-injection', False)]:
            checked = subprocess.run(['docker', 'run', '--rm', '--network', 'none',
                '-e', 'ASSAY_TRUSTED_PROXY_IPS=' + addresses, '--entrypoint', 'sh', runtime,
                '-c', probe], env=self.env, capture_output=True, text=True)
            if valid:
                expected = '\n'.join('set_real_ip_from ' + value + ';' for value in addresses.split(',') if value)
                if checked.returncode or checked.stdout.strip() != expected:
                    raise RuntimeError('Web trusted proxy runtime configuration check failed')
            elif checked.returncode != 42:
                raise RuntimeError('Web proxy configuration did not reject unsafe input before nginx startup')
        print('Web proxy runtime checks passed (5 cases)', flush=True)
        self.mark('test-web')

    def test_api(self):
        image = self.docker_build('api', True)
        with self.sandbox('api') as (compose, env, network):
            compose('--profile', 'smoke', 'up', '-d', '--wait', '--wait-timeout', '180',
                    'postgres', 'redis', 'rustfs')
            url = 'postgresql://ci:ci_test_password@postgres:5432/assay_ci?schema=public'
            databases = {
                'COP_TEST_DATABASE_URL': 'assay_cop_test',
                'OIDC_TEST_DATABASE_URL': 'assay_oidc_test',
                'UNIFIED_LOGIN_TEST_DATABASE_URL': 'assay_unified_login_test',
            }
            for database in databases.values():
                compose('exec', '-T', 'postgres', 'createdb', '-U', 'ci', database)
            args = ['docker', 'run', '--rm', '--network', network]
            values = {'DATABASE_URL': url, 'REDIS_URL': 'redis://redis:6379',
                      'SESSION_EPOCH_TEST_DATABASE_URL': url, 'SAMBA_AUDIT_TEST_DATABASE_URL': url,
                      'TICKET_LIFECYCLE_TEST_DATABASE_URL': url,
                      'INLINE_IMAGE_TEST_S3_ENDPOINT': 'http://rustfs:9000',
                      'AUTH_BASE_URL': 'http://localhost:3000', 'AUTH_TRUST_ORIGINS': 'http://localhost:5173',
                      'NODE_ENV': 'test', 'MAIL_PROVIDER': 'none'}
            values.update({name: url.replace('assay_ci', database) for name, database in databases.items()})
            for key, value in values.items():
                args += ['-e', key + '=' + value]
            for directory in ['test', 'scripts']:
                args += ['--mount', f'type=bind,src={ROOT / "apps/api" / directory},dst=/app/{directory},readonly']
            call([*args, image, 'sh', '-ec',
                  './node_modules/.bin/prisma validate; ./node_modules/.bin/prisma migrate deploy; '
                  'for url in "$COP_TEST_DATABASE_URL" "$OIDC_TEST_DATABASE_URL" "$UNIFIED_LOGIN_TEST_DATABASE_URL"; do '
                  'DATABASE_URL="$url" ./node_modules/.bin/prisma migrate deploy; done; '
                  'node scripts/run-tests.cjs'], env=env)
        self.mark('test-api')

    def rust(self, directory, arguments):
        env = self.env.copy()
        target = self.state.parent / 'cache' / ('target-agent' if directory == 'agents/samba' else 'target-cli')
        target.mkdir(parents=True, exist_ok=True)
        env['CARGO_TARGET_DIR'] = str(target)
        call([self.cargo, *arguments, '--manifest-path', str(ROOT / directory / 'Cargo.toml')], env=env)

    def test_cli(self):
        self.rust('cli', ['test', '--locked'])
        self.mark('test-cli')

    def test_agent(self):
        self.rust('agents/samba', ['fmt', '--check'])
        if IS_LINUX:
            # cargo fmt's --check is a rustfmt option; clippy's warnings flag follows --.
            env = self.env.copy()
            env['CARGO_TARGET_DIR'] = str(self.state.parent / 'cache/target-agent')
            call([self.cargo, 'clippy', '--locked', '--manifest-path', str(ROOT / 'agents/samba/Cargo.toml'), '--all-targets', '--', '-D', 'warnings'], env=env)
            self.rust('agents/samba', ['test', '--locked'])
            self.rust('agents/samba', ['test', '--locked', '-p', 'smb-transport', '--features', 'async'])
        else:
            # Samba Agent targets Linux Unix APIs; run clippy and tests in a Linux container on Windows/macOS.
            self.local_docker()
            target = self.state.parent / 'cache/target-agent-linux'
            cargo_home = self.state.parent / 'cache/cargo-agent-linux'
            registry = Path(self.env.get('CARGO_HOME', Path.home() / '.cargo')) / 'registry'
            for path in [target, cargo_home, registry]:
                path.mkdir(parents=True, exist_ok=True)
            ca_args = docker_ca_mount_args(self.env)
            call(['docker', 'run', '--rm', '--platform', 'linux/amd64', *docker_user_args(),
                  '--mount', f'type=bind,src={ROOT / "agents/samba"},dst=/source,readonly',
                  '--mount', f'type=bind,src={target},dst=/target',
                  '--mount', f'type=bind,src={cargo_home},dst=/cargo',
                  '--mount', f'type=bind,src={registry},dst=/cargo/registry',
                  *ca_args,
                  '-e', 'CARGO_HOME=/cargo', '-e', 'CARGO_TARGET_DIR=/target',
                  '-w', '/source', self.env.get('LOCAL_CI_RUST_TEST_IMAGE', 'rust:1.99'),
                  'sh', '-ec',
                  '(cargo clippy --version >/dev/null 2>&1 || rustup component add clippy) && '
                  'cargo clippy --locked --all-targets -- -D warnings && '
                  'cargo test --locked && '
                  'cargo test --locked -p smb-transport --features async'], env=self.env)
        self.mark('test-agent')

    def build_images(self):
        images, ids = {}, {}
        for service in SERVICES:
            images[service] = self.docker_build(service)
            ids[service] = inspect_image_id(images[service], self.env)
        container = call(['docker', 'create', images['samba-agent']], capture=True, env=self.env)
        try:
            call(['docker', 'cp', container + ':/assay-samba-agent', str(self.dist / ASSETS[2])], env=self.env)
        finally:
            call(['docker', 'rm', container], env=self.env)
        if sha256(self.dist / ASSETS[2]) != self.agent_build_sha256:
            raise RuntimeError('Agent image does not contain the binary built from this source')
        self.mark('build-images', images=images, imageIds=ids, agentSha256=sha256(self.dist / ASSETS[2]))

    def build_cli(self):
        self.local_docker()
        self.version_check()
        shutil.copy2(self.rust_release('cli', 'assay'), self.dist / ASSETS[0])
        env = self.env.copy()
        target = self.state.parent / 'cache/target-cli'
        env['CARGO_TARGET_DIR'] = str(target)
        if IS_WINDOWS:
            call([self.cargo, 'build', '--locked', '--release', '--target', 'x86_64-pc-windows-msvc',
                  '--manifest-path', str(ROOT / 'cli/Cargo.toml')], env=env)
        else:
            # Native cargo-xwin avoids expanding a multi-gigabyte compiler image on
            # Docker's copy-based storage drivers. Its SDK/cache stays in CI output.
            env['XWIN_CACHE_DIR'] = str(self.state.parent / 'cache/xwin')
            call([self.cargo, 'xwin', 'build', '--locked', '--release', '--target', 'x86_64-pc-windows-msvc',
                  '--manifest-path', str(ROOT / 'cli/Cargo.toml')], env=env)
        shutil.copy2(target / 'x86_64-pc-windows-msvc/release/assay.exe', self.dist / ASSETS[1])
        # Verify both file formats and execute the platform-appropriate binary.
        if (self.dist / ASSETS[0]).read_bytes()[:4] != b'\x7fELF' or (self.dist / ASSETS[1]).read_bytes()[:2] != b'MZ':
            raise RuntimeError('Invalid Linux or Windows binary format')
        (self.dist / ASSETS[0]).chmod(0o755)
        if IS_WINDOWS:
            win_out = call([self.dist / ASSETS[1], '--version'], capture=True, env=self.env)
            linux_out = call(['docker', 'run', '--rm', '--platform', 'linux/amd64',
                              '--mount', f'type=bind,src={self.dist / ASSETS[0]},dst=/usr/local/bin/assay,readonly',
                              self.env.get('LOCAL_CI_RUST_IMAGE', 'rust:1.99-alpine'),
                              '/usr/local/bin/assay', '--version'], capture=True, env=self.env)
            if self.version not in win_out or self.version not in linux_out:
                raise RuntimeError('CLI version does not match the release')
        elif IS_LINUX:
            output = call([self.dist / ASSETS[0], '--version'], capture=True, env=self.env)
            if self.version not in output:
                raise RuntimeError('CLI version does not match the release')
        else:
            linux_out = call(['docker', 'run', '--rm', '--platform', 'linux/amd64',
                              '--mount', f'type=bind,src={self.dist / ASSETS[0]},dst=/usr/local/bin/assay,readonly',
                              self.env.get('LOCAL_CI_RUST_IMAGE', 'rust:1.99-alpine'),
                              '/usr/local/bin/assay', '--version'], capture=True, env=self.env)
            if self.version not in linux_out:
                raise RuntimeError('CLI version does not match the release')
        self.mark('build-cli', assets={name: sha256(self.dist / name) for name in ASSETS[:2]})

    def smoke(self):
        images = self.receipt('build-images')['images']
        with self.sandbox('smoke', images) as (compose, env, _network):
            try:
                compose('--profile', 'smoke', 'up', '-d', '--wait', '--wait-timeout', '240')
                base = env['LOCAL_CI_TEST_URL']
                client = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
                def request(path, body=None):
                    headers = {'Origin': base}
                    if body is not None:
                        headers['Content-Type'] = 'application/json'
                    req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
                    try:
                        with client.open(req, timeout=10) as response:
                            return response.status, response.read()
                    except urllib.error.HTTPError as error:
                        return error.code, error.read()
                for _ in range(120):
                    if request('/api/health/live')[0] == 200:
                        break
                    time.sleep(2)
                else:
                    raise RuntimeError('API health check did not become ready')
                for path in ['/', '/tickets', '/brand/greenstor-lockup.png', '/brand/greenstor-lockup-dark.png', '/brand/favicon.png']:
                    if request(path)[0] != 200:
                        raise RuntimeError('Smoke response failed: ' + path)
                if request('/api/me')[0] != 401:
                    raise RuntimeError('Anonymous API access was not rejected')
                if request('/api/auth/sign-in/email', {'email': 'admin@example.com', 'password': 'ciadmin12345'})[0] != 200:
                    raise RuntimeError('Disposable admin login failed')
                code, body = request('/api/me')
                if code != 200 or 'admin' not in json.loads(body)['roles']:
                    raise RuntimeError('Disposable admin roles are missing')
                if request('/api/tickets?pageSize=1')[0] != 200:
                    raise RuntimeError('Ticket list smoke failed')
                mfa_env = env.copy()
                mfa_env.update(ASSAY_TEST_URL=base, ASSAY_TEST_PASSWORD='ciadmin12345')
                # This subprocess only addresses the disposable loopback stack.
                mfa_env['NO_PROXY'] = mfa_env.get('NO_PROXY', '') + ',127.0.0.1,localhost'
                mfa_env['no_proxy'] = mfa_env['NO_PROXY']
                call([sys.executable, 'scripts/smoke-two-factor.py'], env=mfa_env)
                statuses = [request('/api/auth/sign-in/email', {'email': 'admin@example.com', 'password': 'wrong'})[0] for _ in range(8)]
                if 429 not in statuses:
                    raise RuntimeError('Login throttling did not activate')
            except BaseException:
                compose('logs', '--tail', '80')
                raise
        self.mark('smoke', imageIds=self.receipt('build-images')['imageIds'])

    def test_upgrade(self):
        from upgrade import rehearse
        rehearse(self)

    def verify(self):
        clean_source()
        for step in STEPS:
            self.receipt(step)
        assets = self.check_artifacts()
        images = self.receipt('build-images')['imageIds']
        if self.receipt('smoke').get('imageIds') != images:
            raise RuntimeError('Images changed after smoke testing; rerun smoke')
        self.mark('verified', steps=list(STEPS), imageIds=images, assets=assets)
        print('All local tests, builds and isolated smoke checks passed for ' + self.version, flush=True)

    def check_artifacts(self):
        cli = self.receipt('build-cli')
        images = self.receipt('build-images')
        expected = {**cli['assets'], ASSETS[2]: images['agentSha256']}
        if set(expected) != set(ASSETS) or any(sha256(self.dist / name) != digest for name, digest in expected.items()):
            raise RuntimeError('Release assets changed after their build')
        for service, reference in images['images'].items():
            actual = inspect_image_id(reference, self.env)
            if actual != images['imageIds'][service]:
                raise RuntimeError('A verified image tag was changed: ' + service)
        return expected

    def verified_artifacts(self):
        verified = self.receipt('verified')
        assets = self.check_artifacts()
        if (verified.get('assets') != assets or
                verified.get('imageIds') != self.receipt('build-images')['imageIds']):
            raise RuntimeError('Artifacts changed after verification; rerun the complete checks')
        return assets

    def push_images(self):
        clean_source()
        self.local_docker()
        self.verified_artifacts()
        with self.dockerhub_login() as env:
            self.publish_images(env)

    def publish_images(self, env):
        built = self.receipt('build-images')
        published = {}
        previous_path = self.state / 'push-images.json'
        previous = self.receipt('push-images').get('images', {}) if previous_path.exists() else {}
        for service, local in built['images'].items():
            reference = f'{self.namespace}/assay-{service}:{self.version}'
            probe = subprocess.run(['docker', 'buildx', 'imagetools', 'inspect', reference, '--format', '{{json .Manifest}}'], env=env, text=True, capture_output=True)
            if probe.returncode == 0:
                remote = json.loads(probe.stdout)['digest']
                if (previous.get(service, {}).get('digest') != remote or
                        previous.get(service, {}).get('imageId') != built['imageIds'][service]):
                    raise RuntimeError('Version tag already exists; refusing overwrite: ' + reference)
                published[service] = previous[service]
                continue
            missing = re.search(r'manifest unknown|not found|no such manifest', probe.stderr, re.I)
            if not missing or re.search(r'unauthorized|denied|forbidden|429|timeout', probe.stderr, re.I):
                raise RuntimeError('Cannot verify remote tag availability; check Docker Hub login and network: ' + reference)
            call(['docker', 'tag', local, reference], env=env)
            call(['docker', 'push', reference], env=env)
            manifest = json.loads(call(['docker', 'buildx', 'imagetools', 'inspect', reference, '--format', '{{json .Manifest}}'], capture=True, env=env))
            digest = manifest['digest']
            raw = json.loads(call(['docker', 'buildx', 'imagetools', 'inspect', reference + '@' + digest, '--raw'], capture=True, env=env))
            if raw.get('config', {}).get('digest') != built['imageIds'][service]:
                raise RuntimeError('Registry image config differs from the verified local image')
            if not re.fullmatch(r'sha256:[0-9a-f]{64}', digest):
                raise RuntimeError('Registry digest is missing')
            published[service] = {'reference': reference, 'digest': digest, 'imageId': built['imageIds'][service]}
            self.mark('push-images', images=published)
        self.mark('push-images', images=published)

    def release(self):
        current = clean_source()
        checksums = self.verified_artifacts()
        images = self.receipt('push-images')['images']
        if set(images) != set(SERVICES):
            raise RuntimeError('Push all three images before publishing the release')
        manifest = {**current, 'version': self.version, 'images': images, 'assets': checksums,
                    'productionDeployed': False, 'verification': self.receipt('verified')}
        write_json(self.dist / 'release-manifest.json', manifest)
        sums = {**checksums, 'release-manifest.json': sha256(self.dist / 'release-manifest.json')}
        (self.dist / 'SHA256SUMS').write_text(''.join(f'{digest}  {name}\n' for name, digest in sorted(sums.items())))
        tag = 'v' + self.version
        refs = call(['git', 'ls-remote', '--tags', 'origin', 'refs/tags/' + tag, 'refs/tags/' + tag + '^{}'], capture=True)
        remote = dict(line.split()[::-1] for line in refs.splitlines()) if refs else {}
        tag_commit = remote.get('refs/tags/' + tag + '^{}') or remote.get('refs/tags/' + tag)
        if tag_commit and tag_commit != current['commit']:
            raise RuntimeError('Release tag belongs to a different commit; refusing overwrite')
        probe = subprocess.run(['gh', 'release', 'view', tag, '--repo', self.repository, '--json', 'isDraft,assets,url'], env=self.github_env(), text=True, capture_output=True)
        existing = json.loads(probe.stdout) if probe.returncode == 0 else None
        if probe.returncode and not re.search(r'not found|HTTP 404', probe.stderr, re.I):
            raise RuntimeError('Cannot check the existing GitHub release')
        if existing and not existing['isDraft']:
            receipt = self.receipt('release')
            if receipt['url'] != existing['url']:
                raise RuntimeError('Published release already exists; refusing overwrite')
            print(existing['url'], flush=True)
            return
        notes = self.state / 'release-notes.md'
        notes.write_text('# Assay ' + tag + '\n\nBuilt and verified locally from `' + current['commit'] + '`.\n\n'
                         '## Docker Hub\n\n' + '\n'.join('- `' + item['reference'] + '@' + item['digest'] + '`' for item in images.values()) +
                         '\n\n## Binaries\n\n- Linux x86_64 static musl CLI\n- Windows x86_64 MSVC CLI\n- Linux x86_64 Samba Agent (host Samba tools required for standalone use)\n\n'
                         'Verify downloads against `SHA256SUMS`. `release-manifest.json` records the source and image digests.\n\n'
                         '**Production was not deployed. No latest image tags were updated.**\n')
        if not tag_commit:
            # Use the same explicitly scoped token for tag creation and release
            # uploads; checkout does not need persisted git write credentials.
            annotated = self.gh('api', '--method', 'POST', f'repos/{self.repository}/git/tags',
                                '-f', 'tag=' + tag, '-f', 'message=Release ' + tag,
                                '-f', 'object=' + current['commit'], '-f', 'type=commit', '--jq', '.sha', capture=True)
            self.gh('api', '--method', 'POST', f'repos/{self.repository}/git/refs',
                    '-f', 'ref=refs/tags/' + tag, '-f', 'sha=' + annotated)
        if not existing:
            self.gh('release', 'create', tag, '--repo', self.repository, '--verify-tag', '--draft',
                    '--title', 'Assay ' + tag, '--notes-file', notes)
        names = {*ASSETS, 'SHA256SUMS', 'release-manifest.json'}
        already = {asset['name'] for asset in (existing or {}).get('assets', [])}
        if already - names:
            raise RuntimeError('The existing draft has unexpected assets')
        missing = sorted(names - already)
        if missing:
            self.gh('release', 'upload', tag, '--repo', self.repository, *[self.dist / name for name in missing])
        downloads = self.state / 'release-download-check'
        downloads.mkdir(exist_ok=True)
        self.gh('release', 'download', tag, '--repo', self.repository, '--dir', downloads, '--clobber')
        for name in names:
            if sha256(downloads / name) != sha256(self.dist / name):
                raise RuntimeError('Uploaded asset checksum differs: ' + name)
        self.gh('release', 'edit', tag, '--repo', self.repository, '--draft=false', '--latest')
        assets = json.loads(self.gh('release', 'view', tag, '--repo', self.repository, '--json', 'assets,url', capture=True))
        if {asset['name'] for asset in assets['assets']} != {*ASSETS, 'SHA256SUMS', 'release-manifest.json'}:
            raise RuntimeError('Published release assets do not match the verified set')
        self.mark('release', url=assets['url'], images=images)
        print(assets['url'], flush=True)

    def deploy(self):
        # No other pipeline action calls this method.
        from deployment import execute, target
        host, _user, directory = target()
        clean_source()
        self.receipt('release')
        self.verified_artifacts()
        images = self.receipt('push-images')['images']
        upgrade = self.receipt('upgrade')
        if (not upgrade.get('preserved') or not upgrade.get('rollbackCompatible') or
                upgrade.get('targetImageIds') != self.receipt('build-images')['imageIds']):
            raise RuntimeError('Rehearse this production copy against the verified target images before deployment')
        source_images = upgrade['sourceImages']
        for image_id in source_images.values():
            if not re.fullmatch(r'sha256:[0-9a-f]{64}', image_id):
                raise RuntimeError('Upgrade proof does not identify the original production images')
        proxy_names = upgrade.get('trustedProxyContainers', [])
        if any(not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', name) for name in proxy_names):
            raise RuntimeError('Invalid trusted proxy declaration')
        mode = 'offline' if os.getenv('DEPLOY_OFFLINE') == 'true' else 'online'
        operation = directory + '/backups/local-ci-' + self.version + '-' + time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()) + '-' + secrets.token_hex(3)
        if mode == 'offline':
            references = [images[service]['reference'] for service in ['api', 'web']]
            for service, reference in zip(['api', 'web'], references):
                actual = inspect_image_id(reference, self.env)
                if actual != images[service]['imageId']:
                    raise RuntimeError('Offline bundle source tag differs from the published image')
            bundle = self.state / 'deployment-images.tar.gz'
            saved = subprocess.Popen(['docker', 'save', *references], stdout=subprocess.PIPE, env=self.env)
            with gzip.open(bundle, 'wb', compresslevel=1) as output:
                shutil.copyfileobj(saved.stdout, output)
            if saved.wait():
                bundle.unlink(missing_ok=True)
                raise RuntimeError('Could not export the verified deployment images')
            sums = self.state / 'deployment-images.sha256'
            sums.write_text(sha256(bundle) + '  images.tar.gz\n')
        arguments = [directory, operation, self.version, self.namespace, images['api']['digest'], images['web']['digest'],
                     mode, images['api']['imageId'], images['web']['imageId'], source_images['api'], source_images['web'], ','.join(proxy_names)]
        proof = execute({'assay_operation': operation, 'assay_arguments': arguments, 'assay_mode': mode,
                         'assay_bundle': str(bundle) if mode == 'offline' else '',
                         'assay_sums': str(sums) if mode == 'offline' else ''})
        if proof != {'version': self.version, 'imageIds': {name: images[name]['imageId'] for name in ('api', 'web')}, 'dataPreserved': True}:
            raise RuntimeError('Remote deployment completion proof does not match the release')
        self.mark('deployed', host=host, directory=directory, backup=operation)

    def status(self):
        print(json.dumps({'version': self.version, 'source': source(), 'output': str(self.state),
                          'receipts': [p.stem for p in self.state.glob('*.json')]}, indent=2))


def free_port():
    with socket.socket() as connection:
        connection.bind(('127.0.0.1', 0))
        return connection.getsockname()[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['print-version', 'doctor', 'auth-check', 'test-upgrade', *STEPS, 'verify', 'push-images', 'release', 'deploy', 'status'])
    args = parser.parse_args()
    if args.action == 'print-version':
        print(json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['version'])
        return
    pipeline = Pipeline()
    try:
        lock = acquire_lock(pipeline.state.parent / 'pipeline.lock')
    except BlockingIOError:
        raise RuntimeError('Another local CI task is using this output directory')
    with lock:
        getattr(pipeline, args.action.replace('-', '_'))()


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as error:
        # Never print the subprocess environment or captured credential/config data.
        print(f'Local CI command failed (exit {error.returncode}). See the preceding task output.', file=sys.stderr)
        raise SystemExit(error.returncode)
    except (RuntimeError, ValueError) as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
