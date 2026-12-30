import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InventoryOperationType,
  Prisma,
  SparePartTrackingMode,
  SparePartUnitStatus,
} from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/auth.types';
import { csv, databaseError, serializable, writeActivity } from './business';
import {
  InventoryInput,
  InventoryQuery,
  PartImportInput,
  PartImportRow,
  PartInput,
  PartQuery,
  RegisterFaultyUnitInput,
  SparePartUnitQuery,
  SparePartUnitRmaInput,
  WarehouseInput,
} from './dto';
import { PlatformService } from './platform.service';
import { canViewTicket } from '../tickets/visibility';

const operationInclude = {
  sparePart: true,
  datacenter: { select: { id: true, name: true } },
  movements: { include: { warehouse: true } },
  asset: { select: { id: true, code: true, name: true } },
  reversedBy: { select: { id: true } },
  ticket: {
    select: {
      id: true,
      ticketNo: true,
      title: true,
      requesterId: true,
      assigneeId: true,
      participants: { select: { userId: true } },
    },
  },
} as const;

const unitInclude = {
  sparePart: {
    select: {
      id: true,
      sku: true,
      name: true,
      category: true,
      manufacturer: true,
      model: true,
      bomPartNumber: true,
      partNumber: true,
      unit: true,
      trackingMode: true,
    },
  },
  warehouse: { select: { id: true, code: true, name: true } },
  datacenter: { select: { id: true, name: true } },
  asset: { select: { id: true, code: true, name: true } },
  ticket: {
    select: {
      id: true,
      ticketNo: true,
      title: true,
      requesterId: true,
      assigneeId: true,
      participants: { select: { userId: true } },
    },
  },
} as const;

const EMPTY_UNIT_COUNTS = {
  IN_STOCK: 0,
  INSTALLED: 0,
  FAULTY: 0,
  RMA_OUT: 0,
  SCRAPPED: 0,
};

@Injectable()
export class InventoryService {
  constructor(
    private readonly db: PrismaService,
    private readonly platform: PlatformService,
  ) {}

  private partWhere(query: PartQuery): Prisma.SparePartWhereInput {
    const search = query.search?.trim();
    return {
      ...(query.category?.trim()
        ? { category: { equals: query.category.trim(), mode: 'insensitive' } }
        : {}),
      ...(query.manufacturer?.trim()
        ? {
            manufacturer: {
              equals: query.manufacturer.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(query.model?.trim()
        ? { model: { contains: query.model.trim(), mode: 'insensitive' } }
        : {}),
      ...(query.compatibleModel?.trim()
        ? {
            compatibleModels: {
              contains: query.compatibleModel.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(query.trackingMode
        ? { trackingMode: query.trackingMode as SparePartTrackingMode }
        : {}),
      ...(query.active === 'true'
        ? { active: true }
        : query.active === 'false'
          ? { active: false }
          : {}),
      ...(query.warehouseId
        ? {
            OR: [
              { warehouseId: query.warehouseId },
              {
                balances: {
                  some: { warehouseId: query.warehouseId, quantity: { gt: 0 } },
                },
              },
            ],
          }
        : {}),
      ...(search
        ? {
            AND: [
              {
                OR: [
                  'sku',
                  'name',
                  'model',
                  'manufacturer',
                  'category',
                  'bomPartNumber',
                  'partNumber',
                  'compatibleModels',
                ].map((key) => ({
                  [key]: { contains: search, mode: 'insensitive' },
                })),
              },
            ],
          }
        : {}),
    };
  }

  private async attachUnitCounts<T extends { id: string }>(items: T[]) {
    if (!items.length) return new Map<string, typeof EMPTY_UNIT_COUNTS>();
    const grouped = await this.db.sparePartUnit.groupBy({
      by: ['sparePartId', 'status'],
      where: { sparePartId: { in: items.map((i) => i.id) } },
      _count: { _all: true },
    });
    const map = new Map<string, typeof EMPTY_UNIT_COUNTS>();
    for (const row of grouped) {
      const counts = map.get(row.sparePartId) ?? { ...EMPTY_UNIT_COUNTS };
      counts[row.status] = row._count._all;
      map.set(row.sparePartId, counts);
    }
    return map;
  }

  private async partFacets() {
    const rows = await this.db.sparePart.findMany({
      select: {
        category: true,
        manufacturer: true,
        model: true,
        compatibleModels: true,
      },
    });
    const collect = (values: (string | null | undefined)[]) => {
      const seen = new Map<string, string>();
      for (const raw of values) {
        const v = raw?.trim();
        if (!v) continue;
        const key = v.toLowerCase();
        if (!seen.has(key)) seen.set(key, v);
      }
      return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
    };
    const compatibleTokens: string[] = [];
    for (const r of rows) {
      if (!r.compatibleModels) continue;
      for (const part of r.compatibleModels.split(/[,/，、;；]+/)) {
        const t = part.trim();
        if (t) compatibleTokens.push(t);
      }
    }
    return {
      categories: collect(rows.map((r) => r.category)),
      manufacturers: collect(rows.map((r) => r.manufacturer)),
      models: collect(rows.map((r) => r.model)),
      compatibleModels: collect(compatibleTokens),
    };
  }

  async parts(query: PartQuery) {
    const where = this.partWhere(query);
    if (query.lowStock === 'true') {
      where.active = true;
      const [all, facets] = await Promise.all([
        this.db.sparePart.findMany({
          where,
          include: {
            warehouse: true,
            balances: { include: { warehouse: true } },
          },
          orderBy: { sku: 'asc' },
        }),
        this.partFacets(),
      ]);
      const filtered = all
        .map((p) => ({
          ...p,
          totalQuantity: p.balances.reduce((sum, b) => sum + b.quantity, 0),
        }))
        .filter((p) => p.totalQuantity < p.minimumStock);
      const start = (query.page - 1) * query.pageSize;
      const pageItems = filtered.slice(start, start + query.pageSize);
      const unitCounts = await this.attachUnitCounts(pageItems);
      return {
        items: pageItems.map((p) => ({
          ...p,
          unitCounts: unitCounts.get(p.id) ?? { ...EMPTY_UNIT_COUNTS },
        })),
        total: filtered.length,
        page: query.page,
        pageSize: query.pageSize,
        facets,
      };
    }
    const [items, total, facets] = await Promise.all([
      this.db.sparePart.findMany({
        where,
        include: {
          warehouse: true,
          balances: { include: { warehouse: true } },
        },
        orderBy: { sku: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.sparePart.count({ where }),
      this.partFacets(),
    ]);
    const unitCounts = await this.attachUnitCounts(items);
    return {
      items: items.map((p) => ({
        ...p,
        totalQuantity: p.balances.reduce((sum, b) => sum + b.quantity, 0),
        unitCounts: unitCounts.get(p.id) ?? { ...EMPTY_UNIT_COUNTS },
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      facets,
    };
  }

  async part(id: string) {
    const part = await this.db.sparePart.findUnique({
      where: { id },
      include: {
        warehouse: true,
        balances: { include: { warehouse: true } },
      },
    });
    if (!part) throw new NotFoundException('备件不存在');
    const unitCounts = await this.attachUnitCounts([part]);
    return {
      ...part,
      totalQuantity: part.balances.reduce((sum, b) => sum + b.quantity, 0),
      unitCounts: unitCounts.get(part.id) ?? { ...EMPTY_UNIT_COUNTS },
    };
  }

  async savePart(user: AuthUser, dto: PartInput, id?: string) {
    try {
      return await serializable(this.db, async (tx) => {
        const before = id
          ? await tx.sparePart.findUnique({ where: { id } })
          : null;
        if (id && !before) throw new NotFoundException('备件不存在');
        if (
          id &&
          dto.active === false &&
          (await tx.stockBalance.count({
            where: { sparePartId: id, quantity: { gt: 0 } },
          }))
        ) {
          throw new BadRequestException('请先清空此备件的库存再停用');
        }

        let sku = dto.sku?.trim().toUpperCase();
        if (!sku) {
          if (before) {
            sku = before.sku;
          } else {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(73020261013::bigint)`;
            const rows = await tx.$queryRaw<
              { number: bigint }[]
            >`SELECT nextval('spare_part_number_sequence') AS number`;
            sku = 'SP-' + String(rows[0].number).padStart(6, '0');
          }
        } else if (!before && /^SP-\d{6,9}$/.test(sku)) {
          const number = Number(sku.slice(3));
          if (number >= 1) {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(73020261013::bigint)`;
            await tx.$executeRaw`SELECT setval('spare_part_number_sequence', GREATEST((SELECT last_value FROM spare_part_number_sequence), ${number}::bigint), true)`;
          }
        }

        const warehouseId = dto.warehouseId?.trim() || before?.warehouseId || null;
        if (!warehouseId) {
          throw new BadRequestException('请选择所属仓库');
        }
        const warehouse = await tx.warehouse.findUnique({
          where: { id: warehouseId },
        });
        if (!warehouse || (!warehouse.active && warehouseId !== before?.warehouseId)) {
          throw new BadRequestException('所属仓库不存在或已停用');
        }

        const category = dto.category?.trim() || null;
        let trackingMode: SparePartTrackingMode =
          (dto.trackingMode as SparePartTrackingMode) ??
          before?.trackingMode ??
          'BULK';
        if (!before && !dto.trackingMode && category) {
          const dictCat = await tx.copDictionaryItem.findFirst({
            where: {
              kind: 'category',
              value: { equals: category, mode: 'insensitive' },
              active: true,
            },
          });
          if (dictCat?.defaultTrackingMode) {
            trackingMode = dictCat.defaultTrackingMode;
          }
        }
        if (before && before.trackingMode !== trackingMode) {
          const [unitCount, balanceCount] = await Promise.all([
            tx.sparePartUnit.count({ where: { sparePartId: id } }),
            tx.stockBalance.count({
              where: { sparePartId: id, quantity: { gt: 0 } },
            }),
          ]);
          if (unitCount > 0 || balanceCount > 0) {
            throw new BadRequestException(
              '该备件已有库存或单件 SN 记录，不可切换追踪模式',
            );
          }
        }

        const data = {
          sku,
          name: dto.name.trim(),
          warehouseId,
          unit: dto.unit.trim(),
          minimumStock: dto.minimumStock,
          category,
          manufacturer: dto.manufacturer?.trim() || null,
          model: dto.model?.trim() || null,
          bomPartNumber: dto.bomPartNumber?.trim() || null,
          partNumber: dto.partNumber?.trim() || null,
          compatibleModels: dto.compatibleModels?.trim() || null,
          trackingMode,
          description: dto.description?.trim() || null,
          active: dto.active ?? before?.active ?? true,
        };
        if (!data.name || !data.unit)
          throw new BadRequestException('名称和单位不能为空');
        const after = id
          ? await tx.sparePart.update({ where: { id }, data })
          : await tx.sparePart.create({ data });
        await writeActivity(
          tx,
          user,
          'spare_part',
          after.id,
          id ? 'UPDATE' : 'CREATE',
          before,
          after,
        );
        return after;
      });
    } catch (error) {
      databaseError(error);
    }
  }

  async removePart(user: AuthUser, id: string) {
    try {
      return await serializable(this.db, async (tx) => {
        const before = await tx.sparePart.findUnique({ where: { id } });
        if (!before) throw new NotFoundException('备件不存在');
        const [nonZeroBalances, opCount, moveCount, unitCount, fileCount] =
          await Promise.all([
            tx.stockBalance.count({
              where: { sparePartId: id, quantity: { gt: 0 } },
            }),
            tx.inventoryOperation.count({ where: { sparePartId: id } }),
            tx.stockMovement.count({ where: { sparePartId: id } }),
            tx.sparePartUnit.count({ where: { sparePartId: id } }),
            tx.businessAttachment.count({
              where: { kind: 'spare_part', entityId: id },
            }),
          ]);
        if (nonZeroBalances || opCount || moveCount || unitCount || fileCount) {
          throw new BadRequestException(
            '该备件已有库存、单件 SN、附件或操作流水记录，无法物理删除，请清空库存后停用',
          );
        }
        await tx.stockBalance.deleteMany({ where: { sparePartId: id } });
        await tx.sparePart.delete({ where: { id } });
        await writeActivity(tx, user, 'spare_part', id, 'DELETE', before, null);
        return { ok: true };
      });
    } catch (error) {
      databaseError(error);
    }
  }

  private normalizePartImportRow(row: PartImportRow) {
    const clean = (v?: string) => v?.trim() || undefined;
    const rawMode = clean(row.trackingMode);
    let trackingMode: string | undefined;
    if (rawMode) {
      const upper = rawMode.toUpperCase();
      if (
        upper === 'SERIALIZED' ||
        upper === 'SN' ||
        rawMode.includes('SN') ||
        rawMode.includes('单件') ||
        rawMode.includes('單件')
      ) {
        trackingMode = 'SERIALIZED';
      } else if (
        upper === 'BULK' ||
        rawMode.includes('数量') ||
        rawMode.includes('數量')
      ) {
        trackingMode = 'BULK';
      } else {
        trackingMode = rawMode;
      }
    }
    return {
      sku: clean(row.sku)?.toUpperCase(),
      name: clean(row.name) || '',
      warehouse: clean(row.warehouse),
      category: clean(row.category),
      manufacturer: clean(row.manufacturer),
      model: clean(row.model),
      bomPartNumber: clean(row.bomPartNumber),
      partNumber: clean(row.partNumber),
      compatibleModels: clean(row.compatibleModels),
      trackingMode,
      unit: clean(row.unit),
      minimumStock:
        row.minimumStock === undefined || row.minimumStock === null
          ? undefined
          : Number(row.minimumStock),
      active: typeof row.active === 'boolean' ? row.active : undefined,
      description: clean(row.description),
    };
  }

  private async planPartsImport(
    rows: PartImportRow[],
    db: any = this.db,
    defaultWarehouseId?: string,
  ) {
    const normalized = rows.map((r) => this.normalizePartImportRow(r));
    const orFilters: any[] = [];
    for (const r of normalized) {
      if (r.sku) orFilters.push({ sku: r.sku });
      if (r.bomPartNumber)
        orFilters.push({
          bomPartNumber: { equals: r.bomPartNumber, mode: 'insensitive' },
        });
      if (r.partNumber)
        orFilters.push({
          partNumber: { equals: r.partNumber, mode: 'insensitive' },
        });
      if (r.name)
        orFilters.push({
          name: { equals: r.name, mode: 'insensitive' },
        });
    }
    const [existingParts, categoryDicts, allWarehouses] = await Promise.all([
      orFilters.length
        ? db.sparePart.findMany({ where: { OR: orFilters } })
        : Promise.resolve([]),
      db.copDictionaryItem
        ? db.copDictionaryItem.findMany({
            where: { kind: 'category', active: true },
          })
        : Promise.resolve([]),
      db.warehouse ? db.warehouse.findMany() : Promise.resolve([]),
    ]);
    const warehouseById = new Map<string, any>();
    const warehouseByCode = new Map<string, any>();
    const warehouseByName = new Map<string, any>();
    for (const w of allWarehouses) {
      warehouseById.set(w.id, w);
      if (w.code) warehouseByCode.set(String(w.code).trim().toUpperCase(), w);
      if (w.name) warehouseByName.set(String(w.name).trim().toLowerCase(), w);
    }
    const batchWarehouse = defaultWarehouseId?.trim()
      ? warehouseById.get(defaultWarehouseId.trim())
      : undefined;
    const categoryTracking = new Map<string, SparePartTrackingMode>();
    for (const item of categoryDicts) {
      if (item.defaultTrackingMode) {
        categoryTracking.set(
          String(item.value).trim().toLowerCase(),
          item.defaultTrackingMode,
        );
      }
    }

    const seenSkus = new Set<string>();
    const seenBoms = new Set<string>();
    const matchedIds = new Set<string>();

    const initial = normalized.map((r, index) => {
      const warnings: string[] = [];
      const errors: string[] = [];
      if (!r.name) errors.push('备件名称不能为空');
      if (r.sku) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(r.sku)) {
          errors.push('备件编码格式不正确（仅允许字母、数字及 . _ / -）');
        } else if (/^SP-\d{6,9}$/.test(r.sku) && Number(r.sku.slice(3)) < 1) {
          errors.push('SP 流水号必须大于零');
        }
        if (seenSkus.has(r.sku)) errors.push('本批次备件编码重复');
        seenSkus.add(r.sku);
      }
      if (r.bomPartNumber) {
        const bomKey = r.bomPartNumber.toUpperCase();
        if (seenBoms.has(bomKey)) errors.push('本批次 BOM 物料号重复');
        seenBoms.add(bomKey);
      }
      if (
        r.trackingMode &&
        r.trackingMode !== 'BULK' &&
        r.trackingMode !== 'SERIALIZED'
      ) {
        errors.push('追踪模式仅支持 SERIALIZED（按单件 SN）或 BULK（按数量）');
      }
      if (
        r.minimumStock !== undefined &&
        (!Number.isInteger(r.minimumStock) || r.minimumStock < 0)
      ) {
        errors.push('最低库存必须为非负整数');
      }

      let candidates: any[] = [];
      if (r.sku) {
        candidates = existingParts.filter((p: any) => p.sku === r.sku);
      }
      if (!candidates.length && r.bomPartNumber) {
        const bomUpper = r.bomPartNumber.toUpperCase();
        candidates = existingParts.filter(
          (p: any) => p.bomPartNumber?.toUpperCase() === bomUpper,
        );
      }
      if (!candidates.length && r.partNumber) {
        const pnUpper = r.partNumber.toUpperCase();
        candidates = existingParts.filter(
          (p: any) => p.partNumber?.toUpperCase() === pnUpper,
        );
      }
      if (
        !candidates.length &&
        !r.sku &&
        !r.bomPartNumber &&
        !r.partNumber &&
        r.name
      ) {
        const nameLower = r.name.toLowerCase();
        const modelLower = (r.model || '').toLowerCase();
        candidates = existingParts.filter(
          (p: any) =>
            p.name.toLowerCase() === nameLower &&
            (p.model || '').toLowerCase() === modelLower,
        );
      }

      if (candidates.length > 1) {
        errors.push('匹配到多个现有备件，不能自动合并，请补充备件编码或核对重复项');
      }
      const existing = candidates.length === 1 ? candidates[0] : undefined;
      if (existing) {
        if (matchedIds.has(existing.id)) {
          errors.push('多条记录匹配同一现有备件，请先去重');
        }
        matchedIds.add(existing.id);
        if (r.sku && existing.sku !== r.sku) {
          errors.push('导入备件编码与现有备件编码冲突');
        }
      }

      let resolvedTrackingMode: SparePartTrackingMode;
      if (r.trackingMode === 'BULK' || r.trackingMode === 'SERIALIZED') {
        resolvedTrackingMode = r.trackingMode;
      } else if (existing) {
        resolvedTrackingMode = existing.trackingMode;
      } else if (
        r.category &&
        categoryTracking.has(r.category.toLowerCase())
      ) {
        resolvedTrackingMode = categoryTracking.get(r.category.toLowerCase())!;
      } else {
        resolvedTrackingMode = 'BULK';
      }

      let resolvedWarehouse: any;
      if (r.warehouse) {
        resolvedWarehouse =
          warehouseByCode.get(r.warehouse.toUpperCase()) ||
          warehouseByName.get(r.warehouse.toLowerCase()) ||
          warehouseById.get(r.warehouse);
        if (!resolvedWarehouse || !resolvedWarehouse.active) {
          errors.push(`所属仓库“${r.warehouse}”不存在或已停用`);
        }
      } else if (batchWarehouse) {
        if (!batchWarehouse.active) {
          errors.push('所选所属仓库已停用');
        } else {
          resolvedWarehouse = batchWarehouse;
        }
      } else if (existing?.warehouseId) {
        resolvedWarehouse = warehouseById.get(existing.warehouseId);
      } else {
        errors.push('请先选择所属仓库，或在表格中填写有效的所属仓库');
      }

      if (!existing && !r.sku) {
        warnings.push('留空备件编码，导入时自动生成 SP 编号');
      }
      if (!existing && !r.bomPartNumber && !r.partNumber) {
        warnings.push('未填写 BOM 物料号或原厂料号');
      }

      return {
        index,
        existing,
        row: r,
        resolvedWarehouse,
        resolvedTrackingMode,
        warnings,
        errors,
      };
    });

    const idsNeedingConstraintCheck = initial
      .filter(
        (i) =>
          i.existing &&
          ((i.row.trackingMode &&
            i.existing.trackingMode !== i.resolvedTrackingMode) ||
            i.row.active === false),
      )
      .map((i) => i.existing.id);

    const lockedForTracking = new Set<string>();
    const hasPositiveStock = new Set<string>();
    if (idsNeedingConstraintCheck.length) {
      const [balances, units] = await Promise.all([
        db.stockBalance.findMany({
          where: {
            sparePartId: { in: idsNeedingConstraintCheck },
            quantity: { gt: 0 },
          },
          select: { sparePartId: true },
        }),
        db.sparePartUnit.findMany({
          where: { sparePartId: { in: idsNeedingConstraintCheck } },
          select: { sparePartId: true },
        }),
      ]);
      for (const b of balances) {
        hasPositiveStock.add(b.sparePartId);
        lockedForTracking.add(b.sparePartId);
      }
      for (const u of units) {
        lockedForTracking.add(u.sparePartId);
      }
    }

    const plan = initial.map((item) => {
      const errors = [...item.errors];
      if (
        item.existing &&
        item.row.trackingMode &&
        item.existing.trackingMode !== item.resolvedTrackingMode &&
        lockedForTracking.has(item.existing.id)
      ) {
        errors.push('该备件已有库存或单件 SN 记录，不可切换追踪模式');
      }
      if (
        item.existing &&
        item.row.active === false &&
        hasPositiveStock.has(item.existing.id)
      ) {
        errors.push('该备件仍有库存，不可停用');
      }
      return {
        index: item.index,
        name: item.row.name,
        sku: item.existing?.sku || item.row.sku || null,
        warehouseId: item.resolvedWarehouse?.id ?? item.existing?.warehouseId ?? null,
        warehouseName: item.resolvedWarehouse?.name ?? null,
        bomPartNumber:
          item.row.bomPartNumber ?? item.existing?.bomPartNumber ?? null,
        partNumber: item.row.partNumber ?? item.existing?.partNumber ?? null,
        category: item.row.category ?? item.existing?.category ?? null,
        trackingMode: item.resolvedTrackingMode,
        action: errors.length ? 'error' : item.existing ? 'update' : 'create',
        warnings: item.warnings,
        errors,
        existingId: item.existing?.id || null,
        updatedAt: item.existing?.updatedAt?.toISOString?.() || null,
        row: item.row,
      };
    });

    const fingerprint = createHash('sha256')
      .update(JSON.stringify(plan))
      .digest('hex');

    return {
      fingerprint,
      items: plan,
      created: plan.filter((p) => p.action === 'create').length,
      updated: plan.filter((p) => p.action === 'update').length,
      errors: plan.filter((p) => p.errors.length).length,
    };
  }

  previewPartsImport(input: PartImportInput) {
    return this.planPartsImport(input.rows, this.db, input.warehouseId);
  }

  async commitPartsImport(user: AuthUser, input: PartImportInput) {
    if (!input.fingerprint || !input.idempotencyKey) {
      throw new BadRequestException('必须先预览并提供幂等键');
    }
    const idempotencyKey = input.idempotencyKey;
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify({
          actorId: user.id,
          warehouseId: input.warehouseId?.trim() || null,
          rows: input.rows.map((r) => this.normalizePartImportRow(r)),
          fingerprint: input.fingerprint,
        }),
      )
      .digest('hex');
    const replay = (record: any) => {
      if (record.requestHash !== requestHash) {
        throw new ConflictException('导入幂等键已用于其他请求');
      }
      return record.result;
    };
    const existingBatch = await this.db.sparePartImportBatch.findUnique({
      where: { id: idempotencyKey },
    });
    if (existingBatch) return replay(existingBatch);

    try {
      return await serializable(this.db, async (tx) => {
        const previous = await tx.sparePartImportBatch.findUnique({
          where: { id: idempotencyKey },
        });
        if (previous) return replay(previous);

        const plan = await this.planPartsImport(
          input.rows,
          tx,
          input.warehouseId,
        );
        if (plan.fingerprint !== input.fingerprint) {
          throw new ConflictException('数据在预览后发生变化，请重新预览');
        }
        if (plan.errors) {
          throw new BadRequestException('预览存在错误，请修正后再导入');
        }

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(73020261013::bigint)`;

        const importedItems: {
          id: string;
          sku: string;
          name: string;
          bomPartNumber: string | null;
          partNumber: string | null;
          action: 'create' | 'update';
        }[] = [];

        for (const item of plan.items) {
          const r = item.row;
          const before = item.existingId
            ? await tx.sparePart.findUnique({ where: { id: item.existingId } })
            : null;
          let sku = before?.sku || r.sku;
          if (!sku) {
            const seqRows = await tx.$queryRaw<
              { number: bigint }[]
            >`SELECT nextval('spare_part_number_sequence') AS number`;
            sku = 'SP-' + String(seqRows[0].number).padStart(6, '0');
          } else if (!before && /^SP-\d{6,9}$/.test(sku)) {
            const number = Number(sku.slice(3));
            if (number >= 1) {
              await tx.$executeRaw`SELECT setval('spare_part_number_sequence', GREATEST((SELECT last_value FROM spare_part_number_sequence), ${number}::bigint), true)`;
            }
          }

          const data = {
            sku,
            name: r.name,
            warehouseId: item.warehouseId ?? before?.warehouseId ?? null,
            category: r.category ?? before?.category ?? null,
            manufacturer: r.manufacturer ?? before?.manufacturer ?? null,
            model: r.model ?? before?.model ?? null,
            bomPartNumber: r.bomPartNumber ?? before?.bomPartNumber ?? null,
            partNumber: r.partNumber ?? before?.partNumber ?? null,
            compatibleModels:
              r.compatibleModels ?? before?.compatibleModels ?? null,
            trackingMode: item.trackingMode,
            unit: r.unit ?? before?.unit ?? '件',
            minimumStock: r.minimumStock ?? before?.minimumStock ?? 0,
            description: r.description ?? before?.description ?? null,
            active: r.active ?? before?.active ?? true,
          };

          const after = before
            ? await tx.sparePart.update({ where: { id: before.id }, data })
            : await tx.sparePart.create({ data });

          await writeActivity(
            tx,
            user,
            'spare_part',
            after.id,
            before ? 'IMPORT_UPDATE' : 'IMPORT_CREATE',
            before,
            after,
          );

          importedItems.push({
            id: after.id,
            sku: after.sku,
            name: after.name,
            bomPartNumber: after.bomPartNumber,
            partNumber: after.partNumber,
            action: before ? 'update' : 'create',
          });
        }

        const result = {
          created: plan.created,
          updated: plan.updated,
          items: importedItems,
        };

        await tx.sparePartImportBatch.create({
          data: {
            id: idempotencyKey,
            actorId: user.id,
            actorName: user.name,
            requestHash,
            result,
          },
        });

        return result;
      });
    } catch (error: any) {
      if (error.code === 'P2002') {
        const committed = await this.db.sparePartImportBatch.findUnique({
          where: { id: idempotencyKey },
        });
        if (committed) return replay(committed);
        throw new ConflictException('备件在导入期间发生变化，请重新预览');
      }
      throw error;
    }
  }

  warehouses() {
    return this.db.warehouse.findMany({
      include: { department: true },
      orderBy: { code: 'asc' },
    });
  }

  async saveWarehouse(user: AuthUser, dto: WarehouseInput, id?: string) {
    try {
      return await serializable(this.db, async (tx) => {
        const before = id
          ? await tx.warehouse.findUnique({ where: { id } })
          : null;
        if (id && !before) throw new NotFoundException('仓库不存在');
        if (
          id &&
          dto.active === false &&
          (await tx.stockBalance.count({
            where: { warehouseId: id, quantity: { gt: 0 } },
          }))
        )
          throw new BadRequestException('仓库还有库存，不能停用');
        if (
          dto.departmentId &&
          !(await tx.department.findFirst({
            where: { id: dto.departmentId, active: true },
          }))
        )
          throw new BadRequestException('部门不存在或已停用');
        const data = {
          code: dto.code.trim().toUpperCase(),
          name: dto.name.trim(),
          location: dto.location?.trim() || null,
          departmentId: dto.departmentId || null,
          active: dto.active ?? true,
        };
        if (!data.name) throw new BadRequestException('仓库名称不能为空');
        const after = id
          ? await tx.warehouse.update({ where: { id }, data })
          : await tx.warehouse.create({ data });
        await writeActivity(
          tx,
          user,
          'warehouse',
          after.id,
          id ? 'UPDATE' : 'CREATE',
          before,
          after,
        );
        return after;
      });
    } catch (error) {
      databaseError(error);
    }
  }

  async removeWarehouse(user: AuthUser, id: string) {
    try {
      return await serializable(this.db, async (tx) => {
        const before = await tx.warehouse.findUnique({ where: { id } });
        if (!before) throw new NotFoundException('仓库不存在');
        const [partCount, balanceCount, moveCount, unitCount] =
          await Promise.all([
            tx.sparePart.count({ where: { warehouseId: id } }),
            tx.stockBalance.count({
              where: { warehouseId: id, quantity: { gt: 0 } },
            }),
            tx.stockMovement.count({ where: { warehouseId: id } }),
            tx.sparePartUnit.count({ where: { warehouseId: id } }),
          ]);
        if (partCount || balanceCount || moveCount || unitCount) {
          throw new BadRequestException(
            '该仓库已有归属备件、库存余额、单件 SN 或流水记录，无法删除，请先清空/迁移或停用',
          );
        }
        await tx.stockBalance.deleteMany({ where: { warehouseId: id } });
        await tx.warehouse.delete({ where: { id } });
        await writeActivity(tx, user, 'warehouse', id, 'DELETE', before, null);
        return { ok: true };
      });
    } catch (error) {
      databaseError(error);
    }
  }

  /**
   * 直接登记从 IDC 设备拆下的故障件进入待 RMA / RMA 中队列（不增加正常可用库存）。
   * 适用于原机自带配件损坏、未从备件库领用好件直接寄修的场景。
   */
  async registerFaultyUnit(user: AuthUser, dto: RegisterFaultyUnitInput) {
    if (dto.ticketId) await this.platform.ticket(user, dto.ticketId);
    const serialNumber = dto.serialNumber.trim();
    if (!serialNumber) throw new BadRequestException('故障件序列号 SN 不能为空');
    const targetStatus: SparePartUnitStatus =
      dto.status === 'RMA_OUT' ? 'RMA_OUT' : 'FAULTY';
    try {
      const unit = await serializable(this.db, async (tx) => {
        const part = await tx.sparePart.findUnique({
          where: { id: dto.sparePartId },
        });
        if (!part) throw new NotFoundException('备件不存在');

        const warehouseId = dto.warehouseId?.trim() || part.warehouseId || null;
        if (warehouseId) {
          const wh = await tx.warehouse.findUnique({
            where: { id: warehouseId },
          });
          if (!wh) throw new BadRequestException('归属仓库不存在');
        }

        let datacenterId = dto.datacenterId?.trim() || null;
        let assetId = dto.assetId?.trim() || null;
        if (assetId) {
          const asset = await tx.asset.findUnique({ where: { id: assetId } });
          if (!asset) throw new BadRequestException('关联设备不存在');
          if (!datacenterId && asset.datacenterId) {
            datacenterId = asset.datacenterId;
          }
        }
        if (datacenterId) {
          const dc = await tx.datacenter.findUnique({
            where: { id: datacenterId },
          });
          if (!dc) throw new BadRequestException('站点不存在');
        }

        const existing = await tx.sparePartUnit.findUnique({
          where: { serialNumber },
        });
        const commonData = {
          status: targetStatus,
          warehouseId,
          datacenterId,
          assetId,
          ticketId: dto.ticketId?.trim() || null,
          slotLocation: dto.slotLocation?.trim() || null,
          rmaNumber:
            targetStatus === 'RMA_OUT' ? dto.rmaNumber?.trim() || null : null,
          rmaVendor:
            targetStatus === 'RMA_OUT'
              ? dto.rmaVendor?.trim() || part.manufacturer || null
              : null,
          notes: dto.notes?.trim() || null,
        };

        let saved: any;
        if (existing) {
          if (existing.status === 'IN_STOCK') {
            throw new BadRequestException(
              `序列号 ${serialNumber} 当前在正常可用库存中，如需更换出库请在「出入库流水」操作`,
            );
          }
          if (existing.sparePartId !== part.id) {
            throw new ConflictException(
              `序列号 ${serialNumber} 已登记在其他备件下，请核对`,
            );
          }
          if (existing.status !== 'INSTALLED') {
            throw new ConflictException(
              `序列号 ${serialNumber} 已在故障/RMA 追踪列表中（当前状态：${existing.status}）`,
            );
          }
          saved = await tx.sparePartUnit.update({
            where: { id: existing.id },
            data: commonData,
            include: unitInclude,
          });
        } else {
          saved = await tx.sparePartUnit.create({
            data: {
              sparePartId: part.id,
              serialNumber,
              ...commonData,
            },
            include: unitInclude,
          });
        }

        await writeActivity(
          tx,
          user,
          'spare_part',
          part.id,
          'FAULTY_REGISTERED',
          existing,
          saved,
        );
        return saved;
      });
      return this.visibleUnit(user, unit);
    } catch (error) {
      databaseError(error);
    }
  }

  private visibleTicketField(user: AuthUser, ticket: any) {
    const visible =
      ticket &&
      user.permissions.includes('ticket:read') &&
      canViewTicket(user, ticket);
    return {
      ticketId: visible ? ticket.id : null,
      ticket: visible
        ? { id: ticket.id, ticketNo: ticket.ticketNo, title: ticket.title }
        : null,
    };
  }

  private visibleOperation(user: AuthUser, operation: any) {
    return {
      ...operation,
      ...this.visibleTicketField(user, operation.ticket),
      requestHash: undefined,
      idempotencyKey: undefined,
    };
  }

  private visibleUnit(user: AuthUser, unit: any) {
    return {
      ...unit,
      ...this.visibleTicketField(user, unit.ticket),
    };
  }

  private where(q: InventoryQuery): Prisma.InventoryOperationWhereInput {
    const search = q.search?.trim();
    return {
      sparePartId: q.sparePartId || undefined,
      assetId: q.assetId || undefined,
      ticketId: q.ticketId || undefined,
      datacenterId: q.datacenterId || undefined,
      type: q.type ? (q.type as InventoryOperationType) : undefined,
      ...(q.warehouseId
        ? { movements: { some: { warehouseId: q.warehouseId } } }
        : {}),
      ...(search
        ? {
            OR: [
              { reason: { contains: search, mode: 'insensitive' } },
              {
                returnedFaultySerial: { contains: search, mode: 'insensitive' },
              },
              { rmaTicketNo: { contains: search, mode: 'insensitive' } },
              { sparePart: { sku: { contains: search, mode: 'insensitive' } } },
              {
                sparePart: { name: { contains: search, mode: 'insensitive' } },
              },
            ],
          }
        : {}),
    };
  }

  async operations(user: AuthUser, q: InventoryQuery) {
    // Filtering by an inaccessible ticket must not become a lookup side channel.
    if (q.ticketId) await this.platform.ticket(user, q.ticketId);
    const where = this.where(q);
    const [items, total] = await Promise.all([
      this.db.inventoryOperation.findMany({
        where,
        include: operationInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.db.inventoryOperation.count({ where }),
    ]);
    return {
      items: items.map((op) => this.visibleOperation(user, op)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async balances(q: InventoryQuery) {
    const where: Prisma.StockBalanceWhereInput = {
      warehouseId: q.warehouseId || undefined,
      sparePartId: q.sparePartId || undefined,
      ...(q.search?.trim()
        ? {
            sparePart: {
              OR: [
                { sku: { contains: q.search.trim(), mode: 'insensitive' } },
                { name: { contains: q.search.trim(), mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.db.stockBalance.findMany({
        where,
        include: { warehouse: true, sparePart: true },
        orderBy: [{ warehouseId: 'asc' }, { sparePartId: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.db.stockBalance.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  async units(user: AuthUser, q: SparePartUnitQuery) {
    if (q.ticketId) await this.platform.ticket(user, q.ticketId);
    const search = q.search?.trim();
    const where: Prisma.SparePartUnitWhereInput = {
      sparePartId: q.sparePartId || undefined,
      warehouseId: q.warehouseId || undefined,
      datacenterId: q.datacenterId || undefined,
      assetId: q.assetId || undefined,
      ticketId: q.ticketId || undefined,
      status: q.status ? (q.status as SparePartUnitStatus) : undefined,
      ...(search
        ? {
            OR: [
              { serialNumber: { contains: search, mode: 'insensitive' } },
              { rmaNumber: { contains: search, mode: 'insensitive' } },
              { rmaVendor: { contains: search, mode: 'insensitive' } },
              { slotLocation: { contains: search, mode: 'insensitive' } },
              { replacedBySerial: { contains: search, mode: 'insensitive' } },
              { sparePart: { sku: { contains: search, mode: 'insensitive' } } },
              {
                sparePart: { name: { contains: search, mode: 'insensitive' } },
              },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.db.sparePartUnit.findMany({
        where,
        include: unitInclude,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.db.sparePartUnit.count({ where }),
    ]);
    return {
      items: items.map((u) => this.visibleUnit(user, u)),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  private normalizeSerials(values?: string[]): string[] {
    if (!values?.length) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of values) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      const key = cleaned.toUpperCase();
      if (seen.has(key)) {
        throw new BadRequestException(`存在重复的序列号（SN）：${cleaned}`);
      }
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }

  private normalizeIds(values?: string[]): string[] {
    if (!values?.length) return [];
    const out = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
    return out;
  }

  async post(user: AuthUser, dto: InventoryInput) {
    if (
      dto.type !== 'ISSUE' &&
      dto.type !== 'RETURN' &&
      !user.permissions.includes('inventory:manage')
    ) {
      throw new ForbiddenException(
        '缺少权限: inventory:manage（仅仓库管理员可执行入库、调拨、盘点与冲销）',
      );
    }
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('必须填写业务原因');
    const serialNumbers = this.normalizeSerials(dto.serialNumbers);
    const unitIds = this.normalizeIds(dto.unitIds);
    const returnedFaultySerial = dto.returnedFaultySerial?.trim() || null;
    const slotLocation = dto.slotLocation?.trim() || null;
    const notes = dto.notes?.trim() || null;

    // Canonical normalized payload makes idempotency stable regardless of object key order.
    const request = {
      actorId: user.id,
      type: dto.type,
      sparePartId: dto.sparePartId || null,
      warehouseId: dto.warehouseId || null,
      destinationWarehouseId: dto.destinationWarehouseId || null,
      datacenterId: dto.datacenterId || null,
      quantity: dto.quantity ?? null,
      reason,
      ticketId: dto.ticketId || null,
      assetId: dto.assetId || null,
      reversesId: dto.reversesId || null,
      serialNumbers,
      unitIds,
      slotLocation,
      returnedFaultySerial,
      purchaseDate: dto.purchaseDate || null,
      warrantyUntil: dto.warrantyUntil || null,
      notes,
    };
    const hash = createHash('sha256')
      .update(JSON.stringify(request))
      .digest('hex');
    const replay = (op: any) => {
      if (op.requestHash !== hash)
        throw new ConflictException('幂等键已用于其他请求');
      return this.visibleOperation(user, op);
    };
    const existing = await this.db.inventoryOperation.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: operationInclude,
    });
    if (existing) return replay(existing);
    try {
      const operation = await serializable(this.db, async (tx) => {
        const repeated = await tx.inventoryOperation.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: operationInclude,
        });
        if (repeated) {
          if (repeated.requestHash !== hash)
            throw new ConflictException('幂等键已用于其他请求');
          return repeated;
        }
        const original =
          dto.type === 'REVERSAL' && dto.reversesId
            ? await tx.inventoryOperation.findUnique({
                where: { id: dto.reversesId },
                include: { movements: true, reversedBy: true },
              })
            : null;
        if (
          dto.type === 'REVERSAL' &&
          (!original || original.type === 'REVERSAL' || original.reversedBy)
        )
          throw new BadRequestException(
            '原操作不存在或已被冲销，冲销单不能再次冲销',
          );
        if (dto.type !== 'REVERSAL' && dto.reversesId)
          throw new BadRequestException('仅冲销操作可指定原操作');

        const sparePartId = original?.sparePartId || dto.sparePartId;
        const part = sparePartId
          ? await tx.sparePart.findUnique({ where: { id: sparePartId } })
          : null;
        if (!part || !part.active)
          throw new BadRequestException('备件不存在或已停用');

        const ticketId = original?.ticketId || dto.ticketId || null;
        const assetId = original?.assetId || dto.assetId || null;
        const ticket =
          ticketId && !original
            ? await this.platform.ticket(user, ticketId, tx)
            : null;
        const asset = assetId
          ? await tx.asset.findUnique({ where: { id: assetId } })
          : null;
        if (assetId) {
          if (!asset || (dto.type === 'ISSUE' && asset.status === 'RETIRED'))
            throw new BadRequestException('资产不存在，或退役资产不能领用备件');
        }

        const datacenterId =
          original?.datacenterId ||
          dto.datacenterId ||
          asset?.datacenterId ||
          ticket?.datacenterId ||
          null;
        if (datacenterId) {
          const dc = await tx.datacenter.findUnique({
            where: { id: datacenterId },
          });
          if (!dc) throw new BadRequestException('目标站点/机房不存在');
        }

        const isSerialized = part.trackingMode === 'SERIALIZED';
        let effectiveQuantity = dto.quantity;
        let operatedUnitIds: string[] = [];
        let singleIssuedSerial: string | null = null;

        if (!original && isSerialized) {
          if (dto.type === 'ADJUST') {
            throw new BadRequestException(
              '按 SN 追踪的备件不支持直接盘点改数，请使用入库、出库、退库或单件 RMA 操作',
            );
          }
          if (dto.type === 'RECEIVE') {
            if (!serialNumbers.length) {
              throw new BadRequestException(
                '按 SN 追踪的备件入库必须填写至少一个序列号（SN）',
              );
            }
            if (
              effectiveQuantity != null &&
              effectiveQuantity !== serialNumbers.length
            ) {
              throw new BadRequestException(
                '入库数量必须与填写的序列号（SN）数量一致',
              );
            }
            effectiveQuantity = serialNumbers.length;
          } else {
            if (!unitIds.length) {
              throw new BadRequestException(
                '按 SN 追踪的备件操作必须选择具体的单件 SN',
              );
            }
            if (effectiveQuantity != null && effectiveQuantity !== unitIds.length) {
              throw new BadRequestException('数量必须与所选单件 SN 数量一致');
            }
            effectiveQuantity = unitIds.length;
          }
        }

        let changes: { warehouseId: string; delta: number }[] = [];
        if (original) {
          changes = original.movements.map((m) => ({
            warehouseId: m.warehouseId,
            delta: -m.delta,
          }));
        } else {
          if (!dto.warehouseId || !Number.isInteger(effectiveQuantity))
            throw new BadRequestException('必须指定仓库和整数数量');
          const quantity = effectiveQuantity!;
          if (dto.type !== 'ADJUST' && quantity < 1)
            throw new BadRequestException('数量必须大于零');
          if (dto.type === 'TRANSFER') {
            if (
              !dto.destinationWarehouseId ||
              dto.destinationWarehouseId === dto.warehouseId
            )
              throw new BadRequestException('调拨需指定不同的目标仓库');
            changes = [
              { warehouseId: dto.warehouseId, delta: -quantity },
              { warehouseId: dto.destinationWarehouseId, delta: quantity },
            ];
          } else if (dto.type === 'ADJUST') {
            const before = await tx.stockBalance.findUnique({
              where: {
                warehouseId_sparePartId: {
                  warehouseId: dto.warehouseId,
                  sparePartId: part.id,
                },
              },
            });
            const delta = quantity - (before?.quantity ?? 0);
            if (!delta)
              throw new BadRequestException('盘点数量与账面一致，无需调整');
            changes = [{ warehouseId: dto.warehouseId, delta }];
          } else {
            changes = [
              {
                warehouseId: dto.warehouseId,
                delta: dto.type === 'ISSUE' ? -quantity : quantity,
              },
            ];
          }
        }

        // Validate warehouses & mutate units inside the same serializable transaction.
        changes.sort((a, b) => a.warehouseId.localeCompare(b.warehouseId));
        for (const change of changes) {
          if (
            !(await tx.warehouse.findFirst({
              where: { id: change.warehouseId, active: true },
            }))
          )
            throw new BadRequestException('仓库不存在或已停用');
        }

        if (original && original.unitIds.length > 0) {
          const origUnits = await tx.sparePartUnit.findMany({
            where: { id: { in: original.unitIds } },
          });
          if (origUnits.length !== original.unitIds.length) {
            throw new BadRequestException('原单关联的部分单件 SN 已不存在，无法冲销');
          }
          if (original.type === 'RECEIVE') {
            const recvWh = original.movements[0]?.warehouseId;
            if (
              origUnits.some(
                (u) => u.status !== 'IN_STOCK' || u.warehouseId !== recvWh,
              )
            ) {
              throw new BadRequestException(
                '原入库单的部分单件 SN 已被领用或调拨，无法冲销',
              );
            }
            await tx.sparePartUnit.deleteMany({
              where: { id: { in: original.unitIds } },
            });
          } else if (original.type === 'ISSUE') {
            const issueWh = original.movements[0]?.warehouseId;
            if (origUnits.some((u) => u.status !== 'INSTALLED')) {
              throw new BadRequestException(
                '原出库单的部分单件 SN 状态已变更（如进入 RMA），无法冲销',
              );
            }
            await tx.sparePartUnit.updateMany({
              where: { id: { in: original.unitIds } },
              data: {
                status: 'IN_STOCK',
                warehouseId: issueWh,
                datacenterId: null,
                assetId: null,
                ticketId: null,
                slotLocation: null,
              },
            });
          } else if (original.type === 'TRANSFER') {
            const srcWh = original.movements.find((m) => m.delta < 0)?.warehouseId;
            const dstWh = original.movements.find((m) => m.delta > 0)?.warehouseId;
            if (
              origUnits.some(
                (u) => u.status !== 'IN_STOCK' || u.warehouseId !== dstWh,
              )
            ) {
              throw new BadRequestException(
                '原调拨单的部分单件 SN 状态已变化，无法冲销',
              );
            }
            await tx.sparePartUnit.updateMany({
              where: { id: { in: original.unitIds } },
              data: { warehouseId: srcWh },
            });
          } else {
            throw new BadRequestException(
              '按 SN 追踪的退库单不支持直接冲销，请使用出库或单件状态调整',
            );
          }
          operatedUnitIds = [...original.unitIds];
        } else if (!original && isSerialized) {
          if (dto.type === 'RECEIVE') {
            const existingUnits = await tx.sparePartUnit.findMany({
              where: { serialNumber: { in: serialNumbers } },
              select: { serialNumber: true },
            });
            if (existingUnits.length) {
              throw new ConflictException(
                `以下序列号（SN）已存在：${existingUnits.map((u) => u.serialNumber).join(', ')}`,
              );
            }
            const createdUnits = await Promise.all(
              serialNumbers.map((sn) =>
                tx.sparePartUnit.create({
                  data: {
                    sparePartId: part.id,
                    serialNumber: sn,
                    status: 'IN_STOCK',
                    warehouseId: dto.warehouseId!,
                    purchaseDate: dto.purchaseDate
                      ? new Date(dto.purchaseDate)
                      : null,
                    warrantyUntil: dto.warrantyUntil
                      ? new Date(dto.warrantyUntil)
                      : null,
                    notes,
                  },
                }),
              ),
            );
            operatedUnitIds = createdUnits.map((u) => u.id);
          } else {
            const selected = await tx.sparePartUnit.findMany({
              where: { id: { in: unitIds } },
            });
            if (selected.length !== unitIds.length) {
              throw new BadRequestException('部分所选单件 SN 不存在');
            }
            if (selected.some((u) => u.sparePartId !== part.id)) {
              throw new BadRequestException('所选单件 SN 与当前备件 SKU 不匹配');
            }
            if (dto.type === 'ISSUE') {
              if (
                selected.some(
                  (u) =>
                    u.status !== 'IN_STOCK' || u.warehouseId !== dto.warehouseId,
                )
              ) {
                throw new BadRequestException(
                  '所选单件 SN 必须在指定仓库中且为在库可用状态',
                );
              }
              await tx.sparePartUnit.updateMany({
                where: { id: { in: unitIds } },
                data: {
                  status: 'INSTALLED',
                  warehouseId: null,
                  datacenterId,
                  assetId,
                  ticketId,
                  slotLocation,
                  ...(notes ? { notes } : {}),
                },
              });
              if (selected.length === 1) {
                singleIssuedSerial = selected[0].serialNumber;
              }
            } else if (dto.type === 'TRANSFER') {
              if (
                selected.some(
                  (u) =>
                    u.status !== 'IN_STOCK' || u.warehouseId !== dto.warehouseId,
                )
              ) {
                throw new BadRequestException(
                  '调拨的单件 SN 必须在源仓库中且为在库可用状态',
                );
              }
              await tx.sparePartUnit.updateMany({
                where: { id: { in: unitIds } },
                data: { warehouseId: dto.destinationWarehouseId! },
              });
            } else if (dto.type === 'RETURN') {
              if (
                selected.some(
                  (u) =>
                    !['INSTALLED', 'FAULTY', 'RMA_OUT'].includes(u.status),
                )
              ) {
                throw new BadRequestException(
                  '仅已装机、故障待修或返厂中的单件 SN 可办理良件退回入库',
                );
              }
              await tx.sparePartUnit.updateMany({
                where: { id: { in: unitIds } },
                data: {
                  status: 'IN_STOCK',
                  warehouseId: dto.warehouseId!,
                  datacenterId: null,
                  assetId: null,
                  slotLocation: null,
                  rmaNumber: null,
                  rmaVendor: null,
                  ...(notes ? { notes } : {}),
                },
              });
            }
            operatedUnitIds = unitIds;
          }
        }

        // 以好换坏（Swap）：登记拆回的故障件 SN 进入 FAULTY 待 RMA 队列（不增加可用良件库存）
        if (!original && dto.type === 'ISSUE' && returnedFaultySerial) {
          const existingFaulty = await tx.sparePartUnit.findUnique({
            where: { serialNumber: returnedFaultySerial },
          });
          if (existingFaulty) {
            if (existingFaulty.status === 'IN_STOCK') {
              throw new BadRequestException(
                `拆回故障件 SN（${returnedFaultySerial}）当前在可用良件库中，请核对序列号`,
              );
            }
            if (existingFaulty.sparePartId !== part.id) {
              throw new BadRequestException(
                `拆回故障件 SN（${returnedFaultySerial}）属于其他备件 SKU，请核对`,
              );
            }
            await tx.sparePartUnit.update({
              where: { id: existingFaulty.id },
              data: {
                status: 'FAULTY',
                warehouseId: dto.warehouseId!,
                datacenterId,
                assetId,
                ticketId,
                slotLocation,
                replacedBySerial: singleIssuedSerial,
                notes: notes || reason,
              },
            });
          } else {
            await tx.sparePartUnit.create({
              data: {
                sparePartId: part.id,
                serialNumber: returnedFaultySerial,
                status: 'FAULTY',
                warehouseId: dto.warehouseId!,
                datacenterId,
                assetId,
                ticketId,
                slotLocation,
                replacedBySerial: singleIssuedSerial,
                notes: notes || reason,
              },
            });
          }
        }

        const created = await tx.inventoryOperation.create({
          data: {
            type: dto.type as InventoryOperationType,
            sparePartId: part.id,
            actorId: user.id,
            actorName: user.name,
            idempotencyKey: dto.idempotencyKey,
            requestHash: hash,
            reason,
            datacenterId,
            ticketId,
            assetId,
            reversesId: original?.id,
            unitIds: operatedUnitIds,
            returnedFaultySerial,
          },
        });
        for (const change of changes) {
          const key = { warehouseId: change.warehouseId, sparePartId: part.id };
          const balance = await tx.stockBalance.upsert({
            where: { warehouseId_sparePartId: key },
            update: {},
            create: key,
          });
          const after = balance.quantity + change.delta;
          if (after < 0) throw new ConflictException('库存不足，操作未提交');
          if (after > 2000000000)
            throw new BadRequestException('库存数量超过支持范围');
          const changed = await tx.stockBalance.updateMany({
            where: { ...key, quantity: balance.quantity },
            data: { quantity: after },
          });
          if (changed.count !== 1)
            throw new ConflictException('库存已变化，请重试');
          await tx.stockMovement.create({
            data: {
              operationId: created.id,
              ...key,
              delta: change.delta,
              before: balance.quantity,
              after,
            },
          });
        }
        await writeActivity(
          tx,
          user,
          'inventory_operation',
          created.id,
          'POST',
          undefined,
          {
            type: created.type,
            sparePartId: part.id,
            datacenterId,
            changes,
            unitIds: operatedUnitIds,
            returnedFaultySerial,
            reason,
          },
        );
        await writeActivity(
          tx,
          user,
          'spare_part',
          part.id,
          'STOCK_' + dto.type,
          undefined,
          {
            operationId: created.id,
            datacenterId,
            changes,
            unitIds: operatedUnitIds,
            returnedFaultySerial,
            reason,
          },
        );
        return tx.inventoryOperation.findUniqueOrThrow({
          where: { id: created.id },
          include: operationInclude,
        });
      });
      return this.visibleOperation(user, operation);
    } catch (error: any) {
      if (error.code === 'P2002') {
        const committed = await this.db.inventoryOperation.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: operationInclude,
        });
        if (committed) return replay(committed);
        throw new ConflictException(
          '原操作已被冲销、序列号重复或并发操作冲突，请刷新后重试',
        );
      }
      databaseError(error);
    }
  }

  async rmaUnit(user: AuthUser, id: string, dto: SparePartUnitRmaInput) {
    try {
      const updated = await serializable(this.db, async (tx) => {
        const unit = await tx.sparePartUnit.findUnique({
          where: { id },
          include: { sparePart: true },
        });
        if (!unit) throw new NotFoundException('单件 SN 记录不存在');
        const notes = dto.notes?.trim() || unit.notes;

        if (dto.action === 'MARK_FAULTY') {
          if (unit.status !== 'INSTALLED') {
            throw new BadRequestException('仅已装机状态的单件可标记为故障待修');
          }
          if (dto.warehouseId) {
            const wh = await tx.warehouse.findFirst({
              where: { id: dto.warehouseId, active: true },
            });
            if (!wh) throw new BadRequestException('仓库不存在或已停用');
          }
          const after = await tx.sparePartUnit.update({
            where: { id },
            data: {
              status: 'FAULTY',
              warehouseId: dto.warehouseId ?? unit.warehouseId,
              notes,
            },
            include: unitInclude,
          });
          await writeActivity(tx, user, 'spare_part', unit.sparePartId, 'RMA_MARK_FAULTY', unit, after);
          return after;
        }

        if (dto.action === 'START_RMA') {
          if (unit.status !== 'FAULTY') {
            throw new BadRequestException('仅故障待修状态的单件可发起原厂 RMA');
          }
          const after = await tx.sparePartUnit.update({
            where: { id },
            data: {
              status: 'RMA_OUT',
              rmaNumber: dto.rmaNumber?.trim() || null,
              rmaVendor: dto.rmaVendor?.trim() || unit.sparePart.manufacturer || null,
              notes,
            },
            include: unitInclude,
          });
          await writeActivity(tx, user, 'spare_part', unit.sparePartId, 'RMA_START', unit, after);
          return after;
        }

        if (dto.action === 'SCRAP') {
          if (!['FAULTY', 'RMA_OUT'].includes(unit.status)) {
            throw new BadRequestException('仅故障待修或返厂中的单件可报废');
          }
          const after = await tx.sparePartUnit.update({
            where: { id },
            data: {
              status: 'SCRAPPED',
              warehouseId: null,
              notes,
            },
            include: unitInclude,
          });
          await writeActivity(tx, user, 'spare_part', unit.sparePartId, 'RMA_SCRAP', unit, after);
          return after;
        }

        // RECEIVE_REPLACEMENT: 原厂返修/换新回良件，原子写回可用备件库 +1 账本流水
        if (unit.status !== 'RMA_OUT' && unit.status !== 'FAULTY') {
          throw new BadRequestException('仅故障待修或返厂中的单件可办理原厂换回入库');
        }
        const targetWarehouseId = dto.warehouseId || unit.warehouseId;
        if (!targetWarehouseId) {
          throw new BadRequestException('原厂换回良件入库必须指定目标备件库');
        }
        const wh = await tx.warehouse.findFirst({
          where: { id: targetWarehouseId, active: true },
        });
        if (!wh) throw new BadRequestException('目标备件库不存在或已停用');

        const replacementSerial =
          dto.replacementSerial?.trim() || unit.serialNumber;
        const warrantyUntil = dto.warrantyUntil
          ? new Date(dto.warrantyUntil)
          : unit.warrantyUntil;
        let receivedUnitId: string;

        if (replacementSerial === unit.serialNumber) {
          const restored = await tx.sparePartUnit.update({
            where: { id: unit.id },
            data: {
              status: 'IN_STOCK',
              warehouseId: targetWarehouseId,
              datacenterId: null,
              assetId: null,
              slotLocation: null,
              warrantyUntil,
              notes: notes || `RMA 返修返回（原 SN）`,
            },
          });
          receivedUnitId = restored.id;
        } else {
          const dup = await tx.sparePartUnit.findUnique({
            where: { serialNumber: replacementSerial },
          });
          if (dup) {
            throw new ConflictException(
              `原厂换回的新 SN（${replacementSerial}）已存在`,
            );
          }
          await tx.sparePartUnit.update({
            where: { id: unit.id },
            data: {
              status: 'SCRAPPED',
              warehouseId: null,
              replacedBySerial: replacementSerial,
              notes: notes || `已由原厂换回新件 ${replacementSerial}`,
            },
          });
          const createdReplacement = await tx.sparePartUnit.create({
            data: {
              sparePartId: unit.sparePartId,
              serialNumber: replacementSerial,
              status: 'IN_STOCK',
              warehouseId: targetWarehouseId,
              purchaseDate: unit.purchaseDate,
              warrantyUntil,
              notes:
                notes ||
                `原厂 RMA 换回良件（原故障件 SN：${unit.serialNumber}${unit.rmaNumber ? '，RMA：' + unit.rmaNumber : ''}）`,
            },
          });
          receivedUnitId = createdReplacement.id;
        }

        const opKey =
          dto.idempotencyKey || 'rma_' + randomBytes(12).toString('hex');
        const reason = `RMA 换回良件入库（原故障件 ${unit.serialNumber} → ${replacementSerial}${unit.rmaNumber ? '，RMA：' + unit.rmaNumber : ''}）`;
        const hash = createHash('sha256')
          .update(
            JSON.stringify({
              actorId: user.id,
              unitId: unit.id,
              replacementSerial,
              targetWarehouseId,
            }),
          )
          .digest('hex');

        const op = await tx.inventoryOperation.create({
          data: {
            type: 'RECEIVE',
            sparePartId: unit.sparePartId,
            actorId: user.id,
            actorName: user.name,
            idempotencyKey: opKey,
            requestHash: hash,
            reason,
            ticketId: unit.ticketId,
            unitIds: [receivedUnitId],
            rmaTicketNo: unit.rmaNumber,
          },
        });
        const key = {
          warehouseId: targetWarehouseId,
          sparePartId: unit.sparePartId,
        };
        const balance = await tx.stockBalance.upsert({
          where: { warehouseId_sparePartId: key },
          update: {},
          create: key,
        });
        const afterQty = balance.quantity + 1;
        const changed = await tx.stockBalance.updateMany({
          where: { ...key, quantity: balance.quantity },
          data: { quantity: afterQty },
        });
        if (changed.count !== 1) {
          throw new ConflictException('库存已变化，请重试');
        }
        await tx.stockMovement.create({
          data: {
            operationId: op.id,
            ...key,
            delta: 1,
            before: balance.quantity,
            after: afterQty,
          },
        });
        await writeActivity(tx, user, 'spare_part', unit.sparePartId, 'RMA_RECEIVED', unit, {
          operationId: op.id,
          oldSerial: unit.serialNumber,
          replacementSerial,
          warehouseId: targetWarehouseId,
        });
        return tx.sparePartUnit.findUniqueOrThrow({
          where: { id: receivedUnitId },
          include: unitInclude,
        });
      });
      return this.visibleUnit(user, updated);
    } catch (error) {
      databaseError(error);
    }
  }

  async export(user: AuthUser, q: InventoryQuery) {
    if (q.ticketId) await this.platform.ticket(user, q.ticketId);
    const rows = await this.db.inventoryOperation.findMany({
      where: this.where(q),
      include: operationInclude,
      orderBy: { createdAt: 'desc' },
      take: 10001,
    });
    if (rows.length > 10000)
      throw new BadRequestException('导出超过 10000 条，请缩小筛选范围');
    return csv([
      [
        '操作编号',
        '类型',
        'SKU',
        '备件',
        '仓库',
        '目标站点',
        '目标资产',
        '变动',
        '操作前',
        '操作后',
        '换回故障SN',
        '操作人',
        '原因',
        '时间',
      ],
      ...rows.flatMap((r) =>
        r.movements.map((m) => [
          r.id,
          r.type,
          r.sparePart.sku,
          r.sparePart.name,
          m.warehouse.name,
          r.datacenter?.name ?? '',
          r.asset?.code || r.asset?.name || '',
          m.delta,
          m.before,
          m.after,
          r.returnedFaultySerial ?? '',
          r.actorName,
          r.reason,
          r.createdAt.toISOString(),
        ]),
      ),
    ]);
  }
}
