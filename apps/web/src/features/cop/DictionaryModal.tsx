import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { DictionaryItem, useCopQuery } from './api';
import { Failure, button, dangerText, input, secondary } from './ui';

const KINDS: DictionaryItem['kind'][] = ['category', 'manufacturer', 'model'];

export default function DictionaryModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [kind, setKind] = useState<DictionaryItem['kind']>('category');
  const [value, setValue] = useState('');
  const [label, setLabel] = useState('');
  const [parentValue, setParentValue] = useState('');
  const [defaultTrackingMode, setDefaultTrackingMode] = useState<'BULK' | 'SERIALIZED' | ''>('SERIALIZED');

  const items = useCopQuery<DictionaryItem[]>('/platform/dictionaries');
  const filtered = items.data?.filter((item) => item.kind === kind) ?? [];

  const saveMut = useMutation({
    mutationFn: async () => {
      await api.post('/platform/dictionaries', {
        kind,
        value: value.trim(),
        label: label.trim() || undefined,
        parentValue: kind === 'model' ? parentValue.trim() || undefined : undefined,
        defaultTrackingMode:
          kind === 'category' ? defaultTrackingMode || undefined : undefined,
      });
    },
    onSuccess: async () => {
      setValue('');
      setLabel('');
      setParentValue('');
      await qc.invalidateQueries({ queryKey: ['cop'] });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.delete('/platform/dictionaries/' + id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cop'] }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    saveMut.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('cop.manageDictionaries')}
    >
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{t('cop.manageDictionaries')}</h2>
          <button type="button" className={secondary} onClick={onClose}>
            {t('cop.cancel')}
          </button>
        </div>

        <div className="mt-4 flex gap-2 border-b pb-3 dark:border-gray-800">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={k === kind ? button : secondary}
            >
              {t('cop.' + k)}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="my-4 grid gap-3 sm:grid-cols-2">
          <label>
            <span className="mb-1 block text-xs text-gray-500">
              {t('cop.dictValue')} *
            </span>
            <input
              className={input}
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={kind === 'category' ? 'e.g. hgx-board' : kind === 'manufacturer' ? 'e.g. ASRR' : 'e.g. B300'}
            />
          </label>
          <label>
            <span className="mb-1 block text-xs text-gray-500">
              {t('cop.dictLabel')}
            </span>
            <input
              className={input}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t('cop.optional')}
            />
          </label>
          {kind === 'model' && (
            <label>
              <span className="mb-1 block text-xs text-gray-500">
                {t('cop.dictParent')}
              </span>
              <input
                className={input}
                value={parentValue}
                onChange={(e) => setParentValue(e.target.value)}
                placeholder="ASRR / NVIDIA"
              />
            </label>
          )}
          {kind === 'category' && (
            <label>
              <span className="mb-1 block text-xs text-gray-500">
                {t('cop.defaultTrackingMode')}
              </span>
              <select
                className={input}
                value={defaultTrackingMode}
                onChange={(e) =>
                  setDefaultTrackingMode(e.target.value as 'BULK' | 'SERIALIZED' | '')
                }
              >
                <option value="SERIALIZED">{t('cop.SERIALIZED')}</option>
                <option value="BULK">{t('cop.BULK')}</option>
              </select>
            </label>
          )}
          <div className="flex items-end sm:col-span-2">
            <button
              type="submit"
              className={button}
              disabled={saveMut.isPending}
            >
              {t('cop.addDictionaryItem')}
            </button>
          </div>
        </form>

        {saveMut.isError && <Failure error={saveMut.error} />}
        {deleteMut.isError && <Failure error={deleteMut.error} />}
        {items.isError && <Failure error={items.error} retry={items.refetch} />}

        <div className="max-h-80 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-800">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-gray-50 text-xs text-gray-500 dark:border-gray-800 dark:bg-gray-950">
              <tr>
                <th className="px-3 py-2">{t('cop.dictValue')}</th>
                <th className="px-3 py-2">{t('cop.dictLabel')}</th>
                {kind === 'model' && <th className="px-3 py-2">{t('cop.dictParent')}</th>}
                {kind === 'category' && (
                  <th className="px-3 py-2">{t('cop.defaultTrackingMode')}</th>
                )}
                <th className="px-3 py-2 text-right">{t('cop.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr
                  key={item.id}
                  className="border-t border-gray-100 dark:border-gray-800"
                >
                  <td className="px-3 py-2 font-mono text-xs">{item.value}</td>
                  <td className="px-3 py-2">{item.label || '—'}</td>
                  {kind === 'model' && (
                    <td className="px-3 py-2 text-xs text-gray-500">
                      {item.parentValue || '—'}
                    </td>
                  )}
                  {kind === 'category' && (
                    <td className="px-3 py-2 text-xs text-gray-500">
                      {item.defaultTrackingMode
                        ? t('cop.' + item.defaultTrackingMode)
                        : '—'}
                    </td>
                  )}
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      className={dangerText + ' text-xs'}
                      disabled={deleteMut.isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            t('cop.confirmDeleteDict', { value: item.value }),
                          )
                        ) {
                          deleteMut.mutate(item.id);
                        }
                      }}
                    >
                      {t('cop.delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <p className="p-4 text-sm text-gray-400">{t('cop.empty')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
