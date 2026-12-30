import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { AssetsService } from '../src/operations/assets.service';
import { InventoryService } from '../src/operations/inventory.service';
import { parseConfig } from '../src/config/schema';

const adminUser: any = {
  id: 'u-admin',
  name: 'Admin',
  roles: ['admin'],
  permissions: [
    'asset:read',
    'asset:manage',
    'inventory:read',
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
    const created = await svc.savePart(adminUser, {
      name: 'B300 HGX 基板',
      category: 'hgx-board',
      manufacturer: 'NVIDIA',
      model: 'HGX-B300',
      partNumber: 'HGX-B300',
      compatibleModels: 'B300',
      unit: '块',
      minimumStock: 2,
    });
    assert.equal(created.sku, 'SP-000007');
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
});
