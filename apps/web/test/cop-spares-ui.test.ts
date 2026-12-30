import { describe, expect, test } from 'bun:test';
import { copEn, copTh, copZhCN, copZhTW } from '../src/features/cop/strings';
import { dictionaryOptions } from '../src/features/cop/api';
import {
  buildPartImportTemplateWorkbook,
  mapPartImportRows,
  readPartImportFile,
} from '../src/features/cop/part-import';
import { BUSINESS_MODULES, inventoryView } from '../src/lib/business-navigation';

describe('COP P1+P2 备件、字典与 SN RMA 前端约定', () => {
  test('四种语言的 COP 词条键集合完全一致', () => {
    const enKeys = Object.keys(copEn).sort();
    expect(Object.keys(copZhCN).sort()).toEqual(enKeys);
    expect(Object.keys(copZhTW).sort()).toEqual(enKeys);
    expect(Object.keys(copTh).sort()).toEqual(enKeys);
  });

  test('备件库存左侧导航精简为 4 项（合并仓库与分仓余额，导入挂在备件目录弹窗内）', () => {
    expect(inventoryView(new URLSearchParams('view=units'))).toBe('units');
    expect(inventoryView(new URLSearchParams('view=balances'))).toBe('balances');
    expect(inventoryView(new URLSearchParams('view=warehouses'))).toBe('warehouses');
    expect(inventoryView(new URLSearchParams(''))).toBe('operations');

    const spares = BUSINESS_MODULES.find((m) => m.id === 'spares');
    expect(spares?.items.map((i) => i.to)).toEqual([
      '/spare-parts',
      '/inventory?view=operations',
      '/inventory?view=units',
      '/inventory?view=warehouses',
    ]);
  });

  test('生成的 Excel 备件导入模板可直接回读并准确映射 BOM 物料号与原厂料号', async () => {
    const workbook = await buildPartImportTemplateWorkbook();
    const buffer = await workbook.xlsx.writeBuffer();
    const file = new File([buffer], 'assay-spare-parts-template.xlsx');
    const sheets = await readPartImportFile(file);
    expect(sheets.map((s) => s.name)).toEqual(['备件导入模板']);

    const mapped = mapPartImportRows(sheets[0].rows);
    expect(mapped).toHaveLength(3);
    expect(mapped[0]).toMatchObject({
      name: 'B200 HGX GPU 基板',
      category: 'hgx-board',
      manufacturer: 'NVIDIA',
      model: 'HGX-B200',
      bomPartNumber: '04G550045011AR',
      partNumber: '935-26287-00A0-000',
      compatibleModels: 'B200',
      unit: '块',
      minimumStock: 2,
    });
    expect(mapped[0].sku).toBeUndefined();
    expect(mapped[0].trackingMode).toBeUndefined();
    expect(mapped[2].trackingMode).toBeUndefined();
  });

  test('mapPartImportRows 支持英文/中文表头与中文追踪模式标准化', () => {
    const mapped = mapPartImportRows([
      {
        name: 'B300 GPU 模组',
        category: 'gpu-module',
        bom_part_number: '04G550099999AR',
        mpn: '900-2G148-0000-000',
        tracking_mode: '按单件 SN 追踪',
        min_stock: '3',
        active: '启用',
      },
      {
        备件名称: '导轨套件',
        追踪模式: '按数量管理',
        最低库存: '5',
      },
    ]);
    expect(mapped).toEqual([
      {
        name: 'B300 GPU 模组',
        category: 'gpu-module',
        bomPartNumber: '04G550099999AR',
        partNumber: '900-2G148-0000-000',
        trackingMode: 'SERIALIZED',
        minimumStock: 3,
        active: true,
      },
      {
        name: '导轨套件',
        trackingMode: 'BULK',
        minimumStock: 5,
      },
    ]);
  });

  test('dictionaryOptions 合并展示值与中文/说明标签且避免重复拼接', () => {
    const opts = dictionaryOptions([
      {
        id: '1',
        kind: 'category',
        value: 'hgx-board',
        label: 'HGX 基板',
        parentValue: null,
        defaultTrackingMode: 'SERIALIZED',
        sortOrder: 1,
        active: true,
      },
      {
        id: '2',
        kind: 'manufacturer',
        value: 'NVIDIA',
        label: 'NVIDIA',
        parentValue: null,
        defaultTrackingMode: null,
        sortOrder: 2,
        active: true,
      },
    ]);
    expect(opts).toEqual([
      { value: 'hgx-board', label: 'hgx-board — HGX 基板' },
      { value: 'NVIDIA', label: 'NVIDIA' },
    ]);
  });
});
