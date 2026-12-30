import { requestId } from './ids';
import { useState } from 'react';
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
import StockOperationModal from './StockOperationModal';
import UnitRmaModal, { type RmaAction } from './UnitRmaModal';
import {
  Failure,
  Field,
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

export default function InventoryPage() {
  const { t } = useTranslation();
  const { has } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = inventoryView(params);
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
  const setPage = (value: number) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value === 1) next.delete('page');
      else next.set('page', String(value));
      return next;
    });

  const [operationOpen, setOperationOpen] = useState(false),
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

  const isWarehousesView = tab === 'warehouses' || tab === 'balances';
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

  const stock = operations.data;
  return (
    <>
      <PageHeading
        title={t('cop.' + (isWarehousesView ? 'warehouses' : tab))}
        hint={isWarehousesView ? undefined : t('cop.inventoryHint')}
      >
        {tab === 'operations' && (
          <button
            className={secondary}
            disabled={exporting.isPending}
            onClick={() => exporting.mutate()}
          >
            {t('cop.export')}
          </button>
        )}
        {has('inventory:manage') && isWarehousesView && (
          <button
            className={secondary}
            onClick={() => setEditingWarehouse(null)}
          >
            {t('cop.newWarehouse')}
          </button>
        )}
        {has('inventory:manage') && (
          <button className={button} onClick={() => setOperationOpen(true)}>
            {t('cop.newOperation')}
          </button>
        )}
      </PageHeading>
      {!isWarehousesView && (
        <form
          className="mb-4 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            updateFilters({ search: searchDraft.trim() });
          }}
        >
          <input
            className={input + ' max-w-52'}
            aria-label={t('cop.search')}
            placeholder={t('cop.search')}
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
          />
          <select
            className={input + ' max-w-48'}
            aria-label={t('cop.warehouse')}
            value={warehouseId}
            onChange={(e) => updateFilters({ warehouseId: e.target.value })}
          >
            <option value="">
              {t('cop.all')} · {t('cop.warehouse')}
            </option>
            {warehouses.data?.map((w) => (
              <option value={w.id} key={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <select
            className={input + ' max-w-56'}
            aria-label={t('cop.parts')}
            value={sparePartId}
            onChange={(e) => updateFilters({ sparePartId: e.target.value })}
          >
            <option value="">
              {t('cop.all')} · {t('cop.parts')}
            </option>
            {parts.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} · {p.name}
              </option>
            ))}
          </select>
          {(tab === 'operations' || tab === 'units') && (
            <select
              className={input + ' max-w-40'}
              aria-label={t('cop.targetSite')}
              value={datacenterId}
              onChange={(e) => updateFilters({ datacenterId: e.target.value })}
            >
              <option value="">
                {t('cop.all')} · {t('cop.targetSite')}
              </option>
              {options.data?.datacenters.map((dc) => (
                <option key={dc.id} value={dc.id}>
                  {dc.name}
                </option>
              ))}
            </select>
          )}
          {tab === 'operations' && (
            <select
              className={input + ' max-w-36'}
              aria-label={t('cop.operationType')}
              value={opType}
              onChange={(e) => updateFilters({ type: e.target.value })}
            >
              <option value="">
                {t('cop.all')} · {t('cop.operationType')}
              </option>
              {['RECEIVE', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST', 'REVERSAL'].map(
                (v) => (
                  <option key={v} value={v}>
                    {t('cop.' + v)}
                  </option>
                ),
              )}
            </select>
          )}
          {tab === 'units' && (
            <select
              className={input + ' max-w-40'}
              aria-label={t('cop.status')}
              value={unitStatus}
              onChange={(e) => updateFilters({ status: e.target.value })}
            >
              <option value="">
                {t('cop.all')} · {t('cop.status')}
              </option>
              {['IN_STOCK', 'INSTALLED', 'FAULTY', 'RMA_OUT', 'SCRAPPED'].map(
                (st) => (
                  <option key={st} value={st}>
                    {t('cop.' + st)}
                  </option>
                ),
              )}
            </select>
          )}
          <button className={secondary}>{t('cop.search')}</button>
        </form>
      )}
      {exporting.isError && <Failure error={exporting.error} />}
      {warehouses.isError && (
        <Failure error={warehouses.error} retry={warehouses.refetch} />
      )}
      {tab === 'operations' && (
        <div className={panel + ' overflow-x-auto'}>
          {operations.isError && (
            <Failure error={operations.error} retry={operations.refetch} />
          )}
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {[
                  'time',
                  'operationType',
                  'parts',
                  'warehouse',
                  'targetSite',
                  'delta',
                  'before',
                  'after',
                  'actor',
                  'reason',
                ].map((k) => (
                  <th className="pb-3 pr-4 text-gray-500" key={k}>
                    {t('cop.' + k)}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {stock?.items.flatMap((op) =>
                op.movements.map((m, index) => (
                  <tr
                    className="border-t border-gray-100 align-top dark:border-gray-800"
                    key={m.id}
                  >
                    <td className="whitespace-nowrap py-3 pr-4">
                      {op.createdAt.slice(0, 10)}
                      <span className="block text-xs text-gray-400">
                        {op.createdAt.slice(11, 16)}
                      </span>
                    </td>
                    <td className="pr-4">
                      {t('cop.' + op.type)}
                      {op.reversedBy && (
                        <span className="block text-xs text-gray-400">
                          {t('cop.REVERSAL')} ✓
                        </span>
                      )}
                    </td>
                    <td className="pr-4">
                      <Link
                        className="font-mono text-xs text-brand-700 underline dark:text-brand-300"
                        to={'/spare-parts/' + op.sparePart.id}
                      >
                        {op.sparePart.sku}
                      </Link>
                      <span className="block text-xs text-gray-500">
                        {op.sparePart.name}
                      </span>
                    </td>
                    <td className="pr-4">{m.warehouse.name}</td>
                    <td className="pr-4 text-xs">
                      {op.datacenter?.name || '—'}
                    </td>
                    <td className="pr-4 tabular-nums">
                      {m.delta > 0 ? '+' : ''}
                      {m.delta}
                    </td>
                    <td className="pr-4 tabular-nums">{m.before}</td>
                    <td className="pr-4 tabular-nums">{m.after}</td>
                    <td className="pr-4">{op.actorName}</td>
                    <td className="min-w-44 pr-4">
                      <p>{op.reason}</p>
                      {op.returnedFaultySerial && (
                        <p className="font-mono text-xs text-amber-600">
                          {t('cop.returnedFaultySerial')}:{' '}
                          {op.returnedFaultySerial}
                        </p>
                      )}
                      {op.asset && has('asset:read') && (
                        <Link
                          className="block text-xs text-brand-700 dark:text-brand-300"
                          to={'/assets/' + op.asset.id}
                        >
                          {op.asset.code || op.asset.name}
                        </Link>
                      )}
                      {op.ticket && (
                        <Link
                          className="block text-xs text-brand-700 dark:text-brand-300"
                          to={'/tickets/' + op.ticket.id}
                        >
                          {op.ticket.ticketNo}
                        </Link>
                      )}
                    </td>
                    <td>
                      {index === 0 &&
                        has('inventory:manage') &&
                        !op.reversedBy &&
                        op.type !== 'REVERSAL' && (
                          <button
                            className={secondary}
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
          {operations.isLoading && <p>{t('cop.loading')}</p>}
          <Pager page={page} total={stock?.total ?? 0} onChange={setPage} />
        </div>
      )}
      {isWarehousesView && (
        <div className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {warehouses.data?.map((w) => {
              const selected = warehouseId === w.id;
              return (
                <section
                  className={
                    panel +
                    ' cursor-pointer transition ' +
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
                      <button
                        type="button"
                        className={secondary}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingWarehouse(w);
                        }}
                      >
                        {t('cop.edit')}
                      </button>
                    )}
                  </div>
                  <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                    {w.location || '—'}
                  </p>
                </section>
              );
            })}
          </div>
          {warehouses.data?.length === 0 && (
            <p className="text-gray-400">{t('cop.empty')}</p>
          )}
          <div className={panel}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="font-semibold">{t('cop.balances')}</h2>
                {warehouseId && (
                  <button
                    type="button"
                    className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs text-brand-700 hover:bg-brand-100 dark:bg-brand-950/60 dark:text-brand-300"
                    onClick={() => updateFilters({ warehouseId: '' })}
                  >
                    {warehouses.data?.find((w) => w.id === warehouseId)?.name ||
                      warehouseId}{' '}
                    ×
                  </button>
                )}
              </div>
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  updateFilters({ search: searchDraft.trim() });
                }}
              >
                <input
                  className={input + ' w-56'}
                  aria-label={t('cop.search')}
                  placeholder={t('cop.partSearchPlaceholder')}
                  value={searchDraft}
                  onChange={(e) => {
                    setSearchDraft(e.target.value);
                    if (!e.target.value.trim() && search) {
                      updateFilters({ search: '' });
                    }
                  }}
                />
                <button className={secondary}>{t('cop.search')}</button>
              </form>
            </div>
            {balances.isError && (
              <Failure error={balances.error} retry={balances.refetch} />
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-xs text-gray-500">
                  <tr>
                    {['warehouse', 'sku', 'name', 'quantity', 'unit'].map(
                      (k) => (
                        <th className="pb-2.5 pr-4" key={k}>
                          {t('cop.' + k)}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {balances.data?.items.map((b) => (
                    <tr
                      className="border-t border-gray-100 dark:border-gray-800"
                      key={b.warehouseId + b.sparePartId}
                    >
                      <td className="py-2.5 pr-4">{b.warehouse.name}</td>
                      <td className="pr-4 font-mono text-xs">
                        <Link
                          className="text-brand-700 underline dark:text-brand-300"
                          to={'/spare-parts/' + b.sparePartId}
                        >
                          {b.sparePart.sku}
                        </Link>
                      </td>
                      <td className="pr-4">{b.sparePart.name}</td>
                      <td className="pr-4 tabular-nums font-medium">
                        {b.quantity}
                      </td>
                      <td>{b.sparePart.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
      {tab === 'units' && (
        <div className={panel + ' overflow-x-auto'}>
          {units.isError && (
            <Failure error={units.error} retry={units.refetch} />
          )}
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-gray-500">
                {[
                  'serialNumber',
                  'parts',
                  'status',
                  'warehouse',
                  'targetSite',
                  'targetDevice',
                  'rmaNumber',
                  'warrantyUntil',
                ].map((k) => (
                  <th className="pb-3 pr-4" key={k}>
                    {t('cop.' + k)}
                  </th>
                ))}
                {has('inventory:manage') && (
                  <th className="pb-3 text-right">{t('cop.rmaAction')}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {units.data?.items.map((u) => (
                <tr
                  key={u.id}
                  className="border-t border-gray-100 align-top dark:border-gray-800"
                >
                  <td className="py-3 pr-4 font-mono text-xs font-medium">
                    <div>{u.serialNumber}</div>
                    {u.replacedBySerial && (
                      <span className="text-gray-400">
                        → {u.replacedBySerial}
                      </span>
                    )}
                  </td>
                  <td className="pr-4">
                    <Link
                      className="text-brand-700 underline dark:text-brand-300"
                      to={'/spare-parts/' + u.sparePart.id}
                    >
                      {u.sparePart.sku}
                    </Link>
                    <span className="block text-xs text-gray-500">
                      {u.sparePart.name}
                    </span>
                  </td>
                  <td className="pr-4">
                    <Status value={u.status} />
                  </td>
                  <td className="pr-4 text-xs">{u.warehouse?.name || '—'}</td>
                  <td className="pr-4 text-xs">{u.datacenter?.name || '—'}</td>
                  <td className="pr-4 text-xs">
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
                      <span className="block text-gray-400">
                        {u.slotLocation}
                      </span>
                    )}
                    {u.ticket && (
                      <Link
                        className="block text-brand-700 dark:text-brand-300"
                        to={'/tickets/' + u.ticket.id}
                      >
                        {u.ticket.ticketNo}
                      </Link>
                    )}
                  </td>
                  <td className="pr-4 font-mono text-xs">
                    {u.rmaNumber || '—'}
                    {u.rmaVendor && (
                      <span className="block font-sans text-gray-400">
                        {u.rmaVendor}
                      </span>
                    )}
                  </td>
                  <td className="pr-4 text-xs">
                    {u.warrantyUntil?.slice(0, 10) || '—'}
                  </td>
                  {has('inventory:manage') && (
                    <td className="whitespace-nowrap text-right text-xs">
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
