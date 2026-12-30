import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useAuth } from '../../stores/auth';
import { requestId } from './ids';
import {
  Asset,
  Named,
  Page,
  Part,
  SparePartUnit,
  Warehouse,
  useCopQuery,
} from './api';
import { Failure, button, input, secondary } from './ui';

const TYPES = ['RECEIVE', 'ISSUE', 'RETURN', 'TRANSFER', 'ADJUST'] as const;
const OPERATOR_TYPES = ['ISSUE', 'RETURN'] as const;

export interface StockOperationModalProps {
  warehouses: Warehouse[];
  parts: Part[];
  assets: Asset[];
  datacenters: Named[];
  tickets?: { id: string; ticketNo: string; title: string; datacenterId?: string | null }[];
  initialPartId?: string;
  initialType?: (typeof TYPES)[number];
  lockedTicket?: {
    id: string;
    ticketNo: string;
    title: string;
    datacenterId?: string | null;
    serialNumber?: string | null;
  };
  onClose: () => void;
  onSuccess?: () => void;
}

export default function StockOperationModal({
  warehouses,
  parts,
  assets,
  datacenters,
  tickets = [],
  initialPartId = '',
  initialType,
  lockedTicket,
  onClose,
  onSuccess,
}: StockOperationModalProps) {
  const { t } = useTranslation();
  const { has } = useAuth();
  const canManage = has('inventory:manage');
  const availableTypes = canManage ? TYPES : OPERATOR_TYPES;
  const qc = useQueryClient();

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.active),
    [warehouses],
  );
  const activeParts = useMemo(() => parts.filter((p) => p.active), [parts]);
  const defaultWarehouseId =
    activeWarehouses.length === 1 ? activeWarehouses[0].id : '';

  const matchedAsset = useMemo(() => {
    if (!lockedTicket?.serialNumber) return undefined;
    const sn = lockedTicket.serialNumber.trim().toUpperCase();
    return assets.find((a) => a.serialNumber?.toUpperCase() === sn);
  }, [assets, lockedTicket]);

  const [type, setType] = useState<(typeof TYPES)[number]>(
    lockedTicket
      ? 'ISSUE'
      : initialType && (availableTypes as readonly string[]).includes(initialType)
        ? initialType
        : canManage
          ? 'RECEIVE'
          : 'ISSUE',
  );
  const [sparePartId, setSparePartId] = useState(initialPartId);
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId);
  const [destinationWarehouseId, setDestinationWarehouseId] = useState('');
  const [datacenterId, setDatacenterId] = useState(
    matchedAsset?.datacenterId || lockedTicket?.datacenterId || '',
  );
  const [assetId, setAssetId] = useState(matchedAsset?.id || '');
  const [ticketId, setTicketId] = useState(lockedTicket?.id || '');
  const [quantity, setQuantity] = useState('1');
  const [serialText, setSerialText] = useState('');
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const [slotLocation, setSlotLocation] = useState('');
  const [returnedFaultySerial, setReturnedFaultySerial] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [warrantyUntil, setWarrantyUntil] = useState('');
  const [reason, setReason] = useState(
    lockedTicket ? `工单 ${lockedTicket.ticketNo} 故障更换备件` : '',
  );

  useEffect(() => {
    if (!warehouseId && activeWarehouses.length === 1) {
      setWarehouseId(activeWarehouses[0].id);
    }
  }, [activeWarehouses, warehouseId]);

  const selectedPart = useMemo(
    () => activeParts.find((p) => p.id === sparePartId),
    [activeParts, sparePartId],
  );
  const isSerialized = selectedPart?.trackingMode === 'SERIALIZED';

  // Filter candidate units when operating on a serialized part
  const needsUnitSelection =
    isSerialized && (type === 'ISSUE' || type === 'TRANSFER' || type === 'RETURN');
  const unitsQuery = useCopQuery<Page<SparePartUnit>>(
    '/spare-part-units',
    {
      sparePartId: sparePartId || undefined,
      warehouseId:
        type === 'ISSUE' || type === 'TRANSFER'
          ? warehouseId || undefined
          : undefined,
      status: type === 'ISSUE' || type === 'TRANSFER' ? 'IN_STOCK' : undefined,
      pageSize: 100,
    },
    needsUnitSelection &&
      !!sparePartId &&
      (type === 'RETURN' || !!warehouseId),
  );

  const selectableUnits = useMemo(() => {
    const list = unitsQuery.data?.items ?? [];
    if (type === 'RETURN') {
      return list.filter((u) =>
        ['INSTALLED', 'FAULTY', 'RMA_OUT'].includes(u.status),
      );
    }
    return list.filter((u) => u.status === 'IN_STOCK');
  }, [unitsQuery.data, type]);

  // Reset selected units when part/warehouse/type changes
  useEffect(() => {
    setSelectedUnitIds([]);
  }, [sparePartId, warehouseId, type]);

  // Filter assets by selected target site (shared pool -> target site -> devices in that site)
  const eligibleAssets = useMemo(() => {
    const live = assets.filter((a) => a.status !== 'RETIRED');
    if (!datacenterId) return live;
    return live.filter((a) => a.datacenterId === datacenterId);
  }, [assets, datacenterId]);

  const parsedSerials = useMemo(
    () =>
      serialText
        .split(/\r?\n|,/)
        .map((s) => s.trim())
        .filter(Boolean),
    [serialText],
  );

  const [idempotencyKey, setIdempotencyKey] = useState(requestId());
  const [lastPayload, setLastPayload] = useState('');

  const mutation = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        type,
        sparePartId,
        warehouseId,
        destinationWarehouseId:
          type === 'TRANSFER' ? destinationWarehouseId || undefined : undefined,
        datacenterId: datacenterId || undefined,
        assetId: assetId || undefined,
        ticketId: ticketId || undefined,
        reason: reason.trim(),
        slotLocation:
          type === 'ISSUE' ? slotLocation.trim() || undefined : undefined,
        returnedFaultySerial:
          type === 'ISSUE'
            ? returnedFaultySerial.trim() || undefined
            : undefined,
        purchaseDate:
          type === 'RECEIVE' && purchaseDate ? purchaseDate : undefined,
        warrantyUntil:
          type === 'RECEIVE' && warrantyUntil ? warrantyUntil : undefined,
      };
      if (isSerialized) {
        if (type === 'RECEIVE') {
          body.serialNumbers = parsedSerials;
          body.quantity = parsedSerials.length;
        } else {
          body.unitIds = selectedUnitIds;
          body.quantity = selectedUnitIds.length;
        }
      } else {
        body.quantity = Number(quantity);
      }

      const serializedPayload = JSON.stringify(body);
      let key = idempotencyKey;
      if (lastPayload && lastPayload !== serializedPayload) {
        key = requestId();
        setIdempotencyKey(key);
      }
      setLastPayload(serializedPayload);

      await api.post('/inventory/operations', {
        ...body,
        idempotencyKey: key,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['cop'] });
      if (ticketId) {
        await qc.invalidateQueries({ queryKey: ['history', ticketId] });
      }
      onSuccess?.();
      onClose();
    },
  });

  const toggleUnit = (id: string) => {
    setSelectedUnitIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={lockedTicket ? t('cop.issueOrSwap') : t('cop.newOperation')}
    >
      <form
        onSubmit={submit}
        className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900"
      >
        <h2 className="text-xl font-semibold">
          {lockedTicket
            ? `${t('cop.issueOrSwap')} · ${lockedTicket.ticketNo}`
            : t('cop.newOperation')}
        </h2>
        {lockedTicket && (
          <p className="mt-1 text-sm text-gray-500">{t('cop.swapHint')}</p>
        )}

        <div className="my-5 grid gap-4 sm:grid-cols-2">
          {!lockedTicket && (
            <label>
              <span className="mb-1 block text-sm">
                {t('cop.operationType')} *
              </span>
              <select
                className={input}
                value={type}
                onChange={(e) =>
                  setType(e.target.value as (typeof TYPES)[number])
                }
              >
                {availableTypes.filter((v) => !(isSerialized && v === 'ADJUST')).map(
                  (v) => (
                    <option key={v} value={v}>
                      {t('cop.' + v)}
                    </option>
                  ),
                )}
              </select>
            </label>
          )}

          <label className={lockedTicket ? 'sm:col-span-2' : ''}>
            <span className="mb-1 block text-sm">{t('cop.parts')} *</span>
            <select
              className={input}
              required
              value={sparePartId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSparePartId(nextId);
                const nextPart = activeParts.find((p) => p.id === nextId);
                if (nextPart?.warehouseId) {
                  setWarehouseId(nextPart.warehouseId);
                }
                if (nextPart?.trackingMode === 'SERIALIZED' && type === 'ADJUST') {
                  setType('RECEIVE');
                }
              }}
            >
              <option value="">{t('cop.chooseOne')}</option>
              {activeParts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.name}
                  {p.model ? ` (${p.model})` : ''} · {p.totalQuantity} {p.unit}
                  {p.trackingMode === 'SERIALIZED' ? ' [SN]' : ''}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span className="mb-1 block text-sm">
              {t(type === 'TRANSFER' ? 'cop.sourceWarehouse' : 'cop.warehouse')} *
            </span>
            <select
              className={input}
              required
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
            >
              <option value="">{t('cop.chooseOne')}</option>
              {activeWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} · {w.name}
                </option>
              ))}
            </select>
          </label>

          {type === 'TRANSFER' && (
            <label>
              <span className="mb-1 block text-sm">
                {t('cop.destinationWarehouse')} *
              </span>
              <select
                className={input}
                required
                value={destinationWarehouseId}
                onChange={(e) => setDestinationWarehouseId(e.target.value)}
              >
                <option value="">{t('cop.chooseOne')}</option>
                {activeWarehouses
                  .filter((w) => w.id !== warehouseId)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} · {w.name}
                    </option>
                  ))}
              </select>
            </label>
          )}

          {!isSerialized && (
            <label>
              <span className="mb-1 block text-sm">
                {t(type === 'ADJUST' ? 'cop.countedQuantity' : 'cop.quantity')} *
              </span>
              <input
                type="number"
                min={type === 'ADJUST' ? 0 : 1}
                required
                className={input}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </label>
          )}

          {isSerialized && type === 'RECEIVE' && (
            <>
              <label className="sm:col-span-2">
                <span className="mb-1 block text-sm">
                  {t('cop.serialNumbers')} * ({parsedSerials.length})
                </span>
                <textarea
                  rows={4}
                  required
                  className={input + ' font-mono text-xs'}
                  placeholder={t('cop.serialNumbersHint')}
                  value={serialText}
                  onChange={(e) => setSerialText(e.target.value)}
                />
              </label>
              <label>
                <span className="mb-1 block text-sm">
                  {t('cop.purchaseDate')}
                </span>
                <input
                  type="date"
                  className={input}
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                />
              </label>
              <label>
                <span className="mb-1 block text-sm">
                  {t('cop.warrantyUntil')}
                </span>
                <input
                  type="date"
                  className={input}
                  value={warrantyUntil}
                  onChange={(e) => setWarrantyUntil(e.target.value)}
                />
              </label>
            </>
          )}

          {needsUnitSelection && (
            <div className="sm:col-span-2">
              <span className="mb-1 block text-sm">
                {t('cop.selectUnits')} * ({selectedUnitIds.length})
              </span>
              {unitsQuery.isLoading && (
                <p className="text-xs text-gray-400">{t('cop.loading')}</p>
              )}
              {!unitsQuery.isLoading && selectableUnits.length === 0 && (
                <p className="rounded border border-dashed border-gray-300 p-3 text-xs text-gray-400 dark:border-gray-700">
                  {t('cop.noUnitsInStock')}
                </p>
              )}
              {selectableUnits.length > 0 && (
                <div className="max-h-44 space-y-1 overflow-y-auto rounded-md border border-gray-300 p-2 dark:border-gray-700">
                  {selectableUnits.map((u) => (
                    <label
                      key={u.id}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-xs hover:bg-gray-50 dark:hover:bg-gray-800"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedUnitIds.includes(u.id)}
                          onChange={() => toggleUnit(u.id)}
                        />
                        <span className="font-mono font-medium">
                          {u.serialNumber}
                        </span>
                        <span className="text-gray-400">
                          {t('cop.' + u.status)}
                        </span>
                      </span>
                      <span className="text-gray-400">
                        {u.warrantyUntil
                          ? `${t('cop.warrantyUntil')}: ${u.warrantyUntil.slice(0, 10)}`
                          : u.asset?.name || ''}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {(type === 'ISSUE' || type === 'RETURN') && (
            <>
              <label>
                <span className="mb-1 block text-sm">
                  {t('cop.targetSite')}
                </span>
                <select
                  className={input}
                  value={datacenterId}
                  onChange={(e) => {
                    const nextDc = e.target.value;
                    setDatacenterId(nextDc);
                    if (
                      assetId &&
                      nextDc &&
                      assets.find((a) => a.id === assetId)?.datacenterId !==
                        nextDc
                    ) {
                      setAssetId('');
                    }
                  }}
                >
                  <option value="">{t('cop.optional')}</option>
                  {datacenters.map((dc) => (
                    <option key={dc.id} value={dc.id}>
                      {dc.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span className="mb-1 block text-sm">
                  {t('cop.targetDevice')}
                </span>
                <select
                  className={input}
                  value={assetId}
                  onChange={(e) => {
                    const nextAssetId = e.target.value;
                    setAssetId(nextAssetId);
                    const picked = assets.find((a) => a.id === nextAssetId);
                    if (picked?.datacenterId) {
                      setDatacenterId(picked.datacenterId);
                    }
                  }}
                >
                  <option value="">{t('cop.optional')}</option>
                  {eligibleAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {(a.code || a.name) +
                        ' · ' +
                        a.name +
                        (a.serialNumber ? ` (${a.serialNumber})` : '')}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}

          {type === 'ISSUE' && (
            <>
              <label>
                <span className="mb-1 block text-sm">
                  {t('cop.slotLocation')}
                </span>
                <input
                  className={input}
                  value={slotLocation}
                  onChange={(e) => setSlotLocation(e.target.value)}
                  placeholder="GPU3 / NVMe-Bay2 / DIMM-A1"
                />
              </label>
              <label>
                <span className="mb-1 block text-sm">
                  {t('cop.returnedFaultySerial')}
                </span>
                <input
                  className={input + ' font-mono'}
                  value={returnedFaultySerial}
                  onChange={(e) => setReturnedFaultySerial(e.target.value)}
                  placeholder={t('cop.optional')}
                />
                <span className="mt-1 block text-xs text-gray-400">
                  {t('cop.returnedFaultyHint')}
                </span>
              </label>
            </>
          )}

          {!lockedTicket && tickets.length > 0 && (
            <label className="sm:col-span-2">
              <span className="mb-1 block text-sm">
                {t('cop.relatedTickets')}
              </span>
              <select
                className={input}
                value={ticketId}
                onChange={(e) => setTicketId(e.target.value)}
              >
                <option value="">{t('cop.optional')}</option>
                {tickets.map((tk) => (
                  <option key={tk.id} value={tk.id}>
                    {tk.ticketNo} · {tk.title}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="sm:col-span-2">
            <span className="mb-1 block text-sm">{t('cop.reason')} *</span>
            <textarea
              rows={2}
              required
              className={input}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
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
            disabled={
              mutation.isPending ||
              !sparePartId ||
              !warehouseId ||
              (isSerialized && type === 'RECEIVE' && parsedSerials.length === 0) ||
              (needsUnitSelection && selectedUnitIds.length === 0)
            }
          >
            {t('cop.save')}
          </button>
        </div>
      </form>
    </div>
  );
}
