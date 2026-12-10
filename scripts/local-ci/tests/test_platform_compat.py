import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import platform_compat as compat
import run as ci


class PlatformCompatTests(unittest.TestCase):
    def test_nonblocking_file_lock_blocks_concurrent_acquisition_and_releases_cleanly(self):
        with tempfile.TemporaryDirectory() as directory:
            lock_path = Path(directory) / 'pipeline.lock'
            with compat.acquire_lock(lock_path):
                with self.assertRaises(BlockingIOError):
                    compat.acquire_lock(lock_path)
            with compat.acquire_lock(lock_path):
                pass

    def test_root_and_path_separator_detection_handle_posix_and_windows_paths(self):
        self.assertTrue(compat.is_filesystem_root(Path('/').resolve()))
        with tempfile.TemporaryDirectory() as directory:
            self.assertFalse(compat.is_filesystem_root(Path(directory)))
        self.assertTrue(compat.has_path_separator('/usr/bin/cargo'))
        self.assertTrue(compat.has_path_separator(r'C:\Users\dev\.cargo\bin\cargo.exe'))
        self.assertFalse(compat.has_path_separator('cargo'))

    def test_docker_ca_mount_args_honors_explicit_ca_and_handles_missing_file(self):
        with tempfile.TemporaryDirectory() as directory:
            ca = Path(directory) / 'proxy-ca.pem'
            ca.write_text('fixture-ca', encoding='utf-8')
            args = compat.docker_ca_mount_args({'LOCAL_CI_PROXY_CA': str(ca)})
            self.assertIn(f'type=bind,src={ca},dst=/run/ci-ca.pem,readonly', args)
            self.assertIn('SSL_CERT_FILE=/run/ci-ca.pem', args)
            with self.assertRaisesRegex(RuntimeError, 'valid CA bundle'):
                compat.docker_ca_mount_args({'SSL_CERT_FILE': str(Path(directory) / 'missing.pem')})

    def test_link_or_copy_dir_falls_back_to_copy_when_symlink_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src = root / 'src'
            src.mkdir()
            (src / 'plugin').write_text('ok', encoding='utf-8')
            dst = root / 'dst'
            with patch.object(Path, 'symlink_to', side_effect=OSError('no symlink privilege')):
                compat.link_or_copy_dir(src, dst)
            self.assertEqual((dst / 'plugin').read_text(encoding='utf-8'), 'ok')

    def test_print_version_matches_package_json_without_creating_state_directory(self):
        expected = json.loads((ci.ROOT / 'package.json').read_text(encoding='utf-8'))['version']
        with tempfile.TemporaryDirectory() as directory:
            missing_state = Path(directory) / 'unused-state'
            env = {**os.environ, 'LOCAL_CI_STATE_DIR': str(missing_state)}
            out = subprocess.check_output(
                [sys.executable, str(ci.ROOT / 'scripts/local-ci/run.py'), 'print-version'],
                cwd=ci.ROOT,
                env=env,
                text=True,
                encoding='utf-8',
            ).strip()
            self.assertEqual(out, expected)
            self.assertFalse(missing_state.exists())

    def test_doctor_does_not_require_linux_xwin_toolchain_on_windows(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {'LOCAL_CI_STATE_DIR': directory}):
                pipeline = ci.Pipeline()
            seen = []
            def fake_which(tool, path=None):
                seen.append(tool)
                return f'/mock/{tool}'
            with patch.object(ci, 'IS_WINDOWS', True), \
                    patch.object(pipeline, 'version_check'), \
                    patch.object(pipeline, 'local_docker'), \
                    patch.object(ci.shutil, 'which', side_effect=fake_which), \
                    patch.object(ci, 'call', return_value='ok'):
                pipeline.doctor()
            self.assertNotIn('cargo-xwin', seen)
            self.assertNotIn('clang-cl', seen)
            self.assertNotIn('python3', seen)
            self.assertIn('docker', seen)


if __name__ == '__main__':
    unittest.main()
