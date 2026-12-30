import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { Asset, Named, Part, Warehouse } from './api';
import { Failure, button, input, secondary } from './ui';

export default function FaultyUnitModal({
  parts,
  warehouses,
  datacenters,
  assets,
  tickets,
  onClose,
}: {
  parts: Part[];
  warehouses: Warehouse[];
  datacenters: Named[];
  assets: Asset[];
  tickets: { id: string; ticketNo: string; title: string }[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const activeParts = useMemo(() => parts.filter((p) => p.active), [parts]);
  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => w.active),
    [warehouses],
  );

  const [sparePartId, setSparePartId] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [warehouseId, setWarehouseId] = useState(
    activeWarehouses.length === 1 ? activeWarehouses[0].id : '',
  );
  const [datacenterId, setDatacenterId] = useState('');
  const [assetId, setAssetId] = useState('');
  const [slotLocation, setSlotLocation] = useState('');
  const [ticketId, setTicketId] = useState('');
  const [status, setStatus] = useState<'FAULTY' | 'RMA_OUT'>('FAULTY');
  const [rmaNumber, setRmaNumber] = useState('');
  const [rmaVendor, setRmaVendor] = useState('');
  const [notes, setNotes] = useState('');

  const eligibleAssets = useMemo(() => {
    const live = assets.filter((a) => a.status !== 'RETIRED');
    if (!datacenterId) return live;
    return live.filter((a) => a.datacenterId === datacenterId);
  }, [assets, datacenterId]);

  const mutation = useMutation({
    mutationFn: async () => {
      await api.post('/spare-part-units/faulty', {
        sparePartId,
        serialNumber: serialNumber.trim(),
        warehouseId: warehouseId || undefined,
        datacenterId: datacenterId || undefined,
        assetId: assetId || undefined,
        ticketId: ticketId || undefined,
        slotLocation: slotLocation.trim() || undefined,
        status,
        rmaNumber:
          status === 'RMA_OUT' ? rmaNumber.trim() || undefined : undefined,
        rmaVendor:
          status === 'RMA_OUT' ? rmaVendor.trim() || undefined : undefined,
        notes: notes.trim() || undefined,
      });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['cop'] });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('cop.registerFaultyUnit')}
    >
      <form
        onSubmit={submit}
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900"
      >
        <h2 className="text-xl font-semibold">{t('cop.registerFaultyUnit')}</h2>
        <p className="mt-1.5 text-sm text-gray-500">
          {t('cop.registerFaultyHint')}
        </p>

        <div className="my-5 grid gap-4 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="mb-1 block text-sm">{t('cop.parts')} *</span>
            <select
              className={input}
              required
              value={sparePartId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSparePartId(nextId);
                const nextPart = activeParts.find((p) => p.id === nextId);
                if (nextPart?.warehouseId) setWarehouseId(nextPart.warehouseId);
                if (nextPart?.manufacturer && !rmaVendor) {
                  setRmaVendor(nextPart.manufacturer);
                }
              }}
            >
              <option value="">{t('cop.chooseOne')}</option>
              {activeParts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.name}
                  {p.bomPartNumber ? ` [${p.bomPartNumber}]` : ''}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span className="mb-1 block text-sm">
              {t('cop.serialNumber')} *
            </span>
            <input
              className={input}
              required
              maxLength={160}
              placeholder="e.g. SN-FAULTY-001"
              value={serialNumber}
              onChange={(e) => setSerialNumber(e.target.value)}
            />
          </label>

          <label>
            <span className="mb-1 block text-sm">
              {t('cop.initialFaultyStatus')} *
            </span>
            <select
              className={input}
              value={status}
              onChange={(e) =>
                setStatus(e.target.value as 'FAULTY' | 'RMA_OUT')
              }
            >
              <option value="FAULTY">{t('cop.FAULTY')}</option>
              <option value="RMA_OUT">{t('cop.RMA_OUT')}</option>
            </select>
          </label>

          {status === 'RMA_OUT' && (
            <>
              <label>
                <span className="mb-1 block text-sm">{t('cop.rmaNumber')}</span>
                <input
                  className={input}
                  maxLength={120}
                  value={rmaNumber}
                  onChange={(e) => setRmaNumber(e.target.value)}
                />
              </label>
              <label>
                <span className="mb-1 block text-sm">{t('cop.rmaVendor')}</span>
                <input
                  className={input}
                  maxLength={120}
                  value={rmaVendor}
                  onChange={(e) => setRmaVendor(e.target.value)}
                />
              </label>
            </>
          )}

          <label>
            <span className="mb-1 block text-sm">{t('cop.targetSite')}</span>
            <select
              className={input}
              value={datacenterId}
              onChange={(e) => {
                setDatacenterId(e.target.value);
                setAssetId('');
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
            <span className="mb-1 block text-sm">{t('cop.targetDevice')}</span>
            <select
              className={input}
              value={assetId}
              onChange={(e) => {
                const next = e.target.value;
                setAssetId(next);
                const found = assets.find((a) => a.id === next);
                if (found?.datacenterId && !datacenterId) {
                  setDatacenterId(found.datacenterId);
                }
              }}
            >
              <option value="">{t('cop.optional')}</option>
              {eligibleAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code || a.serialNumber || a.name} · {a.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span className="mb-1 block text-sm">{t('cop.slotLocation')}</span>
            <input
              className={input}
              maxLength={120}
              placeholder="e.g. GPU-3 / DIMM-A1 / NVMe-02"
              value={slotLocation}
              onChange={(e) => setSlotLocation(e.target.value)}
            />
          </label>

          <label>
            <span className="mb-1 block text-sm">{t('cop.warehouseId')}</span>
            <select
              className={input}
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
            >
              <option value="">{t('cop.optional')}</option>
              {activeWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </select>
          </label>

          <label className="sm:col-span-2">
            <span className="mb-1 block text-sm">{t('cop.relatedTickets')}</span>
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

          <label className="sm:col-span-2">
            <span className="mb-1 block text-sm">{t('cop.notes')}</span>
            <textarea
              className={input}
              rows={2}
              maxLength={1000}
              placeholder="故障现象、拆机记录或寄修说明"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
        </div>

        {mutation.isError && <Failure error={mutation.error} />}

        <div className="flex justify-end gap-2">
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
            disabled={mutation.isPending || !sparePartId || !serialNumber.trim()}
          >
            {t('cop.save')}
          </button>
        </div>
      </form>
    </div>
  );
}
