import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { Options, Warehouse } from './api';
import { requestId } from './ids';
import {
  PartImportRow,
  PartImportSheet,
  downloadPartImportTemplate,
  mapPartImportRows,
  readPartImportFile,
} from './part-import';
import { Failure, button, input, secondary } from './ui';

type Preview = {
  fingerprint: string;
  created: number;
  updated: number;
  errors: number;
  items: {
    index: number;
    name: string;
    sku: string | null;
    warehouseId: string | null;
    warehouseName: string | null;
    bomPartNumber: string | null;
    partNumber: string | null;
    category: string | null;
    trackingMode: 'BULK' | 'SERIALIZED';
    action: 'create' | 'update' | 'error';
    warnings: string[];
    errors: string[];
  }[];
};

type CommitResult = {
  created: number;
  updated: number;
  items: {
    id: string;
    sku: string;
    name: string;
    bomPartNumber: string | null;
    partNumber: string | null;
    action: 'create' | 'update';
  }[];
};

export default function PartImportModal({
  dictionaries,
  warehouses = [],
  onClose,
}: {
  dictionaries?: Options['dictionaries'];
  warehouses?: Warehouse[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.active),
    [warehouses],
  );
  const [warehouseId, setWarehouseId] = useState(
    activeWarehouses.length === 1 ? activeWarehouses[0].id : '',
  );
  const [sheets, setSheets] = useState<PartImportSheet[]>([]),
    [sheetIndex, setSheetIndex] = useState(0),
    [rows, setRows] = useState<PartImportRow[]>([]),
    [preview, setPreview] = useState<Preview | null>(null),
    [key, setKey] = useState(requestId());

  useEffect(() => {
    if (!warehouseId && activeWarehouses.length === 1) {
      setWarehouseId(activeWarehouses[0].id);
    }
  }, [activeWarehouses, warehouseId]);

  const file = useMutation({
    mutationFn: async (f: File) => {
      setRows([]);
      setPreview(null);
      commit.reset();
      const parsed = await readPartImportFile(f);
      setSheets(parsed);
      setSheetIndex(0);
      setRows(mapPartImportRows(parsed[0].rows));
      setKey(requestId());
    },
  });

  const sheet = useMutation({
    mutationFn: async (index: number) => {
      setPreview(null);
      setRows([]);
      commit.reset();
      setSheetIndex(index);
      setRows(mapPartImportRows(sheets[index].rows));
      setKey(requestId());
    },
  });

  const template = useMutation({
    mutationFn: () => downloadPartImportTemplate(dictionaries),
  });

  const inspect = useMutation({
    mutationFn: async () => {
      const response = await api.post<Preview>('/spare-parts/import/preview', {
        rows,
        warehouseId: warehouseId || undefined,
      });
      setPreview(response.data);
    },
  });

  const commit = useMutation({
    mutationFn: async () => {
      const response = await api.post<CommitResult>(
        '/spare-parts/import/commit',
        {
          rows,
          warehouseId: warehouseId || undefined,
          fingerprint: preview?.fingerprint,
          idempotencyKey: key,
        },
      );
      await qc.invalidateQueries({ queryKey: ['cop'] });
      return response.data;
    },
  });

  const busy =
    file.isPending ||
    sheet.isPending ||
    template.isPending ||
    inspect.isPending ||
    commit.isPending;

  const actionLabel = (action: 'create' | 'update' | 'error') => {
    if (action === 'create') return t('cop.importActionCreate');
    if (action === 'update') return t('cop.importActionUpdate');
    return t('cop.importActionError');
  };

  const actionTone = (action: 'create' | 'update' | 'error') => {
    if (action === 'create')
      return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300';
    if (action === 'update')
      return 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300';
    return 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('cop.importParts')}
    >
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">{t('cop.importParts')}</h2>
            <p className="mt-1 text-sm text-gray-500">
              {t('cop.importPartsHint')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={secondary}
              disabled={busy}
              onClick={() => template.mutate()}
            >
              {t('cop.downloadTemplate')}
            </button>
            <button type="button" className={secondary} onClick={onClose}>
              {t('cop.cancel')}
            </button>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-gray-200 p-4 dark:border-gray-800">
          {activeWarehouses.length === 0 && (
            <p className="mb-3 rounded-md bg-amber-50 p-2.5 text-sm text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              {t('cop.noActiveWarehouse')}
            </p>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <label className="min-w-44 text-sm">
              {t('cop.warehouseId')} *
              <select
                className={input + ' mt-1'}
                value={warehouseId}
                disabled={busy || activeWarehouses.length === 0}
                onChange={(e) => {
                  setWarehouseId(e.target.value);
                  setPreview(null);
                  commit.reset();
                  setKey(requestId());
                }}
              >
                <option value="">{t('cop.chooseOne')}</option>
                {activeWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              {t('cop.chooseFile')}
              <input
                type="file"
                className="mt-2 block max-w-full"
                accept=".xlsx,.csv"
                disabled={busy || activeWarehouses.length === 0}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) file.mutate(f);
                  e.target.value = '';
                }}
              />
            </label>
            {sheets.length > 1 && (
              <label className="text-sm">
                {t('cop.worksheet')}
                <select
                  className={input}
                  value={sheetIndex}
                  disabled={busy}
                  onChange={(e) => sheet.mutate(Number(e.target.value))}
                >
                  {sheets.map((s, i) => (
                    <option key={i} value={i}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              className={button}
              disabled={!rows.length || !warehouseId || busy}
              onClick={() => {
                commit.reset();
                inspect.mutate();
              }}
            >
              {t('cop.preview')}
            </button>
          </div>
          <p className="mt-3 text-xs text-gray-500">
            {t('cop.fileLimit')} {rows.length > 0 && '· ' + rows.length}
          </p>
          {[file, sheet, template, inspect, commit]
            .filter((m) => m.isError)
            .map((m, i) => (
              <Failure key={i} error={m.error} />
            ))}
        </div>

        {preview && (
          <div className="mt-4 rounded-lg border border-gray-200 p-4 dark:border-gray-800">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                {t('cop.newRecords')}: {preview.created} ·{' '}
                {t('cop.updatedRecords')}: {preview.updated} ·{' '}
                {t('cop.importErrors')}: {preview.errors} · {t('cop.warnings')}:{' '}
                {
                  preview.items.filter(
                    (i) => i.warnings.length || i.errors.length,
                  ).length
                }
              </p>
              <button
                type="button"
                className={button}
                disabled={!!preview.errors || busy || commit.isSuccess}
                onClick={() => commit.mutate()}
              >
                {t('cop.commitImport')}
              </button>
            </div>
            {commit.isSuccess && (
              <div
                role="status"
                className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300"
              >
                <span>
                  {t('cop.saved')} · {t('cop.newRecords')}: {commit.data.created}{' '}
                  · {t('cop.updatedRecords')}: {commit.data.updated}
                </span>
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={onClose}
                >
                  {t('cop.cancel')}
                </button>
              </div>
            )}
            <div className="max-h-[45vh] overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-gray-500">
                  <tr>
                    <th className="pb-3 pr-4">{t('cop.actions')}</th>
                    <th className="pb-3 pr-4">{t('cop.name')}</th>
                    <th className="pb-3 pr-4">{t('cop.warehouseId')}</th>
                    <th className="pb-3 pr-4">{t('cop.sku')}</th>
                    <th className="pb-3 pr-4">{t('cop.bomPartNumber')}</th>
                    <th className="pb-3 pr-4">{t('cop.partNumber')}</th>
                    <th className="pb-3">{t('cop.warnings')}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.items.map((item) => (
                    <tr
                      className="border-t dark:border-gray-800"
                      key={item.index}
                    >
                      <td className="py-2.5 pr-4">
                        <span
                          className={
                            'inline-block rounded-full px-2 py-0.5 text-xs font-medium ' +
                            actionTone(item.action)
                          }
                        >
                          {actionLabel(item.action)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4">{item.name || '—'}</td>
                      <td className="pr-4 text-xs">
                        {item.warehouseName || '—'}
                      </td>
                      <td className="pr-4 font-mono text-xs">
                        {item.sku || (
                          <span className="text-gray-400">
                            {t('cop.autoGenerate')}
                          </span>
                        )}
                      </td>
                      <td className="pr-4 font-mono text-xs">
                        {item.bomPartNumber || '—'}
                      </td>
                      <td className="pr-4 font-mono text-xs">
                        {item.partNumber || '—'}
                      </td>
                      <td>
                        <span
                          className={
                            item.errors.length
                              ? 'text-xs text-red-600'
                              : 'text-xs text-amber-600'
                          }
                        >
                          {[...item.errors, ...item.warnings].join(' · ')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
