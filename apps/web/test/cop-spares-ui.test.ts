import { describe, expect, test } from 'bun:test';
import { copEn, copTh, copZhCN, copZhTW } from '../src/features/cop/strings';
import { dictionaryOptions } from '../src/features/cop/api';
import { BUSINESS_MODULES, inventoryView } from '../src/lib/business-navigation';

describe('COP P1+P2 备件、字典与 SN RMA 前端约定', () => {
  test('四种语言的 COP 词条键集合完全一致', () => {
    const enKeys = Object.keys(copEn).sort();
    expect(Object.keys(copZhCN).sort()).toEqual(enKeys);
    expect(Object.keys(copZhTW).sort()).toEqual(enKeys);
    expect(Object.keys(copTh).sort()).toEqual(enKeys);
  });

  test('库存视图路由与左侧导航包含 SN 单件与 RMA 视图', () => {
    expect(inventoryView(new URLSearchParams('view=units'))).toBe('units');
    expect(inventoryView(new URLSearchParams('view=balances'))).toBe('balances');
    expect(inventoryView(new URLSearchParams('view=warehouses'))).toBe('warehouses');
    expect(inventoryView(new URLSearchParams(''))).toBe('operations');

    const spares = BUSINESS_MODULES.find((m) => m.id === 'spares');
    expect(spares?.items.map((i) => i.to)).toContain('/inventory?view=units');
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
