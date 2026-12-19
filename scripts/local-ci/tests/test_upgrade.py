"""Guards that must stop an upgrade before it loses existing data or config."""
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def module(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parents[1] / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


db = module('db_fingerprint')
config = module('deploy_config')
upgrade = module('upgrade')


class Preservation(unittest.TestCase):
    def setUp(self):
        self.before = {'tables': {'tickets': {'count': 2, 'rows': ['a', 'a']},
                                  'accounts': {'count': 1, 'rows': ['password-hash-row']}},
                       'attachmentBindings': {'attachment': {'ticket': 'ticket', 'message': None}}}

    def test_allows_added_records_and_empty_association_backfill(self):
        after = copy.deepcopy(self.before)
        after['tables']['tickets'] = {'count': 3, 'rows': ['a', 'a', 'new']}
        after['attachmentBindings']['attachment']['message'] = 'message'
        self.assertTrue(db.assert_preserved(self.before, after)['preserved'])

    def test_missing_duplicate_record_is_not_hidden_by_set_comparison(self):
        after = copy.deepcopy(self.before)
        after['tables']['tickets'] = {'count': 1, 'rows': ['a']}
        with self.assertRaisesRegex(RuntimeError, 'tickets'):
            db.assert_preserved(self.before, after)

    def test_password_change_missing_table_and_attachment_reassignment_fail(self):
        for change in ('password', 'table', 'binding', 'attachment'):
            after = copy.deepcopy(self.before)
            if change == 'password':
                after['tables']['accounts']['rows'] = ['changed-password']
            elif change == 'table':
                del after['tables']['tickets']
            elif change == 'binding':
                after['attachmentBindings']['attachment']['ticket'] = 'another-ticket'
            else:
                after['attachmentBindings'].clear()
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                db.assert_preserved(self.before, after)

    def test_new_columns_are_not_mistaken_for_changed_old_data(self):
        statements = []
        def query(sql):
            statements.append(sql)
            if 'pg_tables' in sql:
                return ['tickets']
            if 'information_schema.columns' in sql:
                return ['id', 'title', 'new_nullable_column']
            return {'count': 1, 'rows': ['unchanged']}
        baseline = {'tables': {'tickets': {'columns': ['id', 'title']}}}
        result = db.capture(query, baseline)
        self.assertEqual(result['tables']['tickets']['columns'], ['id', 'title'])
        self.assertNotIn('new_nullable_column', statements[-1])
        baseline['tables']['tickets']['columns'].append('removed_column')
        with self.assertRaisesRegex(RuntimeError, 'columns missing'):
            db.capture(query, baseline)


class Configuration(unittest.TestCase):
    def setUp(self):
        self.before = {'services': {'api': {'image': 'old-api', 'environment': {'AUTH_SECRET': 'fixture-secret', 'IMAGE_TAG': 'old'}},
                                   'web': {'image': 'old-web'},
                                   'postgres': {'image': 'postgres:16', 'volumes': ['original-volume:/data']}},
                       'networks': {'default': {'name': 'original-network'}}}

    def test_only_image_and_explicit_upgrade_settings_are_exempt(self):
        after = copy.deepcopy(self.before)
        after['services']['api']['image'] = 'new-api'
        after['services']['api']['environment'].update(IMAGE_TAG='new', ATTACHMENT_DRAFT_CLEANUP_ENABLED='false')
        after['services']['web'].update(image='new-web', environment={'ASSAY_TRUSTED_PROXY_IPS': '172.19.0.6'})
        self.assertEqual(config.canonical(self.before), config.canonical(after))
        for change in ('secret', 'volume', 'network'):
            tampered = copy.deepcopy(after)
            if change == 'secret':
                tampered['services']['api']['environment']['AUTH_SECRET'] = 'changed'
            elif change == 'volume':
                tampered['services']['postgres']['volumes'] = ['new-volume:/data']
            else:
                tampered['networks']['default']['name'] = 'new-network'
            self.assertNotEqual(config.canonical(self.before), config.canonical(tampered))

    def test_env_keeps_credentials_comments_and_domain_verbatim(self):
        text = '# deployment\nAUTH_SECRET="fixture # secret"\nPUBLIC_URL=https://example.test\nIMAGE_TAG=old\n'
        after = config.update_env(text, {'IMAGE_TAG': 'new', 'ASSAY_TRUSTED_PROXY_IPS': '172.19.0.6'})
        self.assertIn('AUTH_SECRET="fixture # secret"\nPUBLIC_URL=https://example.test\n', after)
        self.assertIn('IMAGE_TAG=new\n', after)
        with self.assertRaisesRegex(RuntimeError, 'Duplicate'):
            config.update_env(text + 'IMAGE_TAG=ambiguous\n', {'IMAGE_TAG': 'new'})

    def test_seed_or_enabled_draft_cleanup_cannot_pass_runtime_preflight(self):
        candidate = copy.deepcopy(self.before)
        api = candidate['services']['api']
        api['command'] = ['sh', '-c', './node_modules/.bin/prisma migrate deploy && exec node dist/main.js']
        api['environment']['ATTACHMENT_DRAFT_CLEANUP_ENABLED'] = 'false'
        config.assert_safe_runtime(candidate)
        api['environment']['ATTACHMENT_DRAFT_CLEANUP_ENABLED'] = 'true'
        with self.assertRaisesRegex(RuntimeError, 'cleanup'):
            config.assert_safe_runtime(candidate)
        api['environment']['ATTACHMENT_DRAFT_CLEANUP_ENABLED'] = 'false'
        api['command'] = 'node dist/seed.js && node dist/main.js'
        with self.assertRaisesRegex(RuntimeError, 'no-seed'):
            config.assert_safe_runtime(candidate)

    def test_web_patch_keeps_other_services_and_rejects_ambiguous_environment(self):
        text = 'services:\n  web:\n    image: web\n    environment:\n      KEEP: original\n    networks: [private]\n  postgres:\n    image: postgres\n'
        after = config.web_proxy_setting(text)
        self.assertIn('      KEEP: original\n    networks: [private]\n  postgres:\n    image: postgres\n', after)
        self.assertEqual(config.web_proxy_setting(after), after)
        for environment in ('    environment: {KEEP: original}\n', '    environment:\n      - KEEP=original\n'):
            with self.assertRaisesRegex(RuntimeError, 'mapping'):
                config.web_proxy_setting('services:\n  web:\n' + environment)

    def test_legacy_api_without_env_file_receives_explicit_cleanup_flag(self):
        text = 'services:\n  api:\n    environment:\n      AUTH_SECRET: ${AUTH_SECRET}\n  web:\n    image: web\n'
        after = config.environment_setting(text, 'api', 'ATTACHMENT_DRAFT_CLEANUP_ENABLED', '${ATTACHMENT_DRAFT_CLEANUP_ENABLED:-false}')
        self.assertIn('      ATTACHMENT_DRAFT_CLEANUP_ENABLED: ${ATTACHMENT_DRAFT_CLEANUP_ENABLED:-false}\n', after)
        self.assertIn('      AUTH_SECRET: ${AUTH_SECRET}\n  web:\n    image: web\n', after)


class UpgradeRehearsalHelpers(unittest.TestCase):
    def _write_oci_archive(self, path, images, tamper_config=False):
        blobs = {}
        manifests = []

        def add_blob(obj):
            raw = json.dumps(obj, sort_keys=True).encode('utf-8')
            digest = 'sha256:' + hashlib.sha256(raw).hexdigest()
            blobs['blobs/sha256/' + digest[7:]] = raw
            return digest

        result = {}
        for name, env_marker in images.items():
            cfg = add_blob({
                'os': 'linux',
                'architecture': 'amd64',
                'rootfs': {'type': 'layers', 'diff_ids': []},
                'config': {'Env': ['MARKER=' + env_marker]},
            })
            manifest = add_blob({'config': {'digest': cfg}, 'layers': []})
            index = add_blob({
                'manifests': [
                    {'digest': manifest, 'platform': {'os': 'linux', 'architecture': 'amd64'}},
                    {'digest': 'sha256:' + 'f' * 64, 'platform': {'os': 'unknown', 'architecture': 'unknown'}},
                ],
            })
            manifests.append({'digest': index})
            result[name] = {'config': cfg, 'manifest': manifest, 'index': index}
        blobs['index.json'] = json.dumps({'manifests': manifests}).encode('utf-8')
        if tamper_config:
            first_cfg = next(iter(result.values()))['config']
            blobs['blobs/sha256/' + first_cfg[7:]] = b'{}'
        with tarfile.open(path, 'w:gz') as archive:
            for member_name, raw in blobs.items():
                info = tarfile.TarInfo(member_name)
                info.size = len(raw)
                archive.addfile(info, io.BytesIO(raw))
        return result

    def test_referenced_roles_collects_grant_and_owner_roles_outside_copy_data(self):
        sql = """
ALTER TABLE public.tickets OWNER TO assay;
COPY public.ticket_messages (id, content) FROM stdin;
1\tGRANT SELECT ON TABLE public.tickets TO injected_from_copy;
2\tALTER TABLE public.tickets OWNER TO injected_owner;
\\.
GRANT USAGE ON SCHEMA public TO assay_databasus_backup;
GRANT SELECT ON TABLE public.tickets TO assay_databasus_backup, "Read-Only""Audit" WITH GRANT OPTION;
GRANT SELECT ON TABLE public.users TO GROUP legacy_reader GRANTED BY assay;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON TABLE public.users FROM pg_read_all_data, ci, temp_auditor;
ALTER DEFAULT PRIVILEGES FOR ROLE extra_owner IN SCHEMA public GRANT SELECT ON TABLES TO default_reader;
"""
        roles = upgrade.referenced_roles(sql, 'assay')
        self.assertEqual(
            roles,
            ['assay', 'Read-Only"Audit', 'assay_databasus_backup', 'default_reader', 'extra_owner', 'legacy_reader', 'temp_auditor'],
        )

    def test_resolve_rollback_images_accepts_containerd_local_vs_classic_prod(self):
        with tempfile.TemporaryDirectory() as tmp:
            backup = Path(tmp)
            digests = self._write_oci_archive(backup / 'source-images.tar.gz', {'api': 'api-1.3.17', 'web': 'web-1.3.17'})
            source = {
                'apiImageId': digests['api']['config'],
                'webImageId': digests['web']['config'],
                'rollbackImages': {
                    'api': 'willdockerhub/assay-api:1.3.17',
                    'web': digests['web']['config'],
                },
            }
            local_store = {
                'willdockerhub/assay-api:1.3.17': {'Id': digests['api']['manifest'], 'Config': {'Labels': {}}},
                digests['web']['index']: {'Id': digests['web']['index'], 'Config': {'Labels': {}}},
            }
            resolved = upgrade.resolve_rollback_images(backup, source, inspect_image=local_store.get)
            self.assertEqual(resolved['api'], 'willdockerhub/assay-api:1.3.17')
            self.assertEqual(resolved['web'], digests['web']['index'])

    def test_resolve_rollback_images_accepts_classic_local_vs_containerd_prod(self):
        with tempfile.TemporaryDirectory() as tmp:
            backup = Path(tmp)
            digests = self._write_oci_archive(backup / 'source-images.tar.gz', {'api': 'api-1.3.17', 'web': 'web-1.3.17'})
            source = {
                'apiImageId': digests['api']['index'],
                'webImageId': digests['web']['index'],
                'rollbackImages': {
                    'api': digests['api']['index'],
                    'web': digests['web']['index'],
                },
            }
            local_store = {
                digests['api']['config']: {'Id': digests['api']['config'], 'Config': {'Labels': {}}},
                digests['web']['config']: {'Id': digests['web']['config'], 'Config': {'Labels': {}}},
            }
            resolved = upgrade.resolve_rollback_images(backup, source, inspect_image=local_store.get)
            self.assertEqual(resolved['api'], digests['api']['config'])
            self.assertEqual(resolved['web'], digests['web']['config'])

    def test_resolve_rollback_images_rejects_tampered_or_mismatched_oci_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            backup = Path(tmp)
            digests = self._write_oci_archive(backup / 'source-images.tar.gz', {'api': 'api', 'web': 'web'})
            source = {
                'apiImageId': digests['api']['config'],
                'webImageId': digests['web']['config'],
                'rollbackImages': {'api': 'tag-api', 'web': 'tag-web'},
            }
            bad_store = {
                'tag-api': {'Id': 'sha256:' + '0' * 64, 'Config': {'Labels': {}}},
                'tag-web': {'Id': digests['web']['manifest'], 'Config': {'Labels': {}}},
            }
            with self.assertRaisesRegex(RuntimeError, 'provenance or archive checksum'):
                upgrade.resolve_rollback_images(backup, source, inspect_image=bad_store.get)

            self._write_oci_archive(backup / 'source-images.tar.gz', {'api': 'api', 'web': 'web'}, tamper_config=True)
            with self.assertRaisesRegex(RuntimeError, 'checksum'):
                upgrade.resolve_rollback_images(backup, source, inspect_image=bad_store.get)

    def test_resolve_rollback_images_keeps_labeled_rootfs_archive_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            backup = Path(tmp)
            api_archive = backup / 'rollback-api.tar.gz'
            web_archive = backup / 'rollback-web.tar.gz'
            api_archive.write_bytes(b'api-rootfs')
            web_archive.write_bytes(b'web-rootfs')
            api_sha = hashlib.sha256(b'api-rootfs').hexdigest()
            web_sha = hashlib.sha256(b'web-rootfs').hexdigest()
            api_src = 'sha256:' + 'a' * 64
            web_src = 'sha256:' + 'b' * 64
            source = {
                'apiImageId': api_src,
                'webImageId': web_src,
                'rollbackImages': {'api': 'local/rollback-api:1.3.17', 'web': 'local/rollback-web:1.3.17'},
                'rollbackArchiveSha256': {'api': api_sha, 'web': web_sha},
            }
            local_store = {
                'local/rollback-api:1.3.17': {
                    'Id': 'sha256:' + '1' * 64,
                    'Config': {'Labels': {'assay.upgrade.source-image-id': api_src, 'assay.upgrade.archive-sha256': api_sha}},
                },
                'local/rollback-web:1.3.17': {
                    'Id': 'sha256:' + '2' * 64,
                    'Config': {'Labels': {'assay.upgrade.source-image-id': web_src, 'assay.upgrade.archive-sha256': web_sha}},
                },
            }
            resolved = upgrade.resolve_rollback_images(backup, source, inspect_image=local_store.get)
            self.assertEqual(resolved, source['rollbackImages'])


if __name__ == '__main__':
    unittest.main()
