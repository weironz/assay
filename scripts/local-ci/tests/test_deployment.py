import importlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import deployment
from platform_compat import IS_LINUX
from run import Pipeline


class DeploymentSafety(unittest.TestCase):
    def setUp(self):
        self.private = tempfile.TemporaryDirectory()
        self.addCleanup(self.private.cleanup)
        self.root = Path(self.private.name)
        self.known = self.root / 'known hosts'
        self.known.touch()
        self.env = {'DEPLOY_HOST': 'example.invalid', 'DEPLOY_USER': 'deploy',
                    'DEPLOY_DIR': '/srv/assay', 'DEPLOY_KNOWN_HOSTS': str(self.known),
                    'DEPLOY_BECOME': 'false', 'DEPLOY_OFFLINE': 'false', 'DEPLOY_PORT': '22',
                    'DEPLOY_SSH_KEY': '', 'DEPLOY_SSH_CONFIG': '', 'DEPLOY_PASSWORD': '',
                    'DEPLOY_BECOME_PASSWORD': ''}

    def _default_values(self, operation='/srv/assay/backups/test', mode='online'):
        return {
            'assay_operation': operation,
            'assay_arguments': ['/srv/assay', operation] + ['fixture'] * 10,
            'assay_mode': mode,
            'assay_bundle': '',
            'assay_sums': '',
        }

    def test_missing_or_unsafe_target_fails_before_any_connection(self):
        for change in ({'DEPLOY_HOST': ''}, {'DEPLOY_DIR': '/'}, {'DEPLOY_DIR': '/srv/../cormex'},
                       {'DEPLOY_KNOWN_HOSTS': ''}, {'DEPLOY_PORT': '65536'}, {'DEPLOY_OFFLINE': 'yes'},
                       {'DEPLOY_HOST': '-oProxyCommand=bad'}):
            with self.subTest(change=change), patch.dict(os.environ, {**self.env, **change}), \
                    patch.object(deployment.subprocess, 'run') as run:
                with self.assertRaises(RuntimeError):
                    deployment.execute(self._default_values())
                run.assert_not_called()

    def test_only_crater_receives_deploy_passwords_and_cannot_disable_host_verification(self):
        with patch.dict(os.environ, {**self.env, 'LOCAL_CI_STATE_DIR': str(self.root / 'state'),
                'DEPLOY_PASSWORD': 'ssh-test-secret',
                'DEPLOY_BECOME_PASSWORD': 'sudo-test-secret', 'GH_TOKEN': 'github-test-secret',
                'DOCKERHUB_TOKEN': 'docker-test-secret', 'CRATER_HOST_KEY_CHECKING': '0',
                'CRATER_KNOWN_HOSTS': str(self.root / 'evil_known_hosts'),
                'ANSIBLE_HOST_KEY_CHECKING': 'False'}):
            env = deployment.environment()
            self.assertEqual(env['CRATER_SSH_PASSWORD'], 'ssh-test-secret')
            self.assertEqual(env['CRATER_BECOME_PASSWORD'], 'sudo-test-secret')
            self.assertEqual(env['CRATER_KNOWN_HOSTS'], str(self.known.resolve()))
            self.assertNotIn('DEPLOY_PASSWORD', env)
            self.assertNotIn('DEPLOY_BECOME_PASSWORD', env)
            self.assertNotIn('GH_TOKEN', env)
            self.assertNotIn('DOCKERHUB_TOKEN', env)
            self.assertNotIn('CRATER_HOST_KEY_CHECKING', env)
            self.assertNotIn('ANSIBLE_HOST_KEY_CHECKING', env)
            conn = deployment.connection_args('default')
            self.assertIn('--strict-host-key', conn)
            self.assertIn('--known-hosts', conn)
            self.assertNotIn('ssh-test-secret', ' '.join(conn))
            self.assertNotIn('sudo-test-secret', ' '.join(conn))
            self.assertNotIn('--become', conn)
            self.assertNotIn('--become', deployment.connection_args('samba'))
            with patch.dict(os.environ, {'DEPLOY_BECOME': ''}):
                self.assertNotIn('--become', deployment.connection_args('default'))
                self.assertIn('--become', deployment.connection_args('samba'))
            self.assertNotIn('DEPLOY_PASSWORD', Pipeline().env)
            self.assertNotIn('DEPLOY_BECOME_PASSWORD', Pipeline().env)

    def test_success_without_a_new_completion_file_is_not_success(self):
        with patch.dict(os.environ, {**self.env, 'DEPLOY_PASSWORD': 'ssh-test-secret'}), \
                patch.object(deployment, 'command', return_value=['crater', 'apply', '-f', 'bp.yaml']), \
                patch.object(deployment.subprocess, 'run') as run:
            with self.assertRaisesRegex(RuntimeError, 'complete verified result'):
                deployment.execute(self._default_values())
            arguments = run.call_args.args[0]
            joined = ' '.join(arguments)
            self.assertNotIn('ssh-test-secret', joined)
            self.assertNotIn('DEPLOY_PASSWORD', joined)
            self.assertIn('--strict-host-key', arguments)
            args_param = next(a.removeprefix('args_file=') for a in arguments if a.startswith('args_file='))
            self.assertFalse(Path(args_param).exists())

    def test_staged_tools_normalize_crlf_to_lf(self):
        fixture = self.root / 'crlf-repo'
        (fixture / 'scripts/local-ci').mkdir(parents=True)
        for rel in deployment.PROFILE_TOOLS['default']:
            (fixture / rel).write_bytes(b'#!/bin/sh\r\necho ok\r\n')
        observed = {}

        def fake_run(cmd, **_kwargs):
            repo_dir = Path(next(a.removeprefix('repo=') for a in cmd if a.startswith('repo=')))
            res_path = Path(next(a.removeprefix('result=') for a in cmd if a.startswith('result=')))
            observed['deploy_sh'] = (repo_dir / 'scripts/local-ci/deploy.sh').read_bytes()
            observed['backup_sh'] = (repo_dir / 'scripts/backup.sh').read_bytes()
            res_path.write_text(json.dumps({'ok': True}), encoding='utf-8')
            return subprocess.CompletedProcess(cmd, 0)

        with patch.dict(os.environ, self.env), patch.object(deployment, 'ROOT', fixture), \
                patch.object(deployment, 'command', return_value=['crater', 'apply', '-f', 'bp.yaml']), \
                patch.object(deployment.subprocess, 'run', side_effect=fake_run):
            self.assertEqual(deployment.execute(self._default_values()), {'ok': True})
        self.assertEqual(observed['deploy_sh'], b'#!/bin/sh\necho ok\n')
        self.assertEqual(observed['backup_sh'], b'#!/bin/sh\necho ok\n')

    def test_samba_backup_fetches_all_rehearsal_files_with_strict_flags(self):
        rehearsal = self.root / 'rehearsal'
        rehearsal.mkdir()
        calls = []

        def fake_run(cmd, **_kwargs):
            calls.append(cmd)
            if len(calls) == 1:
                res_path = Path(next(a.removeprefix('result=') for a in cmd if a.startswith('result=')))
                res_path.write_text(json.dumps({
                    'action': 'backup', 'completed': True,
                    'backup': '/data/assay/rollback/backup-1',
                }), encoding='utf-8')
            return subprocess.CompletedProcess(cmd, 0)

        values = {
            'assay_operation': '/data/assay/rollback/op-1',
            'assay_parameters': {'action': 'backup'},
            'assay_bundle': '',
            'assay_rehearsal_directory': str(rehearsal),
        }
        with patch.dict(os.environ, {**self.env, 'DEPLOY_BECOME': ''}), \
                patch.object(deployment, 'find_crater', return_value='crater'), \
                patch.object(deployment.subprocess, 'run', side_effect=fake_run):
            proof = deployment.execute(values, profile='samba')
        self.assertTrue(proof['completed'])
        self.assertEqual(len(calls), 1 + len(deployment.REHEARSAL_FILES))
        fetch_calls = calls[1:]
        for item, call_args in zip(deployment.REHEARSAL_FILES, fetch_calls):
            self.assertEqual(call_args[:2], ['crater', 'fetch'])
            self.assertIn('--strict-host-key', call_args)
            self.assertIn('--become', call_args)
            self.assertIn('/data/assay/rollback/backup-1/rehearsal/' + item, call_args)
            self.assertIn('--chmod', call_args)

    def test_docker_credentials_are_temporary_and_failure_cleans_them(self):
        original = self.root / 'docker'
        original.mkdir()
        content = json.dumps({'auths': {'original': {'auth': 'preserved'}}, 'proxies': {'default': {'httpProxy': 'http://proxy'}}})
        (original / 'config.json').write_text(content)
        with patch.dict(os.environ, {'LOCAL_CI_STATE_DIR': str(self.root / 'state'),
                'DOCKER_HOST': 'unix:///var/run/docker.sock', 'DOCKER_CONTEXT': '',
                'DOCKER_CONFIG': str(original), 'DOCKERHUB_USERNAME': 'test-account', 'DOCKERHUB_TOKEN': 'test-token'}), \
                patch('run.subprocess.run', return_value=subprocess.CompletedProcess([], 0)):
            with self.assertRaisesRegex(RuntimeError, 'fixture'):
                with Pipeline().dockerhub_login() as env:
                    location = Path(env['DOCKER_CONFIG'])
                    self.assertNotEqual(location, original)
                    config = json.loads((location / 'config.json').read_text())
                    self.assertNotIn('auths', config)
                    self.assertIn('proxies', config)
                    raise RuntimeError('fixture')
            self.assertFalse(location.exists())
            self.assertEqual((original / 'config.json').read_text(), content)

    def test_real_crater_blueprints_pass_strict_lint_and_dry_run(self):
        try:
            crater = deployment.find_crater()
        except RuntimeError:
            self.skipTest('Run task tools:crater for Crater blueprint validation')
        for profile in ('default', 'samba'):
            bp = deployment.blueprint(profile)
            lint = subprocess.run([crater, 'lint', '--strict', str(bp)],
                                  cwd=deployment.ROOT, env=deployment.environment(syntax=True),
                                  capture_output=True, text=True)
            self.assertEqual(lint.returncode, 0, lint.stdout + lint.stderr)
        for profile, extra in (
            ('default', ['--set', 'args_file=a.json', '--set', 'sums=s.sha256']),
            ('samba', ['--set', 'params_file=p.json']),
        ):
            bp = deployment.blueprint(profile)
            for mode in ('online', 'offline'):
                dry = subprocess.run(
                    [crater, 'apply', '-f', str(bp), '--dry-run',
                     '--set', 'operation=/tmp/assay-op',
                     '--set', 'repo=' + deployment.ROOT.resolve().as_posix(),
                     '--set', 'mode=' + mode,
                     '--set', 'bundle=' + ('b.tar.gz' if mode == 'offline' else ''),
                     '--set', 'result=/tmp/res.json',
                     *extra],
                    cwd=deployment.ROOT, env=deployment.environment(syntax=True),
                    capture_output=True, text=True,
                )
                self.assertEqual(dry.returncode, 0, dry.stdout + dry.stderr)
                if mode == 'offline':
                    self.assertIn('images.tar.gz', dry.stdout)
                else:
                    self.assertNotIn('images.tar.gz', dry.stdout)

    def test_real_crater_local_apply_transfers_script_and_returns_proof_or_stops_on_failure(self):
        if not IS_LINUX:
            self.skipTest('Local bash/python3 Crater apply fixture runs on Linux targets')
        try:
            crater = deployment.find_crater()
        except RuntimeError:
            self.skipTest('Run task tools:crater for the actual Crater integration test')
        fixture = self.root / 'repo'
        (fixture / 'scripts/local-ci').mkdir(parents=True)
        (fixture / 'deploy/crater').mkdir(parents=True)
        shutil.copyfile(deployment.ROOT / 'deploy/crater/deploy.blueprint.yaml',
                        fixture / 'deploy/crater/deploy.blueprint.yaml')
        for name in ('scripts/backup.sh', 'scripts/backup-s3.cjs',
                     'scripts/local-ci/db_fingerprint.py', 'scripts/local-ci/deploy_config.py'):
            (fixture / name).write_bytes(b'# stub\r\n')
        for rc in (0, 7):
            operation = self.root / ('operation-' + str(rc))
            script = fixture / 'scripts/local-ci/deploy.sh'
            # Deliberate CRLF + stdin-consuming child must not break execution or eat the script.
            script.write_bytes(
                ('cat >/dev/null\r\nprintf \'{"fixture":true}\' > "$2/deployment-result.json"\r\nexit ' + str(rc) + '\r\n').encode()
            )
            values = {
                'assay_operation': str(operation),
                'assay_arguments': [str(self.root), str(operation)] + ['fixture'] * 10,
                'assay_mode': 'online',
                'assay_bundle': '',
                'assay_sums': '',
            }
            with self.subTest(rc=rc), patch.dict(os.environ, self.env), \
                    patch.object(deployment, 'ROOT', fixture), \
                    patch.object(deployment, 'find_crater', return_value=crater), \
                    patch.object(deployment, 'connection_args', return_value=[]):
                if rc:
                    with self.assertRaises(subprocess.CalledProcessError):
                        deployment.execute(values)
                else:
                    self.assertEqual(deployment.execute(values), {'fixture': True})
                self.assertEqual((operation.stat().st_mode & 0o777), 0o700)
                self.assertTrue((operation / 'crater-deploy.log').is_file())


class ActionsSafety(unittest.TestCase):
    def test_workflow_ref_sha_and_state_must_be_explicit(self):
        check = importlib.import_module('actions_check')
        with tempfile.TemporaryDirectory() as state:
            base = {'EXPECTED_SHA': 'a' * 40, 'RELEASE_VERSION': '1.3.13',
                    'LOCAL_CI_STATE_DIR': state, 'GITHUB_REF': 'refs/heads/main'}
            for change in ({'EXPECTED_SHA': 'b' * 40}, {'LOCAL_CI_STATE_DIR': ''},
                           {'LOCAL_CI_STATE_DIR': str(check.ROOT / '.local-ci')},
                           {'GITHUB_REF': 'refs/heads/untrusted'}, {'RELEASE_VERSION': 'latest'}):
                with self.subTest(change=change), patch.dict(os.environ, {**base, **change}), \
                        patch.object(check.subprocess, 'check_output', return_value='a' * 40):
                    with self.assertRaises(RuntimeError):
                        check.check()

    def test_github_key_contents_are_private_and_removed_after_failure(self):
        adapter = importlib.import_module('actions_deploy')
        seen = []
        def fail(args, *, env, check):
            for name in ('DEPLOY_SSH_KEY', 'DEPLOY_KNOWN_HOSTS'):
                path = Path(env[name])
                self.assertTrue(path.is_file())
                if os.name != 'nt':
                    self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                seen.append(path)
            self.assertNotIn('ASSAY_DEPLOY_PRIVATE_KEY', env)
            self.assertNotIn('test-private-key', args)
            raise subprocess.CalledProcessError(1, args)
        with patch.dict(os.environ, {'ASSAY_DEPLOY_PRIVATE_KEY': 'test-private-key',
                'ASSAY_DEPLOY_HOST_KEYS': 'test-host-key', 'RELEASE_VERSION': '1.3.13'}), \
                patch.object(adapter.subprocess, 'run', side_effect=fail):
            with self.assertRaises(subprocess.CalledProcessError):
                adapter.deploy()
        self.assertTrue(seen)
        self.assertTrue(all(not path.exists() for path in seen))

    def test_dispatch_requires_the_pushed_exact_commit_and_never_runs_local_deploy(self):
        actions = importlib.import_module('actions')
        with tempfile.TemporaryDirectory() as state:
            for remote in ('b' * 40, 'a' * 40):
                with self.subTest(remote=remote), patch.dict(os.environ, {'ASSAY_ACTION': 'deploy', 'LOCAL_CI_STATE_DIR': state}), \
                        patch.object(actions, 'clean_source', return_value={'commit': 'a' * 40}), \
                        patch.object(actions.Pipeline, 'version_check'), \
                        patch.object(actions.Pipeline, 'gh', side_effect=[remote, '']) as gh:
                    if remote == 'b' * 40:
                        with self.assertRaisesRegex(RuntimeError, 'Push this commit'):
                            actions.dispatch()
                        self.assertEqual(gh.call_count, 1)
                    else:
                        actions.dispatch()
                        self.assertEqual(gh.call_args.args[:3], ('workflow', 'run', 'ci-cd.yml'))
                        self.assertIn('expected_sha=' + 'a' * 40, gh.call_args.args)


if __name__ == '__main__':
    unittest.main()
