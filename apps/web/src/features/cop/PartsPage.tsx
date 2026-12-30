import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useAuth } from '../../stores/auth';
import {
  DictionaryItem,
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
  ActiveFilterBar,
  Activity,
  ColumnFilterHeader,
  Field,
  Files,
  Failure,
  FilterOption,
  InlineSearchInput,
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

function mergeFilterOptions(
  dictItems: DictionaryItem[] = [],
  facetValues: string[] = [],
): FilterOption[] {
  const seen = new Map<string, FilterOption>();
  for (const item of dictItems) {
    const key = item.value.trim().toLowerCase();
    if (!key) continue;
    seen.set(key, {
      value: item.value,
      label:
        item.label && item.label !== item.value
          ? `${item.value} (${item.label})`
          : item.value,
    });
  }
  for (const raw of facetValues) {
    const v = raw.trim();
    const key = v.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.set(key, { value: v, label: v });
  }
  return Array.from(seen.values());
}

function usePartFields(
  options?: Options,
  warehouses: Warehouse[] = [],
  editing?: boolean,
): Field[] {
  const { t } = useTranslation();
  const dicts = options?.dictionaries;
  const warehouseOptions = warehouses
    .filter((w) => w.active || editing)
    .map((w) => ({
      value: w.id,
      label: `${w.name} (${w.code})${w.active ? '' : ' · ' + t('cop.inactive')}`,
    }));
  return [
    { key: 'name', required: true },
    {
      key: 'warehouseId',
      type: 'select',
      required: true,
      options: warehouseOptions,
    },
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
    [warehouseFilter, setWarehouseFilter] = useState(''),
    [category, setCategory] = useState(''),
    [manufacturer, setManufacturer] = useState(''),
    [model, setModel] = useState(''),
    [compatibleModel, setCompatibleModel] = useState(''),
    [activeFilter, setActiveFilter] = useState(''),
    [lowStock, setLowStock] = useState(false),
    [page, setPage] = useState(1),
    [creating, setCreating] = useState(false),
    [importing, setImporting] = useState(false),
    [editingPart, setEditingPart] = useState<Part | null>(null),
    [dictOpen, setDictOpen] = useState(false);

  const options = useCopQuery<Options>('/platform/options');
  const warehouses = useCopQuery<Warehouse[]>('/warehouses');
  const activeWarehouses = useMemo(
    () => (warehouses.data ?? []).filter((w) => w.active),
    [warehouses.data],
  );
  const createFields = usePartFields(options.data, warehouses.data ?? [], false);
  const editFields = usePartFields(options.data, warehouses.data ?? [], true);

  const parts = useCopQuery<Page<Part>>('/spare-parts', {
    search: search || undefined,
    warehouseId: warehouseFilter || undefined,
    category: category || undefined,
    manufacturer: manufacturer || undefined,
    model: model || undefined,
    compatibleModel: compatibleModel || undefined,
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
    setWarehouseFilter('');
    setCategory('');
    setManufacturer('');
    setModel('');
    setCompatibleModel('');
    setActiveFilter('');
    setLowStock(false);
    setPage(1);
  };

  const warehouseOptions = useMemo(
    () =>
      (warehouses.data ?? []).map((w) => ({
        value: w.id,
        label: `${w.name} (${w.code})`,
      })),
    [warehouses.data],
  );

  const categoryOptions = useMemo(
    () =>
      mergeFilterOptions(
        options.data?.dictionaries?.categories,
        parts.data?.facets?.categories,
      ),
    [options.data?.dictionaries?.categories, parts.data?.facets?.categories],
  );
  const manufacturerOptions = useMemo(
    () =>
      mergeFilterOptions(
        options.data?.dictionaries?.manufacturers,
        parts.data?.facets?.manufacturers,
      ),
    [
      options.data?.dictionaries?.manufacturers,
      parts.data?.facets?.manufacturers,
    ],
  );
  const modelOptions = useMemo(
    () =>
      mergeFilterOptions(
        options.data?.dictionaries?.models,
        parts.data?.facets?.models,
      ),
    [options.data?.dictionaries?.models, parts.data?.facets?.models],
  );
  const compatibleModelOptions = useMemo(
    () =>
      mergeFilterOptions([], parts.data?.facets?.compatibleModels),
    [parts.data?.facets?.compatibleModels],
  );

  const activeTags: { key: string; label: string; clear: () => void }[] = [];
  if (search)
    activeTags.push({
      key: 'search',
      label: `${t('cop.search')}: ${search}`,
      clear: () => {
        setDraft('');
        setSearch('');
        setPage(1);
      },
    });
  if (warehouseFilter)
    activeTags.push({
      key: 'warehouse',
      label: `${t('cop.warehouseId')}: ${warehouses.data?.find((w) => w.id === warehouseFilter)?.name || warehouseFilter}`,
      clear: () => {
        setWarehouseFilter('');
        setPage(1);
      },
    });
  if (category)
    activeTags.push({
      key: 'category',
      label: `${t('cop.category')}: ${category}`,
      clear: () => {
        setCategory('');
        setPage(1);
      },
    });
  if (manufacturer)
    activeTags.push({
      key: 'manufacturer',
      label: `${t('cop.manufacturer')}: ${manufacturer}`,
      clear: () => {
        setManufacturer('');
        setPage(1);
      },
    });
  if (model)
    activeTags.push({
      key: 'model',
      label: `${t('cop.model')}: ${model}`,
      clear: () => {
        setModel('');
        setPage(1);
      },
    });
  if (compatibleModel)
    activeTags.push({
      key: 'compatibleModel',
      label: `${t('cop.compatibleModels')}: ${compatibleModel}`,
      clear: () => {
        setCompatibleModel('');
        setPage(1);
      },
    });
  if (lowStock)
    activeTags.push({
      key: 'lowStock',
      label: t('cop.lowStockOnly'),
      clear: () => {
        setLowStock(false);
        setPage(1);
      },
    });
  if (activeFilter)
    activeTags.push({
      key: 'active',
      label: `${t('cop.status')}: ${t(activeFilter === 'true' ? 'cop.active' : 'cop.inactive')}`,
      clear: () => {
        setActiveFilter('');
        setPage(1);
      },
    });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold">{t('cop.parts')}</h1>
          {parts.data && (
            <span className="text-sm text-gray-400">{parts.data.total}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <InlineSearchInput
            value={draft}
            placeholder={t('cop.partSearchPlaceholder')}
            ariaLabel={t('cop.search')}
            clearLabel={t('cop.resetFilters')}
            onChange={(val) => {
              setDraft(val);
              if (!val.trim() && search) {
                setSearch('');
                setPage(1);
              }
            }}
            onSubmit={(val) => {
              setSearch(val);
              setPage(1);
            }}
            onClear={() => {
              setDraft('');
              setSearch('');
              setPage(1);
            }}
          />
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
        </div>
      </div>

      <ActiveFilterBar
        tags={activeTags}
        resetLabel={t('cop.resetFilters')}
        onReset={resetFilters}
      />

      {parts.isError && <Failure error={parts.error} retry={parts.refetch} />}
      {deleteMut.isError && <Failure error={deleteMut.error} />}
      <div className={panel + ' overflow-x-auto'}>
        <table className="w-full text-left text-sm">
          <thead className="border-b text-xs text-gray-500">
            <tr>
              <th className="whitespace-nowrap pb-2.5 pr-4">{t('cop.sku')}</th>
              <th className="whitespace-nowrap pb-2.5 pr-4">{t('cop.name')}</th>
              <ColumnFilterHeader
                label={t('cop.warehouseId')}
                value={warehouseFilter}
                options={warehouseOptions}
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setWarehouseFilter(v);
                  setPage(1);
                }}
              />
              <ColumnFilterHeader
                label={t('cop.category')}
                value={category}
                options={categoryOptions}
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setCategory(v);
                  setPage(1);
                }}
              />
              <ColumnFilterHeader
                label={t('cop.manufacturer')}
                value={manufacturer}
                options={manufacturerOptions}
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setManufacturer(v);
                  setPage(1);
                }}
              />
              <ColumnFilterHeader
                label={t('cop.model')}
                value={model}
                options={modelOptions}
                allowText
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setModel(v);
                  setPage(1);
                }}
              />
              <ColumnFilterHeader
                label={t('cop.compatibleModels')}
                value={compatibleModel}
                options={compatibleModelOptions}
                allowText
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setCompatibleModel(v);
                  setPage(1);
                }}
              />
              <th className="whitespace-nowrap pb-2.5 pr-4">
                {t('cop.bomPartNumber')}
              </th>
              <th className="whitespace-nowrap pb-2.5 pr-4">
                {t('cop.partNumber')}
              </th>
              <ColumnFilterHeader
                label={t('cop.totalStock')}
                value={lowStock ? 'low' : ''}
                options={[{ value: 'low', label: t('cop.lowStockOnly') }]}
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setLowStock(v === 'low');
                  setPage(1);
                }}
              />
              <th className="whitespace-nowrap pb-2.5 pr-4">
                {t('cop.minimumStock')}
              </th>
              <ColumnFilterHeader
                label={t('cop.status')}
                value={activeFilter}
                options={[
                  { value: 'true', label: t('cop.active') },
                  { value: 'false', label: t('cop.inactive') },
                ]}
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setActiveFilter(v);
                  setPage(1);
                }}
              />
              {has('inventory:manage') && (
                <th className="whitespace-nowrap pb-2.5 text-right">
                  {t('cop.actions')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {parts.data?.items.map((p) => (
              <tr
                className="border-b border-gray-100 hover:bg-gray-50/60 dark:border-gray-800 dark:hover:bg-gray-800/40"
                key={p.id}
              >
                <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs">
                  <Link
                    className="text-brand-700 underline dark:text-brand-300"
                    to={'/spare-parts/' + p.id}
                  >
                    {p.sku}
                  </Link>
                </td>
                <td className="min-w-44 py-2.5 pr-4 font-medium">{p.name}</td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-gray-600 dark:text-gray-300">
                  {p.warehouse?.name || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-gray-600 dark:text-gray-300">
                  {p.category || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-gray-600 dark:text-gray-300">
                  {p.manufacturer || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                  {p.model || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-gray-600 dark:text-gray-300">
                  {p.compatibleModels || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs text-gray-600 dark:text-gray-300">
                  {p.bomPartNumber || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs text-gray-600 dark:text-gray-300">
                  {p.partNumber || '—'}
                </td>
                <td
                  className={
                    'whitespace-nowrap py-2.5 pr-4 tabular-nums ' +
                    (p.active && p.totalQuantity < p.minimumStock
                      ? 'font-semibold text-amber-600'
                      : '')
                  }
                >
                  {p.totalQuantity} {p.unit}
                  {p.active && p.totalQuantity < p.minimumStock && (
                    <span className="ml-1.5 text-xs">{t('cop.lowStock')}</span>
                  )}
                  {p.unitCounts?.FAULTY || p.unitCounts?.RMA_OUT ? (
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
                <td className="whitespace-nowrap py-2.5 pr-4 tabular-nums">
                  {p.minimumStock}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                  {t(p.active ? 'cop.active' : 'cop.inactive')}
                </td>
                {has('inventory:manage') && (
                  <td className="whitespace-nowrap py-2.5 text-right text-xs">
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
          hint={
            activeWarehouses.length === 0
              ? t('cop.noActiveWarehouse')
              : t('cop.autoSkuHint')
          }
          fields={createFields}
          initial={{
            active: true,
            warehouseId:
              activeWarehouses.length === 1 ? activeWarehouses[0].id : '',
            unit: t('cop.defaultUnit'),
            minimumStock: 0,
          }}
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
          warehouses={warehouses.data ?? []}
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
  const editFields = usePartFields(options.data, warehouses.data ?? [], true);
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
        {(has('inventory:operate') || has('inventory:manage')) && (
          <Link className={secondary} to={'/inventory?sparePartId=' + id}>
            {t('cop.newOperation')}
          </Link>
        )}
      </PageHeading>
      {deleteMut.isError && <Failure error={deleteMut.error} />}
      <div className="grid gap-5 xl:grid-cols-2">
        <section className={panel}>
          <dl className="grid grid-cols-2 gap-4">
            <div>
              <dt className="text-xs text-gray-400">{t('cop.warehouseId')}</dt>
              <dd className="mt-1 text-sm">{p.warehouse?.name ?? '—'}</dd>
            </div>
            {(
              [
                'sku',
                'category',
                'manufacturer',
                'model',
                'bomPartNumber',
                'partNumber',
                'compatibleModels',
                'unit',
                'minimumStock',
              ] as const
            ).map((k) => (
              <div key={k}>
                <dt className="text-xs text-gray-400">{t('cop.' + k)}</dt>
                <dd className="mt-1 text-sm">{p[k] ?? '—'}</dd>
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
                {(has('inventory:operate') || has('inventory:manage')) && (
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
