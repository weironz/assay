import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { AssetsService } from '../src/operations/assets.service';
import { InventoryService } from '../src/operations/inventory.service';
import { parseConfig } from '../src/config/schema';
import { SYSTEM_ROLE_PERMISSIONS } from '../src/auth/role-policy';

const adminUser: any = {
  id: 'u-admin',
  name: 'Admin',
  roles: ['admin'],
  permissions: [
    'asset:read',
    'asset:manage',
    'inventory:read',
    'inventory:operate',
    'inventory:manage',
    'platform:directory',
    'ticket:read',
    'ticket:read:all',
  ],
};

function makeTxDb(tx: any) {
  return {
    ...tx,
    $transaction: async (fn: any) => fn(tx),
  };
}

describe('COP 资产与备件删改、自动发号、SN 追踪与 RMA 闭环', () => {
  it('AssetsService.remove 仅允许删除非在用且零关联的资产', async () => {
    let deletedId: string | null = null;
    const baseTx: any = {
      asset: {
        findUnique: async () => ({ id: 'a1', status: 'PENDING_REGISTRATION', name: '误录设备' }),
        delete: async ({ where }: any) => {
          deletedId = where.id;
          return {};
        },
      },
      inventoryOperation: { count: async () => 0 },
      sparePartUnit: { count: async () => 0 },
      ticketAsset: { count: async () => 0 },
      businessAttachment: { count: async () => 0 },
      businessActivity: { create: async () => ({}) },
    };
    const svc = new AssetsService(makeTxDb(baseTx) as any);
    assert.deepEqual(await svc.remove(adminUser, 'a1'), { ok: true });
    assert.equal(deletedId, 'a1');

    // 在用资产不可删
    baseTx.asset.findUnique = async () => ({ id: 'a2', status: 'IN_USE', name: '在用机' });
    await assert.rejects(svc.remove(adminUser, 'a2'), /在用资产/);

    // 有备件安装/流水关联的资产不可删
    baseTx.asset.findUnique = async () => ({ id: 'a3', status: 'IN_STOCK', name: '关联机' });
    baseTx.sparePartUnit.count = async () => 1;
    await assert.rejects(svc.remove(adminUser, 'a3'), /无法删除/);
  });

  it('InventoryService.savePart 留空自动生成 SP-000001 并从分类字典继承默认追踪模式', async () => {
    let createdData: any = null;
    const tx: any = {
      $executeRaw: async () => 1,
      $queryRaw: async () => [{ number: 7n }],
      warehouse: {
        findUnique: async () => ({
          id: 'wh-greenstor',
          code: 'GREENSTOR',
          name: 'greenstor',
          active: true,
        }),
      },
      copDictionaryItem: {
        findFirst: async () => ({ defaultTrackingMode: 'SERIALIZED' }),
      },
      sparePart: {
        create: async ({ data }: any) => {
          createdData = data;
          return { id: 'sp-7', ...data };
        },
      },
      businessActivity: { create: async () => ({}) },
    };
    const svc = new InventoryService(makeTxDb(tx) as any, {} as any);
    await assert.rejects(
      svc.savePart(adminUser, {
        name: '未选仓库备件',
        unit: '块',
        minimumStock: 1,
      }),
      /请选择所属仓库/,
    );
    const created = await svc.savePart(adminUser, {
      name: 'B300 HGX 基板',
      warehouseId: 'wh-greenstor',
      category: 'hgx-board',
      manufacturer: 'NVIDIA',
      model: 'HGX-B300',
      partNumber: 'HGX-B300',
      compatibleModels: 'B300',
      unit: '块',
      minimumStock: 2,
    });
    assert.equal(created.sku, 'SP-000007');
    assert.equal(createdData.warehouseId, 'wh-greenstor');
    assert.equal(createdData.trackingMode, 'SERIALIZED');
    assert.equal(createdData.partNumber, 'HGX-B300');
    assert.equal(createdData.compatibleModels, 'B300');
  });

  it('InventoryService.removePart 拒绝删除有库存/流水/SN 的备件，允许删除零关联误录备件', async () => {
    let deleted = false;
    const tx: any = {
      sparePart: {
        findUnique: async () => ({ id: 'sp1', sku: 'SP-000001', name: '误录备件' }),
        delete: async () => {
          deleted = true;
          return {};
        },
      },
      stockBalance: { count: async () => 0, deleteMany: async () => ({ count: 0 }) },
      inventoryOperation: { count: async () => 0 },
      stockMovement: { count: async () => 0 },
      sparePartUnit: { count: async () => 0 },
      businessAttachment: { count: async () => 0 },
      businessActivity: { create: async () => ({}) },
    };
    const svc = new InventoryService(makeTxDb(tx) as any, {} as any);
    assert.deepEqual(await svc.removePart(adminUser, 'sp1'), { ok: true });
    assert.equal(deleted, true);

    tx.sparePartUnit.count = async () => 2;
    await assert.rejects(svc.removePart(adminUser, 'sp1'), /无法物理删除/);
  });

  it('SN 备件以好换坏出库自动带出目标站点、装机好件 SN 并登记坏件 SN 进入待 RMA（不增加好件库存）', async () => {
    const unitUpdates: any[] = [];
    const createdFaulty: any[] = [];
    const movements: any[] = [];
    let createdOp: any = null;

    const tx: any = {
      inventoryOperation: {
        findUnique: async () => null,
        create: async ({ data }: any) => {
          createdOp = { id: 'op-swap-1', ...data };
          return createdOp;
        },
        findUniqueOrThrow: async () => ({
          ...createdOp,
          sparePart: { id: 'sp-gpu', sku: 'SP-000001', name: 'B300 GPU' },
          datacenter: { id: 'dc-readyidc', name: 'readyidc' },
          asset: { id: 'a-b300', code: 'GS-000012', name: 'B300-12' },
          ticket: null,
          reversedBy: null,
          movements,
        }),
      },
      sparePart: {
        findUnique: async () => ({
          id: 'sp-gpu',
          sku: 'SP-000001',
          name: 'B300 GPU',
          active: true,
          trackingMode: 'SERIALIZED',
        }),
      },
      asset: {
        findUnique: async () => ({
          id: 'a-b300',
          code: 'GS-000012',
          name: 'B300-12',
          status: 'IN_USE',
          datacenterId: 'dc-readyidc',
        }),
      },
      datacenter: {
        findUnique: async () => ({ id: 'dc-readyidc', name: 'readyidc' }),
      },
      warehouse: {
        findFirst: async () => ({ id: 'wh-main', active: true, name: '总备件库' }),
      },
      sparePartUnit: {
        findMany: async () => [
          {
            id: 'unit-good-1',
            sparePartId: 'sp-gpu',
            serialNumber: 'SN-GOOD-001',
            status: 'IN_STOCK',
            warehouseId: 'wh-main',
          },
        ],
        updateMany: async (args: any) => {
          unitUpdates.push(args);
          return { count: 1 };
        },
        findUnique: async () => null,
        create: async ({ data }: any) => {
          createdFaulty.push(data);
          return { id: 'unit-bad-1', ...data };
        },
      },
      stockBalance: {
        upsert: async () => ({ warehouseId: 'wh-main', sparePartId: 'sp-gpu', quantity: 3 }),
        updateMany: async () => ({ count: 1 }),
      },
      stockMovement: {
        create: async ({ data }: any) => {
          movements.push(data);
          return data;
        },
      },
      businessActivity: { create: async () => ({}) },
    };

    const svc = new InventoryService(makeTxDb(tx) as any, {} as any);
    const op = await svc.post(adminUser, {
      type: 'ISSUE',
      sparePartId: 'sp-gpu',
      warehouseId: 'wh-main',
      assetId: 'a-b300',
      unitIds: ['unit-good-1'],
      slotLocation: 'GPU3',
      returnedFaultySerial: 'SN-BAD-999',
      reason: 'readyidc B300-12 GPU3 故障更换',
      idempotencyKey: 'swap_test_key_123456',
    });

    // 目标站点自动从资产带出
    assert.equal(op.datacenterId, 'dc-readyidc');
    assert.equal(op.returnedFaultySerial, 'SN-BAD-999');
    // 好件 SN 变为 INSTALLED 且离开仓库
    assert.equal(unitUpdates[0].data.status, 'INSTALLED');
    assert.equal(unitUpdates[0].data.warehouseId, null);
    assert.equal(unitUpdates[0].data.datacenterId, 'dc-readyidc');
    assert.equal(unitUpdates[0].data.slotLocation, 'GPU3');
    // 坏件 SN 登记为 FAULTY 且关联替换它的好件 SN，且可用库存仅扣减 -1
    assert.equal(createdFaulty.length, 1);
    assert.equal(createdFaulty[0].serialNumber, 'SN-BAD-999');
    assert.equal(createdFaulty[0].status, 'FAULTY');
    assert.equal(createdFaulty[0].replacedBySerial, 'SN-GOOD-001');
    assert.equal(movements.length, 1);
    assert.equal(movements[0].delta, -1);
    assert.equal(movements[0].after, 2);
  });

  it('RMA 原厂换回新 SN 原子报废旧坏件、入库新良件并增加 +1 可用库存', async () => {
    const unitState: Record<string, any> = {
      'unit-bad': {
        id: 'unit-bad',
        sparePartId: 'sp-gpu',
        serialNumber: 'SN-BAD-999',
        status: 'RMA_OUT',
        warehouseId: 'wh-main',
        rmaNumber: 'RMA-2026-88',
        rmaVendor: 'NVIDIA',
        ticketId: 'tk-1',
        purchaseDate: null,
        warrantyUntil: null,
        notes: null,
        sparePart: { id: 'sp-gpu', sku: 'SP-000001', name: 'B300 GPU', manufacturer: 'NVIDIA' },
      },
    };
    const movements: any[] = [];
    const tx: any = {
      sparePartUnit: {
        findUnique: async ({ where }: any) => {
          if (where.id) return unitState[where.id] ?? null;
          return Object.values(unitState).find((u) => u.serialNumber === where.serialNumber) ?? null;
        },
        update: async ({ where, data }: any) => {
          unitState[where.id] = { ...unitState[where.id], ...data };
          return unitState[where.id];
        },
        create: async ({ data }: any) => {
          unitState['unit-new'] = { id: 'unit-new', ...data, ticket: null };
          return unitState['unit-new'];
        },
        findUniqueOrThrow: async ({ where }: any) => unitState[where.id],
      },
      warehouse: {
        findFirst: async () => ({ id: 'wh-main', active: true, name: '总备件库' }),
      },
      inventoryOperation: {
        create: async ({ data }: any) => ({ id: 'op-rma-in', ...data }),
      },
      stockBalance: {
        upsert: async () => ({ warehouseId: 'wh-main', sparePartId: 'sp-gpu', quantity: 2 }),
        updateMany: async () => ({ count: 1 }),
      },
      stockMovement: {
        create: async ({ data }: any) => {
          movements.push(data);
          return data;
        },
      },
      businessActivity: { create: async () => ({}) },
    };

    const svc = new InventoryService(makeTxDb(tx) as any, {} as any);
    const received = await svc.rmaUnit(adminUser, 'unit-bad', {
      action: 'RECEIVE_REPLACEMENT',
      replacementSerial: 'SN-NEW-2026',
      warehouseId: 'wh-main',
      notes: '原厂换新返回',
    });

    assert.equal(unitState['unit-bad'].status, 'SCRAPPED');
    assert.equal(unitState['unit-bad'].replacedBySerial, 'SN-NEW-2026');
    assert.equal(received.serialNumber, 'SN-NEW-2026');
    assert.equal(received.status, 'IN_STOCK');
    assert.equal(movements.length, 1);
    assert.equal(movements[0].delta, 1);
    assert.equal(movements[0].after, 3);
  });

  it('parseConfig 兼容 NETBOX_URL 与 NETBOX_TOKEN，同时保持 NETBOX_API_* 优先级', () => {
    const fallback = parseConfig({
      NETBOX_URL: 'https://netbox.cloudcele.com',
      NETBOX_TOKEN: 'nbt_test_token',
    });
    assert.equal(fallback.netbox.baseUrl, 'https://netbox.cloudcele.com');
    assert.equal(fallback.netbox.token, 'nbt_test_token');

    const explicit = parseConfig({
      NETBOX_API_BASE_URL: 'https://netbox.cloudcele.com',
      NETBOX_API_TOKEN: 'explicit_tok',
      NETBOX_TOKEN: 'fallback_tok',
    });
    assert.equal(explicit.netbox.token, 'explicit_tok');
  });

  it('备件批量导入 preview + commit 支持自动生成 SP 编号、按 BOM 物料号更新与幂等重放', async () => {
    let seq = 10n;
    const batches: Record<string, any> = {};
    const existingRecord = {
      id: 'sp-existing-1',
      sku: 'SP-000001',
      warehouseId: 'wh-greenstor',
      name: '三星 3.84TB NVMe 硬盘',
      category: 'disk',
      manufacturer: 'Samsung',
      model: 'PM9A3',
      bomPartNumber: '17G021417071AR',
      partNumber: 'MZQL23T8HCLS-00A07',
      compatibleModels: 'B200',
      trackingMode: 'SERIALIZED',
      unit: '块',
      minimumStock: 2,
      description: null,
      active: true,
      updatedAt: new Date('2026-12-30T00:00:00.000Z'),
    };
    const createdRows: any[] = [];
    const updatedRows: any[] = [];

    const tx: any = {
      $executeRaw: async () => 1,
      $queryRaw: async () => [{ number: ++seq }],
      warehouse: {
        findMany: async () => [
          { id: 'wh-greenstor', code: 'GREENSTOR', name: 'greenstor', active: true },
        ],
      },
      copDictionaryItem: {
        findMany: async () => [
          { kind: 'category', value: 'hgx-board', defaultTrackingMode: 'SERIALIZED', active: true },
          { kind: 'category', value: 'disk', defaultTrackingMode: 'SERIALIZED', active: true },
        ],
      },
      sparePart: {
        findMany: async () => [existingRecord],
        findUnique: async ({ where }: any) =>
          where.id === existingRecord.id ? existingRecord : null,
        create: async ({ data }: any) => {
          const rec = { id: 'sp-new-' + createdRows.length, ...data };
          createdRows.push(rec);
          return rec;
        },
        update: async ({ where, data }: any) => {
          const rec = { id: where.id, ...data };
          updatedRows.push(rec);
          return rec;
        },
      },
      stockBalance: { findMany: async () => [] },
      sparePartUnit: { findMany: async () => [] },
      sparePartImportBatch: {
        findUnique: async ({ where }: any) => batches[where.id] ?? null,
        create: async ({ data }: any) => {
          batches[data.id] = data;
          return data;
        },
      },
      businessActivity: { create: async () => ({}) },
    };

    const svc = new InventoryService(makeTxDb(tx) as any, {} as any);
    const rows = [
      {
        name: 'B200 HGX GPU 基板',
        category: 'hgx-board',
        manufacturer: 'NVIDIA',
        model: 'HGX-B200',
        bomPartNumber: '04G550045011AR',
        partNumber: '935-26287-00A0-000',
        compatibleModels: 'B200',
        unit: '块',
        minimumStock: 2,
      },
      {
        name: '三星 3.84TB U.2 NVMe 硬盘',
        bomPartNumber: '17G021417071AR',
        compatibleModels: 'B200, B300',
        minimumStock: 4,
      },
    ];

    const preview = await svc.previewPartsImport({
      rows,
      warehouseId: 'wh-greenstor',
    });
    assert.equal(preview.created, 1);
    assert.equal(preview.updated, 1);
    assert.equal(preview.errors, 0);
    assert.equal(preview.items[0].trackingMode, 'SERIALIZED');
    assert.equal(preview.items[0].warehouseId, 'wh-greenstor');
    assert.equal(preview.items[0].sku, null);
    assert.equal(preview.items[1].action, 'update');
    assert.equal(preview.items[1].sku, 'SP-000001');

    const committed = await svc.commitPartsImport(adminUser, {
      rows,
      warehouseId: 'wh-greenstor',
      fingerprint: preview.fingerprint,
      idempotencyKey: 'parts-import-key-0001',
    });
    assert.equal(committed.created, 1);
    assert.equal(committed.updated, 1);
    assert.equal(createdRows[0].sku, 'SP-000011');
    assert.equal(createdRows[0].warehouseId, 'wh-greenstor');
    assert.equal(createdRows[0].bomPartNumber, '04G550045011AR');
    assert.equal(updatedRows[0].sku, 'SP-000001');
    assert.equal(updatedRows[0].compatibleModels, 'B200, B300');
    assert.equal(updatedRows[0].partNumber, 'MZQL23T8HCLS-00A07');

    // 同幂等键同内容重放直接返回上次结果，不重复创建
    const replayed = await svc.commitPartsImport(adminUser, {
      rows,
      warehouseId: 'wh-greenstor',
      fingerprint: preview.fingerprint,
      idempotencyKey: 'parts-import-key-0001',
    });
    assert.deepEqual(replayed, committed);
    assert.equal(createdRows.length, 1);

    // 同幂等键不同内容返回冲突
    await assert.rejects(
      svc.commitPartsImport(adminUser, {
        rows: [{ name: '另一个备件' }],
        warehouseId: 'wh-greenstor',
        fingerprint: preview.fingerprint,
        idempotencyKey: 'parts-import-key-0001',
      }),
      /幂等键已用于其他请求/,
    );
  });

  it('备件批量导入 preview 拦截缺失名称、缺失仓库、批次内重复 BOM 物料号与非法追踪模式', async () => {
    const tx: any = {
      warehouse: { findMany: async () => [] },
      copDictionaryItem: { findMany: async () => [] },
      sparePart: { findMany: async () => [] },
      stockBalance: { findMany: async () => [] },
      sparePartUnit: { findMany: async () => [] },
    };
    const svc = new InventoryService(makeTxDb(tx) as any, {} as any);
    const preview = await svc.previewPartsImport({
      rows: [
        { name: '', bomPartNumber: '04G550045011AR', trackingMode: 'INVALID' },
        { name: '重复 BOM 备件', bomPartNumber: '04g550045011ar' },
      ],
    });
    assert.equal(preview.errors, 2);
    assert.equal(preview.items[0].action, 'error');
    assert.match(preview.items[0].errors.join(' '), /名称不能为空/);
    assert.match(preview.items[0].errors.join(' '), /追踪模式/);
    assert.match(preview.items[0].errors.join(' '), /所属仓库/);
    assert.match(preview.items[1].errors.join(' '), /BOM 物料号重复/);
  });

  it('InventoryService.removeWarehouse 仅允许删除无归属备件、库存、SN 和流水的空仓库', async () => {
    let deleted = false;
    const tx: any = {
      warehouse: {
        findUnique: async () => ({ id: 'wh-empty', code: 'BRANCH', name: '分公司仓' }),
        delete: async () => {
          deleted = true;
          return {};
        },
      },
      sparePart: { count: async () => 0 },
      stockBalance: { count: async () => 0, deleteMany: async () => ({ count: 0 }) },
      stockMovement: { count: async () => 0 },
      sparePartUnit: { count: async () => 0 },
      businessActivity: { create: async () => ({}) },
    };
    const svc = new InventoryService(makeTxDb(tx) as any, {} as any);
    assert.deepEqual(await svc.removeWarehouse(adminUser, 'wh-empty'), { ok: true });
    assert.equal(deleted, true);

    tx.sparePart.count = async () => 2;
    await assert.rejects(svc.removeWarehouse(adminUser, 'wh-empty'), /无法删除/);
  });

  it('InventoryService.registerFaultyUnit 直接登记 IDC 拆下故障件进入 FAULTY/RMA 队列且不增加正常库存', async () => {
    let createdUnit: any = null;
    const tx: any = {
      sparePart: {
        findUnique: async () => ({
          id: 'sp-gpu',
          sku: 'SP-000002',
          warehouseId: 'wh-greenstor',
          manufacturer: 'NVIDIA',
        }),
      },
      warehouse: {
        findUnique: async () => ({ id: 'wh-greenstor', code: 'GREENSTOR', name: 'greenstor' }),
      },
      datacenter: {
        findUnique: async () => ({ id: 'dc-1', name: 'ais-c1' }),
      },
      sparePartUnit: {
        findUnique: async () => null,
        create: async ({ data }: any) => {
          createdUnit = {
            id: 'u-faulty-1',
            ...data,
            sparePart: { id: 'sp-gpu', sku: 'SP-000002', name: 'B200 HGX' },
            warehouse: { id: 'wh-greenstor', code: 'GREENSTOR', name: 'greenstor' },
            datacenter: { id: 'dc-1', name: 'ais-c1' },
            asset: null,
            ticket: null,
          };
          return createdUnit;
        },
      },
      businessActivity: { create: async () => ({}) },
    };
    const svc = new InventoryService(makeTxDb(tx) as any, {} as any);
    const saved = await svc.registerFaultyUnit(adminUser, {
      sparePartId: 'sp-gpu',
      serialNumber: 'SN-IDC-BAD-001',
      datacenterId: 'dc-1',
      slotLocation: 'GPU-4',
      status: 'RMA_OUT',
      rmaNumber: 'RMA-NV-001',
      notes: '整机原配 GPU 故障拆下直发原厂 RMA',
    });
    assert.equal(saved.status, 'RMA_OUT');
    assert.equal(saved.rmaNumber, 'RMA-NV-001');
    assert.equal(saved.rmaVendor, 'NVIDIA');
    assert.equal(saved.warehouseId, 'wh-greenstor');

    // 正常在库 SN 不允许通过此接口直接登记为故障件
    tx.sparePartUnit.findUnique = async () => ({
      id: 'u-in-stock',
      sparePartId: 'sp-gpu',
      serialNumber: 'SN-GOOD-1',
      status: 'IN_STOCK',
    });
    await assert.rejects(
      svc.registerFaultyUnit(adminUser, {
        sparePartId: 'sp-gpu',
        serialNumber: 'SN-GOOD-1',
      }),
      /正常可用库存中/,
    );
  });

  it('备件三档角色权限基线正确（且保持既有角色回退兼容），一线运维不可执行入库/调拨/盘点/冲销', async () => {
    assert.deepEqual(SYSTEM_ROLE_PERMISSIONS.inventory_viewer, ['inventory:read']);
    assert.equal(SYSTEM_ROLE_PERMISSIONS.inventory_operator.includes('inventory:operate'), true);
    assert.equal(SYSTEM_ROLE_PERMISSIONS.inventory_operator.includes('inventory:manage'), false);
    assert.equal(SYSTEM_ROLE_PERMISSIONS.inventory_manager.includes('inventory:manage'), true);
    assert.equal(SYSTEM_ROLE_PERMISSIONS.inventory_manager.includes('inventory:operate'), false);
    assert.equal(SYSTEM_ROLE_PERMISSIONS.admin.includes('inventory:manage'), true);
    assert.equal(SYSTEM_ROLE_PERMISSIONS.admin.includes('inventory:operate'), false);

    const operatorUser: any = {
      id: 'u-op',
      name: 'Ops',
      roles: ['inventory_operator'],
      permissions: SYSTEM_ROLE_PERMISSIONS.inventory_operator,
    };
    const svc = new InventoryService({} as any, {} as any);
    for (const type of ['RECEIVE', 'TRANSFER', 'ADJUST', 'REVERSAL']) {
      await assert.rejects(
        svc.post(operatorUser, {
          type,
          reason: '越权测试',
          idempotencyKey: `op-forbid-${type.toLowerCase()}-0001`,
        }),
        /缺少权限: inventory:manage/,
      );
    }
  });
});
