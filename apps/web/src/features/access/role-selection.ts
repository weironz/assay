export interface AssignableRole {
  id: string;
  name: string;
  description: string | null;
  permissions?: string[];
}

export const ROLE_MODULES = ['tickets', 'spares', 'assets', 'files', 'platform'] as const;
export type RoleModule = (typeof ROLE_MODULES)[number];

const ROLE_MODULE_MAP: Record<string, RoleModule> = {
  requester: 'tickets',
  handler: 'tickets',
  supervisor: 'tickets',
  ticket_viewer_all: 'tickets',
  inventory_viewer: 'spares',
  inventory_operator: 'spares',
  inventory_manager: 'spares',
  asset_manager: 'assets',
  cop_viewer: 'assets',
  samba_manager: 'files',
  admin: 'platform',
};

export function roleModuleOf(roleName: string): RoleModule {
  return ROLE_MODULE_MAP[roleName] ?? 'platform';
}

export function permissionModuleOf(code: string): RoleModule {
  if (code.startsWith('ticket:') || code.startsWith('queue:') || code.startsWith('stats:')) return 'tickets';
  if (code.startsWith('inventory:')) return 'spares';
  if (code.startsWith('asset:')) return 'assets';
  if (code.startsWith('samba:')) return 'files';
  return 'platform';
}

/** Filtering never changes the selection, including roles hidden by a search. */
export function filterRoles(
  roles: AssignableRole[],
  query: string,
  selected: string[],
  selectedOnly: boolean,
  describe: (role: AssignableRole) => string,
  moduleFilter: RoleModule | 'all' = 'all',
) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return roles.filter((role) => {
    if (selectedOnly && !selected.includes(role.name)) return false;
    if (moduleFilter !== 'all' && roleModuleOf(role.name) !== moduleFilter) return false;
    const text = [role.name, role.description, describe(role), ...(role.permissions ?? [])]
      .join(' ')
      .toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function groupRolesByModule(roles: AssignableRole[]): { module: RoleModule; roles: AssignableRole[] }[] {
  const buckets = new Map<RoleModule, AssignableRole[]>();
  for (const mod of ROLE_MODULES) buckets.set(mod, []);
  for (const role of roles) {
    buckets.get(roleModuleOf(role.name))!.push(role);
  }
  return ROLE_MODULES.map((module) => ({ module, roles: buckets.get(module)! })).filter(
    (group) => group.roles.length > 0,
  );
}

export function groupPermissionsByModule(permissions: string[]): { module: RoleModule; codes: string[] }[] {
  const buckets = new Map<RoleModule, string[]>();
  for (const mod of ROLE_MODULES) buckets.set(mod, []);
  for (const code of permissions) {
    buckets.get(permissionModuleOf(code))!.push(code);
  }
  return ROLE_MODULES.map((module) => ({ module, codes: buckets.get(module)! })).filter(
    (group) => group.codes.length > 0,
  );
}

export function toggleRoleSelection(selected: string[], name: string) {
  return selected.includes(name) ? selected.filter((value) => value !== name) : [...new Set([...selected, name])];
}
