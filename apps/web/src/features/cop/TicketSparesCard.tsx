import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../stores/auth';
import {
  Asset,
  Options,
  Page,
  Part,
  StockOperation,
  Warehouse,
  useCopCatalogue,
  useCopQuery,
} from './api';
import StockOperationModal from './StockOperationModal';

export default function TicketSparesCard({
  ticket,
}: {
  ticket: {
    id: string;
    ticketNo: string;
    title: string;
    datacenter?: { id: string; name: string } | null;
    serialNumber?: string | null;
  };
}) {
  const { t } = useTranslation();
  const { has } = useAuth();
  const [swapOpen, setSwapOpen] = useState(false);

  const canRead = has('inventory:read');
  const canOperate = has('inventory:operate') || has('inventory:manage');

  const ops = useCopQuery<Page<StockOperation>>(
    '/inventory/operations',
    { ticketId: ticket.id, pageSize: 20 },
    canRead,
  );

  // 仅在点击“领用/换件”弹窗时才拉取下拉目录，平时查看工单零额外请求
  const warehouses = useCopQuery<Warehouse[]>('/warehouses', undefined, swapOpen);
  const options = useCopQuery<Options>('/platform/options', undefined, swapOpen);
  const parts = useCopCatalogue<Part>('/spare-parts', swapOpen);
  const assets = useCopCatalogue<Asset>('/assets', swapOpen && has('asset:read'));

  if (!canRead) return null;

  return (
    <div className="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-gray-500">{t('cop.ticketSpares')}</span>
        {canOperate && (
          <button
            type="button"
            onClick={() => setSwapOpen(true)}
            className="text-brand-700 text-xs hover:underline dark:text-brand-300"
          >
            + {t('cop.issueOrSwap')}
          </button>
        )}
      </div>

      {ops.data?.items.length ? (
        <ul className="space-y-2">
          {ops.data.items.map((op) => (
            <li
              key={op.id}
              className="border-t border-gray-100 pt-2 text-xs first:border-t-0 first:pt-0 dark:border-gray-800"
            >
              <div className="flex items-center justify-between gap-2">
                <Link
                  to={'/spare-parts/' + op.sparePart.id}
                  className="font-medium text-brand-700 hover:underline dark:text-brand-300"
                >
                  {op.sparePart.sku} · {op.sparePart.name}
                </Link>
                <span className="shrink-0 text-gray-400">
                  {t('cop.' + op.type)}{' '}
                  {op.movements[0]
                    ? `${op.movements[0].delta > 0 ? '+' : ''}${op.movements[0].delta}`
                    : ''}
                </span>
              </div>
              <p className="mt-0.5 text-gray-500">
                {op.datacenter ? `[${op.datacenter.name}] ` : ''}
                {op.asset ? `${op.asset.code || op.asset.name} · ` : ''}
                {op.reason}
              </p>
              {op.returnedFaultySerial && (
                <p className="mt-0.5 font-mono text-amber-600">
                  {t('cop.returnedFaultySerial')}: {op.returnedFaultySerial}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-gray-400">{t('cop.empty')}</p>
      )}

      {swapOpen && (
        <StockOperationModal
          lockedTicket={{
            id: ticket.id,
            ticketNo: ticket.ticketNo,
            title: ticket.title,
            datacenterId: ticket.datacenter?.id ?? null,
            serialNumber: ticket.serialNumber ?? null,
          }}
          warehouses={warehouses.data ?? []}
          parts={parts.data ?? []}
          assets={assets.data ?? []}
          datacenters={options.data?.datacenters ?? []}
          onClose={() => setSwapOpen(false)}
        />
      )}
    </div>
  );
}
