import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useAuth } from '../../stores/auth';
import { inventoryView } from '../../lib/business-navigation';
import {
  Asset,
  Balance,
  Options,
  Page,
  Part,
  SparePartUnit,
  StockOperation,
  Warehouse,
  exportCSV,
  useCopCatalogue,
  useCopQuery,
} from './api';
import { requestId } from './ids';
import FaultyUnitModal from './FaultyUnitModal';
import StockOperationModal from './StockOperationModal';
import UnitRmaModal, { type RmaAction } from './UnitRmaModal';
import {
  ActiveFilterBar,
  ColumnFilterHeader,
  Failure,
  Field,
  InlineSearchInput,
  Pager,
  ResourceForm,
  Status,
  button,
  dangerText,
  panel,
  secondary,
} from './ui';

export default function InventoryPage() {
  const { t } = useTranslation();
  const { has } = useAuth();
  const canOperate = has('inventory:operate') || has('inventory:manage');
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = inventoryView(params);
  const isWarehousesView = tab === 'warehouses' || tab === 'balances';
  const rawPage = Number(params.get('page') || 1);
  const page =
    Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 1000000
      ? rawPage
      : 1;
  const warehouseId = params.get('warehouseId') || '';
  const sparePartId = params.get('sparePartId') || '';
  const datacenterId = params.get('datacenterId') || '';
  const unitStatus = params.get('status') || '';
  const opType = params.get('type') || '';
  const search = params.get('search') || '';
  const [searchDraft, setSearchDraft] = useState(search);

  const updateFilters = (changes: Record<string, string>) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('page');
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });
  };
  const resetFilters = () => {
    setSearchDraft('');
    updateFilters({
      search: '',
      warehouseId: '',
      sparePartId: '',
      datacenterId: '',
      status: '',
      type: '',
    });
  };
  const setPage = (value: number) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value === 1) next.delete('page');
      else next.set('page', String(value));
      return next;
    });

  const [operationOpen, setOperationOpen] = useState(false),
    [faultyOpen, setFaultyOpen] = useState(false),
    [editingWarehouse, setEditingWarehouse] = useState<
      Warehouse | null | undefined
    >(undefined),
    [reverse, setReverse] = useState<StockOperation | null>(null),
    [rmaModal, setRmaModal] = useState<{
      unit: SparePartUnit;
      action: RmaAction;
    } | null>(null);

  const warehouses = useCopQuery<Warehouse[]>('/warehouses');
  const options = useCopQuery<Options>('/platform/options');
  const parts = useCopCatalogue<Part>('/spare-parts');
  const assets = useCopCatalogue<Asset>('/assets', has('asset:read'));
  const tickets = useCopCatalogue<{
    id: string;
    ticketNo: string;
    title: string;
  }>('/tickets', has('ticket:read'));

  const opFilter = {
    page,
    warehouseId: warehouseId || undefined,
    sparePartId: sparePartId || undefined,
    datacenterId: datacenterId || undefined,
    type: opType || undefined,
    search: search || undefined,
  };
  const balanceFilter = {
    page,
    warehouseId: warehouseId || undefined,
    sparePartId: sparePartId || undefined,
    search: search || undefined,
  };
  const unitFilter = {
    page,
    warehouseId: warehouseId || undefined,
    sparePartId: sparePartId || undefined,
    datacenterId: datacenterId || undefined,
    status: unitStatus || undefined,
    search: search || undefined,
  };

  const operations = useCopQuery<Page<StockOperation>>(
    '/inventory/operations',
    opFilter,
    tab === 'operations',
  );
  const balances = useCopQuery<Page<Balance>>(
    '/inventory/balances',
    balanceFilter,
    isWarehousesView,
  );
  const units = useCopQuery<Page<SparePartUnit>>(
    '/spare-part-units',
    unitFilter,
    tab === 'units',
  );

  const exporting = useMutation({
    mutationFn: () =>
      exportCSV('/inventory/export', opFilter, 'greenstor-stock-ledger.csv'),
  });

  const deleteWarehouseMut = useMutation({
    mutationFn: (id: string) => api.delete('/warehouses/' + id),
    onSuccess: async (_data, deletedId) => {
      if (warehouseId === deletedId) updateFilters({ warehouseId: '' });
      await qc.invalidateQueries({ queryKey: ['cop'] });
    },
  });

  const warehouseFields: Field[] = [
    { key: 'code', label: 'warehouseCode', required: true },
    { key: 'name', required: true },
    { key: 'location' },
    {
      key: 'departmentId',
      type: 'select',
      options: options.data?.departments
        .filter((d) => d.active)
        .map((d) => ({ value: d.id, label: d.name })),
    },
    { key: 'active', type: 'checkbox' },
  ];

  const warehouseOptions = useMemo(
    () =>
      (warehouses.data ?? []).map((w) => ({
        value: w.id,
        label: `${w.name} (${w.code})`,
      })),
    [warehouses.data],
  );
  const partOptions = useMemo(
    () =>
      (parts.data ?? []).map((p) => ({
        value: p.id,
        label: `${p.sku} · ${p.name}`,
      })),
    [parts.data],
  );
  const siteOptions = useMemo(
    () =>
      (options.data?.datacenters ?? []).map((dc) => ({
        value: dc.id,
        label: dc.name,
      })),
    [options.data?.datacenters],
  );
  const opTypeOptions = useMemo(
    () =>
      ['RECEIVE', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST', 'REVERSAL'].map(
        (v) => ({ value: v, label: t('cop.' + v) }),
      ),
    [t],
  );
  const unitStatusOptions = useMemo(
    () =>
      ['IN_STOCK', 'INSTALLED', 'FAULTY', 'RMA_OUT', 'SCRAPPED'].map((st) => ({
        value: st,
        label: t('cop.' + st),
      })),
    [t],
  );

  const activeTags: { key: string; label: string; clear: () => void }[] = [];
  if (search)
    activeTags.push({
      key: 'search',
      label: `${t('cop.search')}: ${search}`,
      clear: () => {
        setSearchDraft('');
        updateFilters({ search: '' });
      },
    });
  if (warehouseId)
    activeTags.push({
      key: 'warehouse',
      label: `${t('cop.warehouse')}: ${warehouses.data?.find((w) => w.id === warehouseId)?.name || warehouseId}`,
      clear: () => updateFilters({ warehouseId: '' }),
    });
  if (sparePartId)
    activeTags.push({
      key: 'part',
      label: `${t('cop.parts')}: ${parts.data?.find((p) => p.id === sparePartId)?.name || sparePartId}`,
      clear: () => updateFilters({ sparePartId: '' }),
    });
  if (datacenterId && (tab === 'operations' || tab === 'units'))
    activeTags.push({
      key: 'site',
      label: `${t('cop.targetSite')}: ${options.data?.datacenters.find((d) => d.id === datacenterId)?.name || datacenterId}`,
      clear: () => updateFilters({ datacenterId: '' }),
    });
  if (opType && tab === 'operations')
    activeTags.push({
      key: 'type',
      label: `${t('cop.operationType')}: ${t('cop.' + opType)}`,
      clear: () => updateFilters({ type: '' }),
    });
  if (unitStatus && tab === 'units')
    activeTags.push({
      key: 'status',
      label: `${t('cop.status')}: ${t('cop.' + unitStatus)}`,
      clear: () => updateFilters({ status: '' }),
    });

  const stock = operations.data;
  const currentTotal =
    tab === 'operations'
      ? stock?.total
      : tab === 'units'
        ? units.data?.total
        : balances.data?.total;
  const searchPlaceholder =
    tab === 'operations'
      ? t('cop.ledgerSearchPlaceholder')
      : tab === 'units'
        ? t('cop.unitsSearchPlaceholder')
        : t('cop.warehousesSearchPlaceholder');

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold">
            {t('cop.' + (isWarehousesView ? 'warehouses' : tab))}
          </h1>
          {currentTotal !== undefined && (
            <span className="text-sm text-gray-400">{currentTotal}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <InlineSearchInput
            value={searchDraft}
            placeholder={searchPlaceholder}
            ariaLabel={t('cop.search')}
            clearLabel={t('cop.resetFilters')}
            onChange={(val) => {
              setSearchDraft(val);
              if (!val.trim() && search) updateFilters({ search: '' });
            }}
            onSubmit={(val) => updateFilters({ search: val })}
            onClear={() => {
              setSearchDraft('');
              updateFilters({ search: '' });
            }}
          />
          {tab === 'operations' && (
            <>
              <button
                type="button"
                className={secondary}
                disabled={exporting.isPending}
                onClick={() => exporting.mutate()}
              >
                {t('cop.export')}
              </button>
              {canOperate && (
                <button
                  type="button"
                  className={button}
                  onClick={() => setOperationOpen(true)}
                >
                  {t('cop.newOperation')}
                </button>
              )}
            </>
          )}
          {tab === 'units' && canOperate && (
            <button
              type="button"
              className={button}
              onClick={() => setFaultyOpen(true)}
            >
              {t('cop.registerFaultyUnit')}
            </button>
          )}
          {isWarehousesView && has('inventory:manage') && (
            <button
              type="button"
              className={button}
              onClick={() => setEditingWarehouse(null)}
            >
              {t('cop.newWarehouse')}
            </button>
          )}
        </div>
      </div>

      <ActiveFilterBar
        tags={activeTags}
        resetLabel={t('cop.resetFilters')}
        onReset={resetFilters}
      />

      {exporting.isError && <Failure error={exporting.error} />}
      {deleteWarehouseMut.isError && (
        <Failure error={deleteWarehouseMut.error} />
      )}
      {warehouses.isError && (
        <Failure error={warehouses.error} retry={warehouses.refetch} />
      )}

      {tab === 'operations' && (
        <div className={panel + ' overflow-x-auto'}>
          {operations.isError && (
            <Failure error={operations.error} retry={operations.refetch} />
          )}
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs text-gray-500">
              <tr>
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.time')}
                </th>
                <ColumnFilterHeader
                  label={t('cop.operationType')}
                  value={opType}
                  options={opTypeOptions}
                  allLabel={t('cop.all')}
                  filterPlaceholder={t('cop.filterPlaceholder')}
                  onChange={(v) => updateFilters({ type: v })}
                />
                <ColumnFilterHeader
                  label={t('cop.parts')}
                  value={sparePartId}
                  options={partOptions}
                  allLabel={t('cop.all')}
                  filterPlaceholder={t('cop.filterPlaceholder')}
                  onChange={(v) => updateFilters({ sparePartId: v })}
                />
                <ColumnFilterHeader
                  label={t('cop.warehouse')}
                  value={warehouseId}
                  options={warehouseOptions}
                  allLabel={t('cop.all')}
                  filterPlaceholder={t('cop.filterPlaceholder')}
                  onChange={(v) => updateFilters({ warehouseId: v })}
                />
                <ColumnFilterHeader
                  label={t('cop.targetSite')}
                  value={datacenterId}
                  options={siteOptions}
                  allLabel={t('cop.all')}
                  filterPlaceholder={t('cop.filterPlaceholder')}
                  onChange={(v) => updateFilters({ datacenterId: v })}
                />
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.delta')}
                </th>
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.before')}
                </th>
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.after')}
                </th>
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.actor')}
                </th>
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.reason')}
                </th>
                <th className="pb-2.5" />
              </tr>
            </thead>
            <tbody>
              {stock?.items.flatMap((op) =>
                op.movements.map((m, index) => (
                  <tr
                    className="border-b border-gray-100 align-top hover:bg-gray-50/60 dark:border-gray-800 dark:hover:bg-gray-800/40"
                    key={m.id}
                  >
                    <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                      {op.createdAt.slice(0, 10)}{' '}
                      <span className="text-gray-400">
                        {op.createdAt.slice(11, 16)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4">
                      {t('cop.' + op.type)}
                      {op.reversedBy && (
                        <span className="ml-1 text-xs text-gray-400">
                          ({t('cop.REVERSAL')} ✓)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4">
                      <Link
                        className="font-mono text-xs text-brand-700 underline dark:text-brand-300"
                        to={'/spare-parts/' + op.sparePart.id}
                      >
                        {op.sparePart.sku}
                      </Link>
                      <span className="ml-2 text-xs text-gray-600 dark:text-gray-300">
                        {op.sparePart.name}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                      {m.warehouse.name}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                      {op.datacenter?.name || '—'}
                    </td>
                    <td
                      className={
                        'whitespace-nowrap py-2.5 pr-4 tabular-nums font-medium ' +
                        (m.delta > 0
                          ? 'text-emerald-600'
                          : m.delta < 0
                            ? 'text-amber-600'
                            : '')
                      }
                    >
                      {m.delta > 0 ? '+' : ''}
                      {m.delta}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 tabular-nums text-xs text-gray-500">
                      {m.before}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 tabular-nums text-xs">
                      {m.after}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                      {op.actorName}
                    </td>
                    <td className="min-w-44 py-2.5 pr-4 text-xs">
                      <p>{op.reason}</p>
                      {op.returnedFaultySerial && (
                        <p className="font-mono text-amber-600">
                          {t('cop.returnedFaultySerial')}:{' '}
                          {op.returnedFaultySerial}
                        </p>
                      )}
                      {op.asset && has('asset:read') && (
                        <Link
                          className="mr-2 text-brand-700 dark:text-brand-300"
                          to={'/assets/' + op.asset.id}
                        >
                          {op.asset.code || op.asset.name}
                        </Link>
                      )}
                      {op.ticket && (
                        <Link
                          className="text-brand-700 dark:text-brand-300"
                          to={'/tickets/' + op.ticket.id}
                        >
                          {op.ticket.ticketNo}
                        </Link>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2.5 text-right text-xs">
                      {index === 0 &&
                        has('inventory:manage') &&
                        !op.reversedBy &&
                        op.type !== 'REVERSAL' && (
                          <button
                            type="button"
                            className="text-gray-500 hover:text-gray-900 hover:underline dark:hover:text-gray-200"
                            onClick={() => setReverse(op)}
                          >
                            {t('cop.REVERSAL')}
                          </button>
                        )}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
          {stock?.total === 0 && (
            <p className="p-4 text-gray-400">{t('cop.empty')}</p>
          )}
          {operations.isLoading && <p className="p-4">{t('cop.loading')}</p>}
          <Pager page={page} total={stock?.total ?? 0} onChange={setPage} />
        </div>
      )}

      {tab === 'units' && (
        <div className={panel + ' overflow-x-auto'}>
          {units.isError && <Failure error={units.error} retry={units.refetch} />}
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs text-gray-500">
              <tr>
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.serialNumber')}
                </th>
                <ColumnFilterHeader
                  label={t('cop.parts')}
                  value={sparePartId}
                  options={partOptions}
                  allLabel={t('cop.all')}
                  filterPlaceholder={t('cop.filterPlaceholder')}
                  onChange={(v) => updateFilters({ sparePartId: v })}
                />
                <ColumnFilterHeader
                  label={t('cop.status')}
                  value={unitStatus}
                  options={unitStatusOptions}
                  allLabel={t('cop.all')}
                  filterPlaceholder={t('cop.filterPlaceholder')}
                  onChange={(v) => updateFilters({ status: v })}
                />
                <ColumnFilterHeader
                  label={t('cop.warehouse')}
                  value={warehouseId}
                  options={warehouseOptions}
                  allLabel={t('cop.all')}
                  filterPlaceholder={t('cop.filterPlaceholder')}
                  onChange={(v) => updateFilters({ warehouseId: v })}
                />
                <ColumnFilterHeader
                  label={t('cop.targetSite')}
                  value={datacenterId}
                  options={siteOptions}
                  allLabel={t('cop.all')}
                  filterPlaceholder={t('cop.filterPlaceholder')}
                  onChange={(v) => updateFilters({ datacenterId: v })}
                />
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.targetDevice')}
                </th>
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.rmaNumber')}
                </th>
                <th className="whitespace-nowrap pb-2.5 pr-4">
                  {t('cop.warrantyUntil')}
                </th>
                {canOperate && (
                  <th className="whitespace-nowrap pb-2.5 text-right">
                    {t('cop.rmaAction')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {units.data?.items.map((u) => (
                <tr
                  key={u.id}
                  className="border-b border-gray-100 hover:bg-gray-50/60 dark:border-gray-800 dark:hover:bg-gray-800/40"
                >
                  <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs font-medium">
                    <div>{u.serialNumber}</div>
                    {u.replacedBySerial && (
                      <span className="text-gray-400">
                        → {u.replacedBySerial}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4">
                    <Link
                      className="font-mono text-xs text-brand-700 underline dark:text-brand-300"
                      to={'/spare-parts/' + u.sparePart.id}
                    >
                      {u.sparePart.sku}
                    </Link>
                    <span className="ml-2 text-xs text-gray-600 dark:text-gray-300">
                      {u.sparePart.name}
                    </span>
                  </td>
                  <td className="whitespace-nowrap py-2.5 pr-4">
                    <Status value={u.status} />
                  </td>
                  <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                    {u.warehouse?.name || '—'}
                  </td>
                  <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                    {u.datacenter?.name || '—'}
                  </td>
                  <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                    {u.asset ? (
                      <Link
                        className="text-brand-700 underline dark:text-brand-300"
                        to={'/assets/' + u.asset.id}
                      >
                        {u.asset.code || u.asset.name}
                      </Link>
                    ) : (
                      '—'
                    )}
                    {u.slotLocation && (
                      <span className="ml-1.5 text-gray-400">
                        {u.slotLocation}
                      </span>
                    )}
                    {u.ticket && (
                      <Link
                        className="ml-1.5 text-brand-700 dark:text-brand-300"
                        to={'/tickets/' + u.ticket.id}
                      >
                        {u.ticket.ticketNo}
                      </Link>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs">
                    {u.rmaNumber || '—'}
                    {u.rmaVendor && (
                      <span className="ml-1.5 font-sans text-gray-400">
                        {u.rmaVendor}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                    {u.warrantyUntil?.slice(0, 10) || '—'}
                  </td>
                  {canOperate && (
                    <td className="whitespace-nowrap py-2.5 text-right text-xs">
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
                          className="mr-2 text-brand-700 hover:underline dark:text-brand-300"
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
                            className="mr-2 text-brand-700 hover:underline dark:text-brand-300"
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
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {units.data?.total === 0 && (
            <p className="p-4 text-gray-400">{t('cop.empty')}</p>
          )}
          {units.isLoading && <p className="p-4">{t('cop.loading')}</p>}
          <Pager
            page={page}
            total={units.data?.total ?? 0}
            onChange={setPage}
          />
        </div>
      )}

      {isWarehousesView && (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {warehouses.data?.map((w) => {
              const selected = warehouseId === w.id;
              return (
                <section
                  className={
                    panel +
                    ' cursor-pointer p-4 transition ' +
                    (selected
                      ? 'border-brand-500 ring-1 ring-brand-500'
                      : 'hover:border-gray-300 dark:hover:border-gray-700')
                  }
                  key={w.id}
                  onClick={() =>
                    updateFilters({ warehouseId: selected ? '' : w.id })
                  }
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-semibold">{w.name}</h2>
                      <p className="mt-1 text-xs text-gray-500">
                        {w.code} · {t(w.active ? 'cop.active' : 'cop.inactive')}
                      </p>
                    </div>
                    {has('inventory:manage') && (
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          className="text-brand-700 hover:underline dark:text-brand-300"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingWarehouse(w);
                          }}
                        >
                          {t('cop.edit')}
                        </button>
                        <button
                          type="button"
                          className={dangerText}
                          disabled={deleteWarehouseMut.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (
                              window.confirm(
                                t('cop.confirmDeleteWarehouse', {
                                  name: w.name,
                                }),
                              )
                            ) {
                              deleteWarehouseMut.mutate(w.id);
                            }
                          }}
                        >
                          {t('cop.delete')}
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="mt-2 text-xs text-gray-500">
                    {w.location || '—'}
                  </p>
                </section>
              );
            })}
          </div>
          {warehouses.data?.length === 0 && (
            <p className="text-gray-400">{t('cop.empty')}</p>
          )}
          <div className={panel + ' overflow-x-auto'}>
            {balances.isError && (
              <Failure error={balances.error} retry={balances.refetch} />
            )}
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs text-gray-500">
                <tr>
                  <ColumnFilterHeader
                    label={t('cop.warehouse')}
                    value={warehouseId}
                    options={warehouseOptions}
                    allLabel={t('cop.all')}
                    filterPlaceholder={t('cop.filterPlaceholder')}
                    onChange={(v) => updateFilters({ warehouseId: v })}
                  />
                  <th className="whitespace-nowrap pb-2.5 pr-4">
                    {t('cop.sku')}
                  </th>
                  <ColumnFilterHeader
                    label={t('cop.name')}
                    value={sparePartId}
                    options={partOptions}
                    allLabel={t('cop.all')}
                    filterPlaceholder={t('cop.filterPlaceholder')}
                    onChange={(v) => updateFilters({ sparePartId: v })}
                  />
                  <th className="whitespace-nowrap pb-2.5 pr-4">
                    {t('cop.quantity')}
                  </th>
                  <th className="whitespace-nowrap pb-2.5">
                    {t('cop.unit')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {balances.data?.items.map((b) => (
                  <tr
                    className="border-b border-gray-100 hover:bg-gray-50/60 dark:border-gray-800 dark:hover:bg-gray-800/40"
                    key={b.warehouseId + b.sparePartId}
                  >
                    <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                      {b.warehouse.name}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs">
                      <Link
                        className="text-brand-700 underline dark:text-brand-300"
                        to={'/spare-parts/' + b.sparePartId}
                      >
                        {b.sparePart.sku}
                      </Link>
                    </td>
                    <td className="py-2.5 pr-4">{b.sparePart.name}</td>
                    <td className="whitespace-nowrap py-2.5 pr-4 tabular-nums font-medium">
                      {b.quantity}
                    </td>
                    <td className="whitespace-nowrap py-2.5 text-xs text-gray-500">
                      {b.sparePart.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {balances.data?.total === 0 && (
              <p className="p-4 text-gray-400">{t('cop.empty')}</p>
            )}
            <Pager
              page={page}
              total={balances.data?.total ?? 0}
              onChange={setPage}
            />
          </div>
        </div>
      )}

      {editingWarehouse !== undefined && (
        <ResourceForm
          title={editingWarehouse ? t('cop.edit') : t('cop.newWarehouse')}
          fields={warehouseFields}
          initial={
            editingWarehouse ? { ...editingWarehouse } : { active: true }
          }
          onClose={() => setEditingWarehouse(undefined)}
          onSave={async (data) => {
            if (editingWarehouse)
              await api.put('/warehouses/' + editingWarehouse.id, data);
            else await api.post('/warehouses', data);
            await qc.invalidateQueries({ queryKey: ['cop'] });
          }}
        />
      )}
      {operationOpen && (
        <StockOperationModal
          initialPartId={sparePartId}
          warehouses={warehouses.data ?? []}
          parts={parts.data ?? []}
          assets={assets.data ?? []}
          datacenters={options.data?.datacenters ?? []}
          tickets={tickets.data ?? []}
          onClose={() => setOperationOpen(false)}
        />
      )}
      {faultyOpen && (
        <FaultyUnitModal
          parts={parts.data ?? []}
          warehouses={warehouses.data ?? []}
          datacenters={options.data?.datacenters ?? []}
          assets={assets.data ?? []}
          tickets={tickets.data ?? []}
          onClose={() => setFaultyOpen(false)}
        />
      )}
      {reverse && (
        <ResourceForm
          title={t('cop.REVERSAL')}
          hint={t('cop.reverseHint')}
          fields={[{ key: 'reason', type: 'textarea', required: true }]}
          initial={{ reason: '' }}
          onClose={() => setReverse(null)}
          onSave={async (data) => {
            await api.post('/inventory/operations', {
              type: 'REVERSAL',
              reversesId: reverse.id,
              reason: data.reason,
              idempotencyKey: requestId(),
            });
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
