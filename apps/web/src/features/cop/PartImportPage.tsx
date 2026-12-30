import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { Options, useCopQuery } from './api';
import { requestId } from './ids';
import {
  PartImportRow,
  PartImportSheet,
  downloadPartImportTemplate,
  mapPartImportRows,
  readPartImportFile,
} from './part-import';
import {
  Failure,
  PageHeading,
  Status,
  button,
  input,
  panel,
  secondary,
} from './ui';

type Preview = {
  fingerprint: string;
  created: number;
  updated: number;
  errors: number;
  items: {
    index: number;
    name: string;
    sku: string | null;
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

export default function PartImportPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const options = useCopQuery<Options>('/platform/options');

  const [sheets, setSheets] = useState<PartImportSheet[]>([]),
    [sheetIndex, setSheetIndex] = useState(0),
    [rows, setRows] = useState<PartImportRow[]>([]),
    [preview, setPreview] = useState<Preview | null>(null),
    [key, setKey] = useState(requestId());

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
    mutationFn: () => downloadPartImportTemplate(options.data?.dictionaries),
  });

  const inspect = useMutation({
    mutationFn: async () => {
      const response = await api.post<Preview>('/spare-parts/import/preview', {
        rows,
      });
      setPreview(response.data);
    },
  });

  const commit = useMutation({
    mutationFn: async () => {
      const response = await api.post<CommitResult>(
        '/spare-parts/import/commit',
        { rows, fingerprint: preview?.fingerprint, idempotencyKey: key },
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
    <>
      <Link
        className="mb-4 inline-block text-sm text-brand-700"
        to="/spare-parts"
      >
        ← {t('cop.parts')}
      </Link>
      <PageHeading
        title={t('cop.importParts')}
        hint={t('cop.importPartsHint')}
      >
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => template.mutate()}
        >
          {t('cop.downloadTemplate')}
        </button>
      </PageHeading>

      <section className={panel}>
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm">
            {t('cop.chooseFile')}
            <input
              type="file"
              className="mt-2 block max-w-full"
              accept=".xlsx,.csv"
              disabled={busy}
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
            disabled={!rows.length || busy}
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
      </section>

      {preview && (
        <section className={panel + ' mt-5'}>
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
              <Link className="font-medium underline" to="/spare-parts">
                {t('cop.parts')} →
              </Link>
            </div>
          )}
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-gray-500">
                <tr>
                  <th className="pb-3 pr-4">{t('cop.actions')}</th>
                  <th className="pb-3 pr-4">{t('cop.name')}</th>
                  <th className="pb-3 pr-4">{t('cop.sku')}</th>
                  <th className="pb-3 pr-4">{t('cop.bomPartNumber')}</th>
                  <th className="pb-3 pr-4">{t('cop.partNumber')}</th>
                  <th className="pb-3 pr-4">{t('cop.trackingMode')}</th>
                  <th className="pb-3">{t('cop.warnings')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.items.map((item) => (
                  <tr
                    className="border-t dark:border-gray-800"
                    key={item.index}
                  >
                    <td className="py-3 pr-4">
                      <span
                        className={
                          'inline-block rounded-full px-2 py-0.5 text-xs font-medium ' +
                          actionTone(item.action)
                        }
                      >
                        {actionLabel(item.action)}
                      </span>
                    </td>
                    <td className="py-3 pr-4">{item.name || '—'}</td>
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
                    <td className="pr-4">
                      <Status value={item.trackingMode} />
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
        </section>
      )}
    </>
  );
}
