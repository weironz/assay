import { expect, test } from 'bun:test';
import { aclPermissionLabel, aclPermissionOptions, aclScopeLabel, isTreePolicyMode } from '../src/features/samba/acl-permissions';

test('protected directory policies are offered at share roots and never confused with modify or full control', () => {
  expect(aclPermissionOptions(true, '').some(p => p.value === 'write_no_delete')).toBe(true);
  expect(aclPermissionOptions(true, '').some(p => p.value === 'owner_modify')).toBe(true);
  expect(aclPermissionOptions(true, 'subdir').some(p => p.value === 'write_no_delete')).toBe(false);
  expect(aclPermissionOptions(true, 'subdir').some(p => p.value === 'owner_modify')).toBe(false);
  expect(aclPermissionOptions(false, '').some(p => p.value === 'full')).toBe(false);
  expect(isTreePolicyMode('owner_modify')).toBe(true);
  expect(isTreePolicyMode('write_no_delete')).toBe(true);
  expect(isTreePolicyMode('modify')).toBe(false);
  expect(aclPermissionLabel(0x1201bf)).toBe('读写（禁止删除）');
  expect(aclPermissionLabel(0x1200af)).toBe('读取与新建（目录）');
  expect(aclPermissionLabel(0x1301bf)).toBe('修改');
  expect(aclPermissionLabel(0x1f01ff)).toBe('完全控制');
  expect(aclScopeLabel({ inherited: false, containerInherit: true, objectInherit: false, inheritOnly: false })).toBe('此目录及子目录');
  expect(aclScopeLabel({ inherited: false, containerInherit: false, objectInherit: true, inheritOnly: true })).toBe('仅子文件');
  expect(aclScopeLabel({ inherited: false, containerInherit: true, objectInherit: true, inheritOnly: false })).toBe('此目录及子目录与文件');
  expect(aclScopeLabel({ inherited: true })).toBe('来自上级目录');
});
