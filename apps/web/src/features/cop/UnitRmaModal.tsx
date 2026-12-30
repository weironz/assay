import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { requestId } from './ids';
import { SparePartUnit, Warehouse } from './api';
import { Failure, button, input, secondary } from './ui';

export type RmaAction =
  | 'MARK_FAULTY'
  | 'START_RMA'
  | 'RECEIVE_REPLACEMENT'
  | 'SCRAP';

export default function UnitRmaModal({
  unit,
  action,
  warehouses,
  onClose,
}: {
  unit: SparePartUnit;
  action: RmaAction;
  warehouses: Warehouse[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const activeWarehouses = warehouses.filter((w) => w.active);
  const [rmaNumber, setRmaNumber] = useState(unit.rmaNumber ?? '');
  const [rmaVendor, setRmaVendor] = useState(
    unit.rmaVendor ?? unit.sparePart.manufacturer ?? '',
  );
  const [replacementSerial, setReplacementSerial] = useState('');
  const [warehouseId, setWarehouseId] = useState(
    unit.warehouseId ||
      (activeWarehouses.length === 1 ? activeWarehouses[0].id : ''),
  );
  const [warrantyUntil, setWarrantyUntil] = useState(
    unit.warrantyUntil?.slice(0, 10) ?? '',
  );
  const [notes, setNotes] = useState('');
  const [idempotencyKey] = useState(requestId());

  const titleKey =
    action === 'MARK_FAULTY'
      ? 'cop.markFaulty'
      : action === 'START_RMA'
        ? 'cop.startRma'
        : action === 'RECEIVE_REPLACEMENT'
          ? 'cop.receiveReplacement'
          : 'cop.scrapUnit';

  const mutation = useMutation({
    mutationFn: () =>
      api.patch('/spare-part-units/' + unit.id + '/rma', {
        action,
        rmaNumber: action === 'START_RMA' ? rmaNumber.trim() || undefined : undefined,
        rmaVendor: action === 'START_RMA' ? rmaVendor.trim() || undefined : undefined,
        replacementSerial:
          action === 'RECEIVE_REPLACEMENT'
            ? replacementSerial.trim() || undefined
            : undefined,
        warehouseId:
          action === 'RECEIVE_REPLACEMENT' || action === 'MARK_FAULTY'
            ? warehouseId || undefined
            : undefined,
        warrantyUntil:
          action === 'RECEIVE_REPLACEMENT' && warrantyUntil
            ? warrantyUntil
            : undefined,
        notes: notes.trim() || undefined,
        idempotencyKey,
      }),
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
      aria-label={t(titleKey)}
    >
      <form
        onSubmit={submit}
        className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900"
      >
        <h2 className="text-lg font-semibold">
          {t(titleKey)} · <span className="font-mono">{unit.serialNumber}</span>
        </h2>
        <p className="mt-1 text-xs text-gray-500">
          {unit.sparePart.sku} · {unit.sparePart.name}
        </p>

        <div className="my-4 space-y-3">
          {action === 'START_RMA' && (
            <>
              <label className="block">
                <span className="mb-1 block text-sm">{t('cop.rmaNumber')}</span>
                <input
                  className={input + ' font-mono'}
                  value={rmaNumber}
                  onChange={(e) => setRmaNumber(e.target.value)}
                  placeholder="RMA-2026-0001"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm">{t('cop.rmaVendor')}</span>
                <input
                  className={input}
                  value={rmaVendor}
                  onChange={(e) => setRmaVendor(e.target.value)}
                  placeholder="ASRR / NVIDIA"
                />
              </label>
            </>
          )}

          {(action === 'RECEIVE_REPLACEMENT' || action === 'MARK_FAULTY') && (
            <label className="block">
              <span className="mb-1 block text-sm">
                {t('cop.warehouse')}
                {action === 'RECEIVE_REPLACEMENT' ? ' *' : ''}
              </span>
              <select
                className={input}
                required={action === 'RECEIVE_REPLACEMENT'}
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
          )}

          {action === 'RECEIVE_REPLACEMENT' && (
            <>
              <label className="block">
                <span className="mb-1 block text-sm">
                  {t('cop.replacementSerial')}
                </span>
                <input
                  className={input + ' font-mono'}
                  value={replacementSerial}
                  onChange={(e) => setReplacementSerial(e.target.value)}
                  placeholder={unit.serialNumber}
                />
                <span className="mt-1 block text-xs text-gray-400">
                  {t('cop.replacementSerialHint')}
                </span>
              </label>
              <label className="block">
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

          <label className="block">
            <span className="mb-1 block text-sm">{t('cop.notes')}</span>
            <textarea
              rows={2}
              className={input}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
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
            disabled={mutation.isPending}
          >
            {t('cop.save')}
          </button>
        </div>
      </form>
    </div>
  );
}
