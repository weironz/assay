import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, apiOrigin } from '../../lib/api';
import { localeOf } from '../../i18n';
import { requestError, useCopQuery } from './api';

export const panel =
  'rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900';
export const button =
  'rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50';
export const secondary =
  'rounded-md border border-gray-300 px-3 py-2 text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800 disabled:opacity-50';
export const dangerText =
  'text-red-600 hover:underline dark:text-red-400 disabled:opacity-50';
export const input =
  'w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-950';
export function PageHeading({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">{title}</h1>
        {hint && <p className="mt-2 text-sm text-gray-500">{hint}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
export function Failure({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => unknown;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="my-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950"
    >
      {requestError(error)}{' '}
      {retry && (
        <button className="underline" onClick={() => retry()}>
          {t('cop.retry')}
        </button>
      )}
    </div>
  );
}
export function Pager({
  page,
  total,
  pageSize = 20,
  onChange,
}: {
  page: number;
  total: number;
  pageSize?: number;
  onChange: (page: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-gray-500">
      <span>
        {page} / {Math.max(1, Math.ceil(total / pageSize))} · {total}
      </span>
      <div className="flex gap-2">
        <button
          className={secondary}
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
        >
          {t('cop.previous')}
        </button>
        <button
          className={secondary}
          disabled={page * pageSize >= total}
          onClick={() => onChange(page + 1)}
        >
          {t('cop.next')}
        </button>
      </div>
    </div>
  );
}
export function Status({ value }: { value: string }) {
  const { t } = useTranslation();
  return (
    <span className="rounded-md bg-gray-100 px-2 py-1 text-xs dark:bg-gray-800">
      {t('cop.' + value, { defaultValue: value })}
    </span>
  );
}
export interface Field {
  key: string;
  label?: string;
  type?:
    | 'text'
    | 'number'
    | 'date'
    | 'checkbox'
    | 'textarea'
    | 'select'
    | 'combobox';
  required?: boolean;
  readonly?: boolean;
  placeholder?: string;
  options?: { value: string; label: string }[];
}
export function ComboboxInput({
  value,
  onChange,
  options = [],
  placeholder,
  ariaLabel,
  className = '',
  readOnly,
  required,
}: {
  value: string;
  onChange: (value: string) => void;
  options?: { value: string; label: string }[];
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  readOnly?: boolean;
  required?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const query = value.trim().toLowerCase();
  const isExactMatch = options.some((o) => o.value.toLowerCase() === query);
  const filtered =
    !query || isExactMatch
      ? options
      : options.filter(
          (o) =>
            o.value.toLowerCase().includes(query) ||
            o.label.toLowerCase().includes(query),
        );

  return (
    <div className={'relative ' + className}>
      <input
        className={input + (options.length && !readOnly ? ' pr-8' : '')}
        type="text"
        aria-label={ariaLabel}
        placeholder={placeholder}
        readOnly={readOnly}
        required={required}
        maxLength={160}
        value={value}
        onFocus={() => {
          if (!readOnly && options.length) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
        }}
        onChange={(e) => {
          onChange(e.target.value);
          if (!readOnly && options.length) setOpen(true);
        }}
      />
      {options.length > 0 && !readOnly && (
        <button
          type="button"
          tabIndex={-1}
          aria-label="toggle options"
          className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((prev) => !prev);
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          ▾
        </button>
      )}
      {open && filtered.length > 0 && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-52 overflow-y-auto rounded-md border border-gray-200 bg-white py-1 text-sm shadow-lg dark:border-gray-700 dark:bg-gray-900"
        >
          {filtered.map((o) => (
            <li key={o.value}>
              <button
                type="button"
                tabIndex={-1}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-gray-100 dark:hover:bg-gray-800"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(o.value);
                  setOpen(false);
                }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
              >
                <span className="truncate font-medium">{o.value}</span>
                {o.label !== o.value && (
                  <span className="truncate text-xs text-gray-400">
                    {o.label.replace(o.value + ' — ', '')}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
export function ResourceForm({
  title,
  fields,
  initial,
  onSave,
  onClose,
  hint,
  extra,
  onFieldChange,
}: {
  title: string;
  fields: Field[];
  initial: Record<string, any>;
  onSave: (data: Record<string, any>) => Promise<unknown>;
  onClose: () => void;
  hint?: string;
  extra?: ReactNode;
  onFieldChange?: (
    key: string,
    value: any,
    current: Record<string, any>,
  ) => Record<string, any> | void;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, any>>({ ...initial });
  const formRef = useRef<HTMLFormElement>(null);
  const mutation = useMutation({ mutationFn: onSave, onSuccess: onClose });
  function updateField(key: string, value: any) {
    setValues((prev) => {
      const next = { ...prev, [key]: value };
      const patch = onFieldChange?.(key, value, next);
      return patch ? { ...next, ...patch } : next;
    });
  }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    formRef.current
      ?.querySelector<HTMLElement>('input,select,textarea,button')
      ?.focus();
    return () => previous?.focus();
  }, []);
  function keydown(e: React.KeyboardEvent) {
    if (e.key === 'Escape' && !mutation.isPending) onClose();
    if (e.key === 'Tab') {
      const nodes = Array.from(
        formRef.current?.querySelectorAll<HTMLElement>(
          'input:not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled])',
        ) ?? [],
      );
      const first = nodes[0],
        last = nodes.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    const data: Record<string, any> = {};
    for (const f of fields) {
      const value = values[f.key];
      data[f.key] =
        f.type === 'checkbox'
          ? !!value
          : f.type === 'number' && value !== '' && value != null
            ? Number(value)
            : value === '' || value == null
              ? undefined
              : value;
    }
    mutation.mutate(data);
  }
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onKeyDown={keydown}
    >
      <form
        ref={formRef}
        onSubmit={submit}
        className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900"
      >
        <h2 className="text-xl font-semibold">{title}</h2>
        {hint && <p className="mt-2 text-sm text-gray-500">{hint}</p>}
        {extra}
        <div className="my-5 grid gap-4 sm:grid-cols-2">
          {fields.map((f) => (
            <label
              key={f.key}
              className={f.type === 'textarea' ? 'sm:col-span-2' : ''}
            >
              <span className="mb-1 block text-sm">
                {t('cop.' + (f.label ?? f.key))}
                {f.required ? ' *' : ''}
              </span>
              {f.type === 'select' ? (
                <select
                  aria-label={t('cop.' + (f.label ?? f.key))}
                  className={input}
                  value={values[f.key] ?? ''}
                  required={f.required}
                  onChange={(e) => updateField(f.key, e.target.value)}
                >
                  {
                    <option value="">
                      {t(f.required ? 'cop.chooseOne' : 'cop.optional')}
                    </option>
                  }
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : f.type === 'combobox' ? (
                <ComboboxInput
                  value={values[f.key] ?? ''}
                  onChange={(v) => updateField(f.key, v)}
                  options={f.options}
                  placeholder={f.placeholder}
                  ariaLabel={t('cop.' + (f.label ?? f.key))}
                  readOnly={f.readonly}
                  required={f.required}
                />
              ) : f.type === 'textarea' ? (
                <textarea
                  className={input}
                  rows={3}
                  placeholder={f.placeholder}
                  required={f.required}
                  maxLength={4000}
                  value={values[f.key] ?? ''}
                  onChange={(e) => updateField(f.key, e.target.value)}
                />
              ) : f.type === 'checkbox' ? (
                <input
                  type="checkbox"
                  checked={!!values[f.key]}
                  onChange={(e) => updateField(f.key, e.target.checked)}
                />
              ) : (
                <input
                  className={input}
                  type={f.type ?? 'text'}
                  placeholder={f.placeholder}
                  min={f.type === 'number' ? 0 : undefined}
                  maxLength={f.key === 'description' ? 4000 : 160}
                  readOnly={f.readonly}
                  required={f.required}
                  value={
                    f.type === 'date'
                      ? String(values[f.key] ?? '').split('T')[0]
                      : (values[f.key] ?? '')
                  }
                  onChange={(e) => updateField(f.key, e.target.value)}
                />
              )}
            </label>
          ))}
        </div>
        {mutation.isError && <Failure error={mutation.error} />}
        <div className="flex justify-end gap-3">
          <button
            type="button"
            className={secondary}
            disabled={mutation.isPending}
            onClick={onClose}
          >
            {t('cop.cancel')}
          </button>
          <button
            type="submit"
            className={button}
            disabled={mutation.isPending}
          >
            {t('cop.save')}
          </button>
        </div>
      </form>
    </div>
  );
}
export function Files({
  kind,
  id,
  canWrite,
}: {
  kind: string;
  id: string;
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const files = useCopQuery<
    { id: string; fileName: string; fileSize: number; url: string }[]
  >('/operations/' + kind + '/' + id + '/attachments');
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 512 * 1024 * 1024) throw Error('512 MiB maximum');
      const data = new FormData();
      data.append('file', file);
      return api.post('/operations/' + kind + '/' + id + '/attachments', data);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cop'] }),
  });
  return (
    <section className={panel}>
      <h2 className="mb-3 font-semibold">{t('cop.attachments')}</h2>
      {files.isError && <Failure error={files.error} />}
      <ul className="space-y-2 text-sm">
        {files.data?.map((f) => (
          <li key={f.id}>
            <a
              className="text-brand-700 underline dark:text-brand-300"
              href={apiOrigin + '/api' + f.url}
            >
              {f.fileName}
            </a>{' '}
            <span className="text-gray-400">
              {Math.ceil(f.fileSize / 1024)} KB
            </span>
          </li>
        ))}
      </ul>
      {files.data?.length === 0 && (
        <p className="text-sm text-gray-400">{t('cop.empty')}</p>
      )}
      {canWrite && (
        <label className="mt-4 block text-sm">
          {t('cop.upload')}
          <input
            className="mt-2 block max-w-full text-sm"
            type="file"
            disabled={upload.isPending}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate(f);
              e.target.value = '';
            }}
          />
        </label>
      )}
      {upload.isError && <Failure error={upload.error} />}
    </section>
  );
}
export function Activity({ kind, id }: { kind: string; id: string }) {
  const { t, i18n } = useTranslation();
  const entries = useCopQuery<any[]>(
    '/operations/' + kind + '/' + id + '/activity',
  );
  const labels = [
    'code',
    'name',
    'category',
    'manufacturer',
    'model',
    'serialNumber',
    'location',
    'status',
    'purchaseCost',
    'currency',
    'ownerName',
    'ownership',
    'rackName',
    'rackUnit',
    'labelVerified',
    'sku',
    'unit',
    'minimumStock',
    'active',
  ];
  function title(action: string) {
    return ['CREATE', 'IMPORT_CREATE'].includes(action)
      ? t('cop.created')
      : ['UPDATE', 'IMPORT_UPDATE', 'MEMBER_CHANGED'].includes(action)
        ? t('cop.updated')
        : action === 'REGISTER'
          ? t('cop.assignNumber')
          : action === 'LINK_TICKET'
            ? t('cop.linked')
            : action === 'UNLINK_TICKET'
              ? t('cop.unlinked')
              : action === 'ATTACHMENT_ADDED'
                ? t('cop.fileAdded')
                : t('cop.' + action.replace('STOCK_', ''), {
                    defaultValue: t('cop.stockPosted'),
                  });
  }
  const value = (v: any) =>
    typeof v === 'boolean'
      ? t(v ? 'cop.active' : 'cop.inactive')
      : v == null
        ? '—'
        : t('cop.' + String(v), { defaultValue: String(v) });
  return (
    <section className={panel}>
      <h2 className="mb-4 font-semibold">{t('cop.history')}</h2>
      {entries.isError && <Failure error={entries.error} />}
      <ol className="space-y-4">
        {entries.data?.map((e) => (
          <li
            key={e.id}
            className="border-l-2 border-brand-200 pl-3 text-sm dark:border-brand-900"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <span>
                {e.actorName} · {title(e.action)}
              </span>
              <time className="text-xs text-gray-400">
                {new Date(e.createdAt).toLocaleString(localeOf(i18n.language))}
              </time>
            </div>
            {e.after?.reason && (
              <p className="mt-1 text-gray-500">{e.after.reason}</p>
            )}
            {['UPDATE', 'IMPORT_UPDATE'].includes(e.action) &&
              labels
                .filter((k) => e.before?.[k] !== e.after?.[k])
                .map((k) => (
                  <p className="mt-1 text-xs text-gray-500" key={k}>
                    {t('cop.' + k)}: {value(e.before?.[k])} →{' '}
                    {value(e.after?.[k])}
                  </p>
                ))}
          </li>
        ))}
      </ol>
      {entries.data?.length === 0 && (
        <p className="text-sm text-gray-400">{t('cop.empty')}</p>
      )}
    </section>
  );
}

export interface FilterOption {
  value: string;
  label: string;
}

export function ColumnFilterHeader({
  label,
  value,
  options,
  allowText = false,
  allLabel,
  filterPlaceholder,
  onChange,
}: {
  label: string;
  value: string;
  options: FilterOption[];
  allowText?: boolean;
  allLabel: string;
  filterPlaceholder: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const toggle = () => {
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const width = 224;
      const left = Math.min(
        Math.max(8, rect.left),
        window.innerWidth - width - 8,
      );
      setPos({ top: rect.bottom + 6, left });
      setQuery(allowText ? value : '');
    }
    setOpen((prev) => !prev);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        popRef.current?.contains(target) ||
        btnRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (popRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const showSearch = allowText || options.length > 6;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.value.toLowerCase().includes(q) || o.label.toLowerCase().includes(q),
    );
  }, [options, query]);

  const active = !!value;

  return (
    <th className="whitespace-nowrap pb-2.5 pr-4">
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        aria-label={label}
        onClick={toggle}
        className={
          'inline-flex items-center gap-1 rounded px-1 py-0.5 text-left transition-colors hover:bg-gray-100 dark:hover:bg-gray-800 ' +
          (active
            ? 'font-semibold text-brand-700 dark:text-brand-300'
            : 'text-gray-500')
        }
      >
        <span>{label}</span>
        <svg
          className={
            'h-3.5 w-3.5 ' +
            (active ? 'text-brand-600 dark:text-brand-300' : 'text-gray-400')
          }
          viewBox="0 0 16 16"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M1.5 2.75A.75.75 0 0 1 2.25 2h11.5a.75.75 0 0 1 .58 1.22L10 8.55v4.2a.75.75 0 0 1-1.14.64l-2.25-1.35a.75.75 0 0 1-.36-.64V8.55L1.67 3.22A.75.75 0 0 1 1.5 2.75Z" />
        </svg>
      </button>
      {open && (
        <div
          ref={popRef}
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-50 w-56 rounded-lg border border-gray-200 bg-white p-1.5 text-sm font-normal text-gray-800 shadow-lg dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
        >
          {showSearch && (
            <form
              className="mb-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (allowText) {
                  onChange(query.trim());
                  setOpen(false);
                }
              }}
            >
              <input
                autoFocus
                type="text"
                className="w-full rounded border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs focus:border-brand-500 focus:bg-white focus:outline-none dark:border-gray-700 dark:bg-gray-950"
                placeholder={filterPlaceholder}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </form>
          )}
          <ul className="max-h-56 overflow-y-auto py-0.5 text-xs">
            <li>
              <button
                type="button"
                className={
                  'flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left hover:bg-gray-100 dark:hover:bg-gray-800 ' +
                  (!value
                    ? 'font-semibold text-brand-700 dark:text-brand-300'
                    : '')
                }
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                <span>{allLabel}</span>
                {!value && <span>✓</span>}
              </button>
            </li>
            {filtered.map((o) => {
              const selected = value.toLowerCase() === o.value.toLowerCase();
              return (
                <li key={o.value}>
                  <button
                    type="button"
                    className={
                      'flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left hover:bg-gray-100 dark:hover:bg-gray-800 ' +
                      (selected
                        ? 'font-semibold text-brand-700 dark:text-brand-300'
                        : '')
                    }
                    onClick={() => {
                      onChange(o.value);
                      setOpen(false);
                    }}
                  >
                    <span className="truncate">{o.label}</span>
                    {selected && <span>✓</span>}
                  </button>
                </li>
              );
            })}
            {allowText &&
              query.trim() &&
              !filtered.some(
                (o) => o.value.toLowerCase() === query.trim().toLowerCase(),
              ) && (
                <li>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-brand-700 hover:bg-gray-100 dark:text-brand-300 dark:hover:bg-gray-800"
                    onClick={() => {
                      onChange(query.trim());
                      setOpen(false);
                    }}
                  >
                    <span className="truncate">“{query.trim()}”</span>
                  </button>
                </li>
              )}
          </ul>
        </div>
      )}
    </th>
  );
}

export function InlineSearchInput({
  value,
  placeholder,
  ariaLabel,
  clearLabel,
  onChange,
  onSubmit,
  onClear,
}: {
  value: string;
  placeholder: string;
  ariaLabel: string;
  clearLabel: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onClear: () => void;
}) {
  return (
    <form
      className="relative"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(value.trim());
      }}
    >
      <svg
        className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-hidden="true"
      >
        <path
          fillRule="evenodd"
          d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.452 4.391l3.328 3.329a.75.75 0 1 1-1.06 1.06l-3.329-3.328A7 7 0 0 1 2 9Z"
          clipRule="evenodd"
        />
      </svg>
      <input
        className={input + ' w-64 pl-8 pr-7 sm:w-72'}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          aria-label={clearLabel}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 hover:text-gray-600"
          onClick={onClear}
        >
          ×
        </button>
      )}
    </form>
  );
}

export function ActiveFilterBar({
  tags,
  resetLabel,
  onReset,
}: {
  tags: { key: string; label: string; clear: () => void }[];
  resetLabel: string;
  onReset: () => void;
}) {
  if (!tags.length) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
      {tags.map((tag) => (
        <span
          key={tag.key}
          className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300"
        >
          {tag.label}
          <button
            type="button"
            className="ml-0.5 hover:text-brand-900 dark:hover:text-white"
            onClick={tag.clear}
          >
            ×
          </button>
        </span>
      ))}
      <button
        type="button"
        className="text-gray-500 hover:text-gray-800 hover:underline dark:hover:text-gray-200"
        onClick={onReset}
      >
        {resetLabel}
      </button>
    </div>
  );
}
