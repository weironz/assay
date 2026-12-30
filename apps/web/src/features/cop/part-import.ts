import type { Options } from './api';
import { csvRows, records, zipBounds } from './import';

export interface PartImportRow {
  sku?: string;
  name: string;
  warehouse?: string;
  category?: string;
  manufacturer?: string;
  model?: string;
  bomPartNumber?: string;
  partNumber?: string;
  compatibleModels?: string;
  trackingMode?: string;
  unit?: string;
  minimumStock?: number;
  active?: boolean;
  description?: string;
}

export interface PartImportSheet {
  name: string;
  rows: Record<string, string>[];
}

export const PART_TEMPLATE_HEADERS = [
  '备件名称*',
  '分类',
  '厂商',
  '型号',
  'BOM物料号',
  '原厂料号(P/N)',
  '适用机型',
  '计量单位',
  '最低库存',
  '备件编码(留空自动生成)',
  '说明',
] as const;

export const PART_TEMPLATE_SAMPLE_ROWS: (string | number)[][] = [
  [
    'B200 HGX GPU 基板',
    'hgx-board',
    'NVIDIA',
    'HGX-B200',
    '04G550045011AR',
    '935-26287-00A0-000',
    'B200',
    '块',
    2,
    '',
    'ASRR 8U8X-EGS2 B200 核心板（示例行，可删除或替换为实际备件）',
  ],
  [
    '三星 3.84TB U.2 NVMe 硬盘',
    'disk',
    'Samsung',
    'PM9A3 3.84TB',
    '17G021417071AR',
    'MZQL23T8HCLS-00A07',
    'B200, B300',
    '块',
    4,
    '',
    '服务器数据盘（示例行，可删除或替换为实际备件）',
  ],
  [
    'B200 8080 230W 系统风扇',
    'fan',
    'Delta',
    'GFB0812GW-00L7X',
    '13G074339000AR',
    'GFB0812GW-00L7X',
    'B200',
    '个',
    10,
    '',
    '机箱系统风扇（示例行，可删除或替换为实际备件）',
  ],
];

const IGNORED_SHEET_PATTERN =
  /^(填写说明|填寫說明|说明|說明|instructions?|readme|guide|账号密码|帳號密碼|passwords?|credentials?)$/i;
const PREFERRED_SHEET_PATTERN =
  /^(备件导入模板|備件匯入範本|备件清单|備件清單|备件|spare[_ -]?parts?|parts?)$/i;

export async function buildPartImportTemplateWorkbook(
  dictionaries?: Options['dictionaries'],
) {
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Assay';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('备件导入模板', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.addRow([...PART_TEMPLATE_HEADERS]);
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FF1E3A8A' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFEFF6FF' },
  };
  headerRow.alignment = { vertical: 'middle' };
  headerRow.height = 24;

  for (const sample of PART_TEMPLATE_SAMPLE_ROWS) {
    sheet.addRow(sample);
  }

  const widths = [28, 14, 14, 20, 20, 24, 18, 10, 10, 22, 42];
  widths.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });

  const guide = workbook.addWorksheet('填写说明');
  const categoriesText = dictionaries?.categories?.length
    ? dictionaries.categories
        .map((c) => (c.label && c.label !== c.value ? `${c.value}(${c.label})` : c.value))
        .join('、')
    : 'hgx-board、gpu-module、server、switch、transceiver、memory、cpu、disk、psu、fan';
  guide.addRows([
    ['列名', '是否必填', '说明'],
    ['备件名称*', '必填', '备件中文或英文名称，例如：B200 HGX GPU 基板、三星 3.84TB NVMe 硬盘。'],
    ['分类', '选填', `可参考预置分类（${categoriesText}），填写自定义分类也可直接导入保存，不会报错。`],
    ['厂商', '选填', '部件原厂或供应商，例如：NVIDIA、Samsung、Delta、ASRR；填下拉列表外的值也可直接保存。'],
    ['型号', '选填', '备件自身型号，例如：HGX-B200、PM9A3 3.84TB；填下拉列表外的值也可直接保存。'],
    ['BOM物料号', '选填', '整机厂 BOM 内部料号（如 ASRR BOM 的 F 列 04G550045011AR），重复导入时优先用于去重更新。'],
    ['原厂料号(P/N)', '选填', '部件原厂 MPN（如 935-26287-00A0-000、MZQL23T8HCLS-00A07）。'],
    ['适用机型', '选填', '可填写多个整机型号，例如：B200, B300 / Micas-W6940。'],
    ['计量单位', '选填', '留空默认“件”，也可填：块、根、台、个、条等。'],
    ['最低库存', '选填', '低库存告警阈值，非负整数，留空默认为 0。'],
    ['备件编码(留空自动生成)', '选填', '留空时系统自动生成 SP-000001 流水号；更新已有备件时可填原编码或依赖 BOM 物料号自动匹配。'],
    ['说明', '选填', '备注用途、替代料或采购说明。'],
    ['所属仓库', '选填', '可省略（导入时自动归属到弹窗中选择的仓库）；如需一次导入多个分公司仓库，可加“所属仓库”列填写仓库编码或名称。'],
    ['', '', ''],
    ['去重与更新规则', '', '导入时按：备件编码 → BOM物料号 → 原厂料号(P/N) → 名称+型号 的顺序匹配现有备件；匹配到则更新非空字段，未匹配则自动新增并分配 SP 编号。单批最多 500 行。'],
  ]);
  guide.getRow(1).font = { bold: true };
  guide.getColumn(1).width = 28;
  guide.getColumn(2).width = 12;
  guide.getColumn(3).width = 88;

  return workbook;
}

export async function downloadPartImportTemplate(
  dictionaries?: Options['dictionaries'],
) {
  const workbook = await buildPartImportTemplateWorkbook(dictionaries);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'assay-spare-parts-template.xlsx';
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function readPartImportFile(
  file: File,
): Promise<PartImportSheet[]> {
  if (file.size > 8 * 1024 * 1024) throw Error('Maximum file size: 8 MiB');
  if (/\.csv$/i.test(file.name)) {
    return [{ name: file.name, rows: records(csvRows(await file.text())) }];
  }
  if (!/\.xlsx$/i.test(file.name)) {
    throw Error('Choose an XLSX or UTF-8 CSV file');
  }
  const buffer = await file.arrayBuffer();
  zipBounds(buffer);
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);

  const preferred: PartImportSheet[] = [];
  const fallback: PartImportSheet[] = [];
  workbook.eachSheet((sheet) => {
    if (IGNORED_SHEET_PATTERN.test(sheet.name.trim())) return;
    const rows: string[][] = [];
    sheet.eachRow((row) => {
      rows.push(
        Array.from({ length: sheet.columnCount }, (_, i) => {
          const cell = row.getCell(i + 1);
          const text = cell.text;
          if (text) return text;
          return cell.value == null ? '' : String(cell.value);
        }),
      );
    });
    const parsed = records(rows);
    if (!parsed.length) return;
    const entry = { name: sheet.name, rows: parsed };
    if (PREFERRED_SHEET_PATTERN.test(sheet.name.trim())) {
      preferred.push(entry);
    } else {
      fallback.push(entry);
    }
  });
  const sheets = [...preferred, ...fallback];
  if (!sheets.length) {
    throw Error('No spare parts worksheet found in workbook');
  }
  return sheets;
}

function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/[*＊]+$/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .trim()
    .toLowerCase();
}

function parseTrackingMode(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  const upper = value.toUpperCase();
  if (
    upper === 'SERIALIZED' ||
    upper === 'SN' ||
    value.includes('SN') ||
    value.includes('单件') ||
    value.includes('單件')
  ) {
    return 'SERIALIZED';
  }
  if (upper === 'BULK' || value.includes('数量') || value.includes('數量')) {
    return 'BULK';
  }
  return value;
}

function parseActive(raw: string): boolean | undefined {
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;
  if (['true', '1', 'yes', 'y', '启用', '啟用', 'active', '是'].includes(value)) {
    return true;
  }
  if (['false', '0', 'no', 'n', '停用', 'inactive', '否'].includes(value)) {
    return false;
  }
  return undefined;
}

export function mapPartImportRows(
  rows: Record<string, string>[],
): PartImportRow[] {
  if (rows.length > 500) throw Error('Maximum 500 spare parts per import');
  const mapped: PartImportRow[] = [];

  for (const rawRow of rows) {
    const byKey = new Map<string, string>();
    for (const [key, value] of Object.entries(rawRow)) {
      const cleaned = value?.trim() || '';
      if (!cleaned) continue;
      const exact = key.replace(/^\uFEFF/, '').trim().toLowerCase();
      if (!byKey.has(exact)) byKey.set(exact, cleaned);
      const norm = normalizeHeader(key);
      if (norm && !byKey.has(norm)) byKey.set(norm, cleaned);
    }
    const pick = (...aliases: string[]) => {
      for (const alias of aliases) {
        const hit = byKey.get(alias.toLowerCase());
        if (hit) return hit;
      }
      return '';
    };

    const name = pick('备件名称', '備件名稱', '名称', '名稱', 'name', 'part_name', 'part name');
    const warehouse = pick('所属仓库', '所屬倉庫', '仓库', '倉庫', 'warehouse', 'warehouse_code', 'warehouseCode');
    const sku = pick('备件编码', '備件編碼', '备件编号', '備件編號', '编码', '編碼', 'sku');
    const category = pick('分类', '分類', '类别', '類別', 'category');
    const manufacturer = pick('厂商', '廠商', '品牌', '原厂', '原廠', 'manufacturer', 'vendor', 'brand');
    const model = pick('型号', '型號', '规格型号', '規格型號', 'model');
    const bomPartNumber = pick(
      'bom物料号',
      'bom物料號',
      'bom料号',
      'bom料號',
      'bom编号',
      'bom編號',
      '物料号',
      '物料號',
      'bompartnumber',
      'bom_part_number',
      'bom',
      'part number',
    );
    const partNumber = pick(
      '原厂料号',
      '原廠料號',
      '厂商料号',
      '廠商料號',
      '料号',
      '料號',
      'mpn',
      'p/n',
      'pn',
      'partnumber',
      'part_number',
    );
    const compatibleModels = pick(
      '适用机型',
      '適用機型',
      '兼容机型',
      '兼容機型',
      '适用设备',
      'compatiblemodels',
      'compatible_models',
    );
    const trackingMode = parseTrackingMode(
      pick('追踪模式', '追蹤模式', '管理模式', 'trackingmode', 'tracking_mode', 'tracking'),
    );
    const unit = pick('计量单位', '計量單位', '单位', '單位', 'unit', 'uom');
    const minStockRaw = pick(
      '最低库存',
      '最低庫存',
      '安全库存',
      '安全庫存',
      'minimumstock',
      'minimum_stock',
      'min_stock',
    );
    const minimumStock =
      minStockRaw !== '' && /^\d+$/.test(minStockRaw)
        ? Number(minStockRaw)
        : undefined;
    const active = parseActive(pick('状态', '狀態', '启用', '啟用', 'active'));
    const description = pick('说明', '說明', '备注', '備註', '描述', 'description', 'notes', 'remark');

    const hasAnyValue = [
      name,
      warehouse,
      sku,
      category,
      manufacturer,
      model,
      bomPartNumber,
      partNumber,
      compatibleModels,
      trackingMode,
      unit,
      minStockRaw,
      description,
    ].some(Boolean);
    if (!hasAnyValue) continue;

    mapped.push({
      name,
      ...(warehouse ? { warehouse } : {}),
      ...(sku ? { sku } : {}),
      ...(category ? { category } : {}),
      ...(manufacturer ? { manufacturer } : {}),
      ...(model ? { model } : {}),
      ...(bomPartNumber ? { bomPartNumber } : {}),
      ...(partNumber ? { partNumber } : {}),
      ...(compatibleModels ? { compatibleModels } : {}),
      ...(trackingMode ? { trackingMode } : {}),
      ...(unit ? { unit } : {}),
      ...(minimumStock !== undefined ? { minimumStock } : {}),
      ...(active !== undefined ? { active } : {}),
      ...(description ? { description } : {}),
    });
  }

  return mapped;
}
