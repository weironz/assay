import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useAuth } from '../../stores/auth';
import {
  Options,
  Page,
  Part,
  SparePartUnit,
  StockOperation,
  Warehouse,
  dictionaryOptions,
  useCopQuery,
} from './api';
import DictionaryModal from './DictionaryModal';
import PartImportModal from './PartImportModal';
import UnitRmaModal, { type RmaAction } from './UnitRmaModal';
import {
  Activity,
  Field,
  Files,
  Failure,
  PageHeading,
  Pager,
  ResourceForm,
  Status,
  button,
  dangerText,
  input,
  panel,
  secondary,
} from './ui';

function usePartFields(options?: Options, editing?: boolean): Field[] {
  const { t } = useTranslation();
  const dicts = options?.dictionaries;
  return [
    { key: 'name', required: true },
    {
      key: 'category',
      type: 'combobox',
      options: dictionaryOptions(dicts?.categories),
    },
    {
      key: 'manufacturer',
      type: 'combobox',
      options: dictionaryOptions(dicts?.manufacturers),
    },
    {
      key: 'model',
      type: 'combobox',
      options: dictionaryOptions(dicts?.models),
    },
    { key: 'bomPartNumber', placeholder: 'e.g. 04G550045011AR' },
    {
      key: 'partNumber',
      placeholder: 'e.g. 935-26287-00A0-000 / MZQL23T8HCLS-00A07',
    },
    {
      key: 'compatibleModels',
      placeholder: 'e.g. B200, B300 / Micas-W6940',
    },
    {
      key: 'trackingMode',
      type: 'select',
      required: true,
      options: [
        { value: 'SERIALIZED', label: t('cop.SERIALIZED') },
        { value: 'BULK', label: t('cop.BULK') },
      ],
    },
    { key: 'unit', required: true },
    { key: 'minimumStock', type: 'number' },
    {
      key: 'sku',
      required: !!editing,
      readonly: !!editing,
      placeholder: editing ? undefined : t('cop.autoSkuHint'),
    },
    { key: 'active', type: 'checkbox' },
    { key: 'description', type: 'textarea' },
  ];
}

export default function PartsPage() {
  const { t } = useTranslation();
  const { has } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState(''),
    [draft, setDraft] = useState(''),
    [category, setCategory] = useState(''),
    [manufacturer, setManufacturer] = useState(''),
    [model, setModel] = useState(''),
    [trackingMode, setTrackingMode] = useState(''),
    [activeFilter, setActiveFilter] = useState(''),
    [lowStock, setLowStock] = useState(false),
    [page, setPage] = useState(1),
    [creating, setCreating] = useState(false),
    [importing, setImporting] = useState(false),
    [editingPart, setEditingPart] = useState<Part | null>(null),
    [dictOpen, setDictOpen] = useState(false);

  const options = useCopQuery<Options>('/platform/options');
  const createFields = usePartFields(options.data, false);
  const editFields = usePartFields(options.data, true);

  const parts = useCopQuery<Page<Part>>('/spare-parts', {
    search: search || undefined,
    category: category || undefined,
    manufacturer: manufacturer || undefined,
    model: model || undefined,
    trackingMode: trackingMode || undefined,
    active: activeFilter || undefined,
    lowStock: lowStock ? 'true' : undefined,
    page,
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.delete('/spare-parts/' + id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cop'] }),
  });

  const resetFilters = () => {
    setDraft('');
    setSearch('');
    setCategory('');
    setManufacturer('');
    setModel('');
    setTrackingMode('');
    setActiveFilter('');
    setLowStock(false);
    setPage(1);
  };

  const hasFilters = !!(
    search ||
    category ||
    manufacturer ||
    model ||
    trackingMode ||
    activeFilter ||
    lowStock
  );

  const suggestTrackingOnCategoryChange = (key: string, value: any) => {
    if (key !== 'category' || !value) return;
    const matched = options.data?.dictionaries?.categories.find(
      (c) => c.value.toLowerCase() === String(value).trim().toLowerCase(),
    );
    if (matched?.defaultTrackingMode) {
      return { trackingMode: matched.defaultTrackingMode };
    }
  };

  return (
    <>
      <PageHeading title={t('cop.parts')} hint={t('cop.partsHint')}>
        {has('inventory:manage') && (
          <>
            <button
              type="button"
              className={secondary}
              onClick={() => setImporting(true)}
            >
              {t('cop.importParts')}
            </button>
            <button
              type="button"
              className={secondary}
              onClick={() => setDictOpen(true)}
            >
              {t('cop.manageDictionaries')}
            </button>
            <button className={button} onClick={() => setCreating(true)}>
              {t('cop.newPart')}
            </button>
          </>
        )}
      </PageHeading>
      <form
        className="mb-4 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(draft);
          setPage(1);
        }}
      >
        <input
          className={input + ' max-w-xs'}
          aria-label={t('cop.search')}
          placeholder={t('cop.search')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <select
          className={input + ' max-w-40'}
          aria-label={t('cop.category')}
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(1);
          }}
        >
          <option value="">
            {t('cop.all')} · {t('cop.category')}
          </option>
          {options.data?.dictionaries?.categories.map((c) => (
            <option key={c.id} value={c.value}>
              {c.label || c.value}
            </option>
          ))}
        </select>
        <select
          className={input + ' max-w-40'}
          aria-label={t('cop.manufacturer')}
          value={manufacturer}
          onChange={(e) => {
            setManufacturer(e.target.value);
            setPage(1);
          }}
        >
          <option value="">
            {t('cop.all')} · {t('cop.manufacturer')}
          </option>
          {options.data?.dictionaries?.manufacturers.map((m) => (
            <option key={m.id} value={m.value}>
              {m.label || m.value}
            </option>
          ))}
        </select>
        <input
          className={input + ' max-w-36'}
          list="part-filter-models"
          aria-label={t('cop.model')}
          placeholder={t('cop.model')}
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            setPage(1);
          }}
        />
        <datalist id="part-filter-models">
          {options.data?.dictionaries?.models.map((m) => (
            <option key={m.id} value={m.value}>
              {m.label || m.value}
            </option>
          ))}
        </datalist>
        <select
          className={input + ' max-w-36'}
          aria-label={t('cop.trackingMode')}
          value={trackingMode}
          onChange={(e) => {
            setTrackingMode(e.target.value);
            setPage(1);
          }}
        >
          <option value="">
            {t('cop.all')} · {t('cop.trackingMode')}
          </option>
          <option value="SERIALIZED">{t('cop.SERIALIZED')}</option>
          <option value="BULK">{t('cop.BULK')}</option>
        </select>
        <select
          className={input + ' max-w-32'}
          aria-label={t('cop.status')}
          value={activeFilter}
          onChange={(e) => {
            setActiveFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">
            {t('cop.all')} · {t('cop.status')}
          </option>
          <option value="true">{t('cop.active')}</option>
          <option value="false">{t('cop.inactive')}</option>
        </select>
        <label className="flex items-center gap-1.5 px-2 text-sm text-gray-600 dark:text-gray-300">
          <input
            type="checkbox"
            checked={lowStock}
            onChange={(e) => {
              setLowStock(e.target.checked);
              setPage(1);
            }}
          />
          {t('cop.lowStockOnly')}
        </label>
        <button className={secondary}>{t('cop.search')}</button>
        {hasFilters && (
          <button type="button" className={secondary} onClick={resetFilters}>
            {t('cop.resetFilters')}
          </button>
        )}
      </form>
      {parts.isError && <Failure error={parts.error} retry={parts.refetch} />}
      {deleteMut.isError && <Failure error={deleteMut.error} />}
      <div className={panel + ' overflow-x-auto'}>
        <table className="w-full text-left text-sm">
          <thead className="border-b text-gray-500">
            <tr>
              {[
                'sku',
                'name',
                'category',
                'model',
                'trackingMode',
                'totalStock',
                'minimumStock',
                'status',
              ].map((k) => (
                <th key={k} className="pb-3 pr-4">
                  {t('cop.' + k)}
                </th>
              ))}
              {has('inventory:manage') && (
                <th className="pb-3 text-right">{t('cop.actions')}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {parts.data?.items.map((p) => (
              <tr
                className="border-b border-gray-100 dark:border-gray-800"
                key={p.id}
              >
                <td className="py-3 pr-4 font-mono text-xs">
                  <Link
                    className="text-brand-700 underline dark:text-brand-300"
                    to={'/spare-parts/' + p.id}
                  >
                    {p.sku}
                  </Link>
                </td>
                <td className="pr-4">
                  <div>{p.name}</div>
                  {p.bomPartNumber && (
                    <span className="mr-2 font-mono text-xs text-gray-400">
                      BOM: {p.bomPartNumber}
                    </span>
                  )}
                  {p.partNumber && (
                    <span className="font-mono text-xs text-gray-400">
                      P/N: {p.partNumber}
                    </span>
                  )}
                </td>
                <td className="pr-4 text-xs text-gray-500">
                  {p.category || '—'}
                </td>
                <td className="pr-4 text-xs">
                  {[p.manufacturer, p.model].filter(Boolean).join(' / ') || '—'}
                  {p.compatibleModels && (
                    <span className="block text-gray-400">
                      {p.compatibleModels}
                    </span>
                  )}
                </td>
                <td className="pr-4">
                  <Status value={p.trackingMode || 'BULK'} />
                </td>
                <td
                  className={
                    p.active && p.totalQuantity < p.minimumStock
                      ? 'pr-4 font-semibold text-amber-600'
                      : 'pr-4'
                  }
                >
                  {p.totalQuantity} {p.unit}
                  {p.active && p.totalQuantity < p.minimumStock && (
                    <span className="ml-2 text-xs">{t('cop.lowStock')}</span>
                  )}
                  {(p.unitCounts?.FAULTY || p.unitCounts?.RMA_OUT) ? (
                    <span className="block text-xs font-normal text-gray-400">
                      {p.unitCounts?.FAULTY
                        ? `${t('cop.faultyShort')}:${p.unitCounts.FAULTY} `
                        : ''}
                      {p.unitCounts?.RMA_OUT
                        ? `${t('cop.rmaShort')}:${p.unitCounts.RMA_OUT}`
                        : ''}
                    </span>
                  ) : null}
                </td>
                <td className="pr-4">{p.minimumStock}</td>
                <td className="pr-4">
                  {t(p.active ? 'cop.active' : 'cop.inactive')}
                </td>
                {has('inventory:manage') && (
                  <td className="whitespace-nowrap text-right text-xs">
                    <button
                      type="button"
                      className="mr-3 text-brand-700 hover:underline dark:text-brand-300"
                      onClick={() => setEditingPart(p)}
                    >
                      {t('cop.edit')}
                    </button>
                    <button
                      type="button"
                      className={dangerText}
                      disabled={deleteMut.isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            t('cop.confirmDeletePart', { name: p.name }),
                          )
                        ) {
                          deleteMut.mutate(p.id);
                        }
                      }}
                    >
                      {t('cop.delete')}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {parts.isLoading && <p className="p-4">{t('cop.loading')}</p>}
        {parts.data?.total === 0 && (
          <p className="p-4 text-gray-400">{t('cop.empty')}</p>
        )}
        <Pager page={page} total={parts.data?.total ?? 0} onChange={setPage} />
      </div>
      {creating && (
        <ResourceForm
          title={t('cop.newPart')}
          hint={t('cop.autoSkuHint')}
          fields={createFields}
          initial={{
            active: true,
            trackingMode: 'SERIALIZED',
            unit: t('cop.defaultUnit'),
            minimumStock: 0,
          }}
          onFieldChange={suggestTrackingOnCategoryChange}
          onClose={() => setCreating(false)}
          onSave={async (data) => {
            const response = await api.post<Part>('/spare-parts', data);
            await qc.invalidateQueries({ queryKey: ['cop'] });
            navigate('/spare-parts/' + response.data.id);
          }}
        />
      )}
      {editingPart && (
        <ResourceForm
          title={t('cop.edit') + ' · ' + editingPart.name}
          fields={editFields}
          initial={{ ...editingPart }}
          onClose={() => setEditingPart(null)}
          onSave={async (data) => {
            await api.put('/spare-parts/' + editingPart.id, data);
            await qc.invalidateQueries({ queryKey: ['cop'] });
          }}
        />
      )}
      {importing && (
        <PartImportModal
          dictionaries={options.data?.dictionaries}
          onClose={() => setImporting(false)}
        />
      )}
      {dictOpen && <DictionaryModal onClose={() => setDictOpen(false)} />}
    </>
  );
}

export function PartDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { has } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [unitStatus, setUnitStatus] = useState('');
  const [rmaModal, setRmaModal] = useState<{
    unit: SparePartUnit;
    action: RmaAction;
  } | null>(null);

  const options = useCopQuery<Options>('/platform/options');
  const warehouses = useCopQuery<Warehouse[]>('/warehouses');
  const editFields = usePartFields(options.data, true);
  const part = useCopQuery<Part>('/spare-parts/' + id);
  const ledger = useCopQuery<Page<StockOperation>>('/inventory/operations', {
    sparePartId: id,
    pageSize: 20,
  });
  const units = useCopQuery<Page<SparePartUnit>>('/spare-part-units', {
    sparePartId: id,
    status: unitStatus || undefined,
    pageSize: 50,
  });

  const deleteMut = useMutation({
    mutationFn: () => api.delete('/spare-parts/' + id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['cop'] });
      navigate('/spare-parts');
    },
  });

  if (part.isError) return <Failure error={part.error} retry={part.refetch} />;
  if (!part.data) return <p>{t('cop.loading')}</p>;
  const p = part.data;
  return (
    <>
      <Link
        className="mb-4 inline-block text-sm text-brand-700"
        to="/spare-parts"
      >
        ← {t('cop.parts')}
      </Link>
      <PageHeading title={p.name} hint={p.sku}>
        {has('inventory:manage') && (
          <>
            <button className={button} onClick={() => setEditing(true)}>
              {t('cop.edit')}
            </button>
            <button
              className={secondary + ' text-red-600 dark:text-red-400'}
              disabled={deleteMut.isPending}
              onClick={() => {
                if (
                  window.confirm(t('cop.confirmDeletePart', { name: p.name }))
                ) {
                  deleteMut.mutate();
                }
              }}
            >
              {t('cop.delete')}
            </button>
          </>
        )}
        <Link className={secondary} to={'/inventory?sparePartId=' + id}>
          {t('cop.newOperation')}
        </Link>
      </PageHeading>
      {deleteMut.isError && <Failure error={deleteMut.error} />}
      <div className="grid gap-5 xl:grid-cols-2">
        <section className={panel}>
          <dl className="grid grid-cols-2 gap-4">
            {(
              [
                'sku',
                'category',
                'manufacturer',
                'model',
                'bomPartNumber',
                'partNumber',
                'compatibleModels',
                'trackingMode',
                'unit',
                'minimumStock',
              ] as const
            ).map((k) => (
              <div key={k}>
                <dt className="text-xs text-gray-400">{t('cop.' + k)}</dt>
                <dd className="mt-1 text-sm">
                  {k === 'trackingMode'
                    ? t('cop.' + (p[k] || 'BULK'))
                    : (p[k] ?? '—')}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-5 text-xl font-semibold">
            {t('cop.totalStock')}: {p.totalQuantity} {p.unit}
          </p>
          {p.active && p.totalQuantity < p.minimumStock && (
            <p className="mt-2 text-amber-600">{t('cop.lowStock')}</p>
          )}
          {p.description && (
            <p className="mt-3 text-sm text-gray-500">{p.description}</p>
          )}
          <h2 className="mb-2 mt-6 font-semibold">{t('cop.balances')}</h2>
          {p.balances.map((b) => (
            <div
              className="flex justify-between border-b py-2 text-sm dark:border-gray-800"
              key={b.warehouseId}
            >
              <span>{b.warehouse.name}</span>
              <span>
                {b.quantity} {p.unit}
              </span>
            </div>
          ))}
          {!p.balances.length && (
            <p className="text-sm text-gray-400">{t('cop.empty')}</p>
          )}
        </section>

        <section className={panel}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">
              {t('cop.units')} ({units.data?.total ?? 0})
            </h2>
            <select
              className={input + ' max-w-40'}
              value={unitStatus}
              onChange={(e) => setUnitStatus(e.target.value)}
            >
              <option value="">{t('cop.all')}</option>
              {['IN_STOCK', 'INSTALLED', 'FAULTY', 'RMA_OUT', 'SCRAPPED'].map(
                (st) => (
                  <option key={st} value={st}>
                    {t('cop.' + st)}
                  </option>
                ),
              )}
            </select>
          </div>
          {units.isError && <Failure error={units.error} />}
          <ul className="max-h-96 space-y-2 overflow-y-auto text-sm">
            {units.data?.items.map((u) => (
              <li
                key={u.id}
                className="rounded-lg border border-gray-100 p-2.5 dark:border-gray-800"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium">
                    {u.serialNumber}
                  </span>
                  <Status value={u.status} />
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  {u.warehouse?.name || u.datacenter?.name || '—'}
                  {u.asset ? ` · ${u.asset.code || u.asset.name}` : ''}
                  {u.slotLocation ? ` · ${u.slotLocation}` : ''}
                  {u.rmaNumber ? ` · RMA: ${u.rmaNumber}` : ''}
                  {u.replacedBySerial ? ` → ${u.replacedBySerial}` : ''}
                </p>
                {has('inventory:manage') && (
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    {u.status === 'INSTALLED' && (
                      <button
                        type="button"
                        className="text-amber-600 hover:underline"
                        onClick={() =>
                          setRmaModal({ unit: u, action: 'MARK_FAULTY' })
                        }
                      >
                        {t('cop.markFaulty')}
                      </button>
                    )}
                    {u.status === 'FAULTY' && (
                      <button
                        type="button"
                        className="text-brand-700 hover:underline dark:text-brand-300"
                        onClick={() =>
                          setRmaModal({ unit: u, action: 'START_RMA' })
                        }
                      >
                        {t('cop.startRma')}
                      </button>
                    )}
                    {(u.status === 'RMA_OUT' || u.status === 'FAULTY') && (
                      <>
                        <button
                          type="button"
                          className="text-brand-700 hover:underline dark:text-brand-300"
                          onClick={() =>
                            setRmaModal({
                              unit: u,
                              action: 'RECEIVE_REPLACEMENT',
                            })
                          }
                        >
                          {t('cop.receiveReplacement')}
                        </button>
                        <button
                          type="button"
                          className={dangerText}
                          onClick={() =>
                            setRmaModal({ unit: u, action: 'SCRAP' })
                          }
                        >
                          {t('cop.scrapUnit')}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {units.data?.total === 0 && (
            <p className="text-sm text-gray-400">{t('cop.empty')}</p>
          )}
        </section>

        <Files kind="spare_part" id={id} canWrite={has('inventory:manage')} />
        <section className={panel}>
          <h2 className="mb-3 font-semibold">{t('cop.operations')}</h2>
          {ledger.isError && <Failure error={ledger.error} />}
          <ul className="space-y-3 text-sm">
            {ledger.data?.items.map((op) => (
              <li key={op.id}>
                <div className="flex justify-between">
                  <span>
                    {t('cop.' + op.type)} · {op.actorName}
                  </span>
                  <span className="text-xs text-gray-400">
                    {op.createdAt.slice(0, 10)}
                  </span>
                </div>
                <p className="text-gray-500">
                  {op.datacenter ? `[${op.datacenter.name}] ` : ''}
                  {op.reason}
                </p>
                {op.returnedFaultySerial && (
                  <p className="font-mono text-xs text-amber-600">
                    {t('cop.returnedFaultySerial')}: {op.returnedFaultySerial}
                  </p>
                )}
                {op.movements.map((m) => (
                  <p key={m.id}>
                    {m.warehouse.name}: {m.before} → {m.after} (
                    {m.delta > 0 ? '+' : ''}
                    {m.delta})
                  </p>
                ))}
              </li>
            ))}
          </ul>
          {ledger.data?.total === 0 && (
            <p className="text-sm text-gray-400">{t('cop.empty')}</p>
          )}
          <Link
            className="mt-3 inline-block text-sm text-brand-700 underline"
            to={'/inventory?sparePartId=' + id}
          >
            {t('cop.operations')} →
          </Link>
        </section>
        <Activity kind="spare_part" id={id} />
      </div>
      {editing && (
        <ResourceForm
          title={t('cop.edit') + ' · ' + p.name}
          fields={editFields}
          initial={{ ...p }}
          onClose={() => setEditing(false)}
          onSave={async (data) => {
            await api.put('/spare-parts/' + id, data);
            await qc.invalidateQueries({ queryKey: ['cop'] });
          }}
        />
      )}
      {rmaModal && (
        <UnitRmaModal
          unit={rmaModal.unit}
          action={rmaModal.action}
          warehouses={warehouses.data ?? []}
          onClose={() => setRmaModal(null)}
        />
      )}
    </>
  );
}
