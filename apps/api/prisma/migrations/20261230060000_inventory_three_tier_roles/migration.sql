-- Add three-tier spare parts & inventory RBAC baseline (inventory:operate, inventory_viewer, inventory_operator).
-- Preserve every existing role ID, user assignment, business record and grant.
-- This migration allows an existing production database to upgrade without
-- rerunning the general-purpose seed script.
BEGIN;

INSERT INTO "permissions" ("id", "code", "name") VALUES
  ('assay_perm_inventory_operate', 'inventory:operate', '备件领用、退回与故障 RMA 操作')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "roles" ("id", "name", "description") VALUES
  ('assay_role_inventory_viewer', 'inventory_viewer', '备件观察员'),
  ('assay_role_inventory_operator', 'inventory_operator', '备件领用与运维')
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r CROSS JOIN "permissions" p
WHERE r."name" = 'inventory_viewer'
  AND p."code" = 'inventory:read'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r CROSS JOIN "permissions" p
WHERE r."name" = 'inventory_operator'
  AND p."code" IN ('inventory:read', 'inventory:operate', 'asset:read', 'platform:directory', 'ticket:read')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r CROSS JOIN "permissions" p
WHERE r."name" IN ('admin', 'inventory_manager')
  AND p."code" = 'inventory:operate'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

COMMIT;
