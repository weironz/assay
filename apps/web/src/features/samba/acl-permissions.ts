const treePolicyModes = new Set(['write_no_delete', 'owner_modify']);
const permissions = [
  { value: 'read', label: '读取' },
  { value: 'owner_modify', label: '读写（仅本人可改删）' },
  { value: 'write_no_delete', label: '读写（禁止删除）' },
  { value: 'modify', label: '修改（读写删除）' },
  { value: 'full', label: '完全控制（含权限管理）' },
  { value: 'remove', label: '移除直接授权' },
];
export function isTreePolicyMode(mode: unknown): boolean {
  return typeof mode === 'string' && treePolicyModes.has(mode);
}
export function aclPermissionOptions(group: boolean, path: string) {
  return permissions.filter(p => (group || p.value !== 'full') && (!path || !treePolicyModes.has(p.value)));
}
export function aclPermissionLabel(mask?: number) {
  if (mask === undefined) return undefined;
  return ({ 0x1f01ff: '完全控制', 0x1301bf: '修改', 0x1201bf: '读写（禁止删除）', 0x1200af: '读取与新建（目录）', 0x1200a9: '读取', 0x20000: '读取权限信息' } as Record<number, string>)[mask] || `0x${mask.toString(16)}`;
}
export function aclScopeLabel(entry: { inherited: boolean; inherit?: boolean; objectInherit?: boolean; containerInherit?: boolean; inheritOnly?: boolean }) {
  if (entry.inherited) return '来自上级目录';
  if (entry.objectInherit !== undefined || entry.containerInherit !== undefined || entry.inheritOnly !== undefined) {
    const oi = Boolean(entry.objectInherit);
    const ci = Boolean(entry.containerInherit);
    const io = Boolean(entry.inheritOnly);
    if (io && oi && !ci) return '仅子文件';
    if (io && oi && ci) return '仅子目录与文件';
    if (!io && ci && !oi) return '此目录及子目录';
    if (!io && oi && ci) return '此目录及子目录与文件';
    if (!io && oi && !ci) return '此目录及子文件';
    return '仅此目录';
  }
  return entry.inherit ? '此目录及子目录与文件' : '仅此目录';
}
