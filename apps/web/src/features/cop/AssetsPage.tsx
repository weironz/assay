import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../stores/auth';
import { api } from '../../lib/api';
import {
  Asset,
  Options,
  Page,
  SparePartUnit,
  dictionaryOptions,
  exportCSV,
  useCopQuery,
} from './api';
import {
  ActiveFilterBar,
  Activity,
  ColumnFilterHeader,
  Files,
  Field,
  Failure,
  InlineSearchInput,
  PageHeading,
  Pager,
  ResourceForm,
  Status,
  button,
  dangerText,
  panel,
  secondary,
} from './ui';

const states = [
  'PENDING_REGISTRATION',
  'IN_STOCK',
  'IN_USE',
  'MAINTENANCE',
  'RETIRED',
];

export function useAssetFields(options?: Options, asset?: Asset): Field[] {
  const { t } = useTranslation();
  const named = (values: { id: string; name: string }[] = []) =>
    values.map((v) => ({ value: v.id, label: v.name }));
  const status = asset?.status === 'RETIRED' ? ['RETIRED'] : states;
  const dicts = options?.dictionaries;
  return [
    ...(asset?.code ? [{ key: 'code', readonly: true }] : []),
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
    { key: 'serialNumber' },
    {
      key: 'status',
      type: 'select',
      required: true,
      options: status.map((v) => ({ value: v, label: t('cop.' + v) })),
    },
    { key: 'custodianId', type: 'select', options: named(options?.users) },
    {
      key: 'departmentId',
      type: 'select',
      options: named(options?.departments.filter((d) => d.active)),
    },
    {
      key: 'datacenterId',
      type: 'select',
      options: named(options?.datacenters),
    },
    { key: 'clusterId', type: 'select', options: named(options?.clusters) },
    { key: 'location' },
    { key: 'rackName' },
    { key: 'rackUnit' },
    { key: 'ownerName' },
    {
      key: 'ownership',
      type: 'select',
      required: true,
      options: ['UNCONFIRMED', 'OWNED', 'LEASED', 'CUSTOMER'].map((v) => ({
        value: v,
        label: t('cop.' + v),
      })),
    },
    { key: 'purchaseDate', type: 'date' },
    { key: 'purchaseCost' },
    { key: 'currency' },
    { key: 'warrantyUntil', type: 'date' },
    { key: 'labelVerified', type: 'checkbox' },
    { key: 'description', type: 'textarea' },
  ];
}

export default function AssetsPage() {
  const { t } = useTranslation();
  const { has } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState(''),
    [draft, setDraft] = useState(''),
    [status, setStatus] = useState(''),
    [datacenterId, setDatacenterId] = useState(''),
    [category, setCategory] = useState(''),
    [manufacturer, setManufacturer] = useState(''),
    [model, setModel] = useState(''),
    [registered, setRegistered] = useState(''),
    [page, setPage] = useState(1),
    [creating, setCreating] = useState(false),
    [editingAsset, setEditingAsset] = useState<Asset | null>(null);

  const filterParams = {
    search: search || undefined,
    status: status || undefined,
    datacenterId: datacenterId || undefined,
    category: category || undefined,
    manufacturer: manufacturer || undefined,
    model: model || undefined,
    registered: registered || undefined,
  };

  const query = useCopQuery<Page<Asset>>('/assets', {
    ...filterParams,
    page,
  });
  const options = useCopQuery<Options>('/platform/options');
  const fields = useAssetFields(options.data);
  const editFields = useAssetFields(options.data, editingAsset ?? undefined);

  const exporting = useMutation({
    mutationFn: () =>
      exportCSV('/assets/export', filterParams, 'greenstor-assets.csv'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.delete('/assets/' + id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cop'] }),
  });

  const resetFilters = () => {
    setDraft('');
    setSearch('');
    setStatus('');
    setDatacenterId('');
    setCategory('');
    setManufacturer('');
    setModel('');
    setRegistered('');
    setPage(1);
  };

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
  if (registered)
    activeTags.push({
      key: 'registered',
      label: `${t('cop.code')}: ${t(registered === 'yes' ? 'cop.registeredYes' : 'cop.registeredNo')}`,
      clear: () => {
        setRegistered('');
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
  if (datacenterId)
    activeTags.push({
      key: 'site',
      label: `${t('cop.datacenterId')}: ${options.data?.datacenters.find((d) => d.id === datacenterId)?.name || datacenterId}`,
      clear: () => {
        setDatacenterId('');
        setPage(1);
      },
    });
  if (status)
    activeTags.push({
      key: 'status',
      label: `${t('cop.status')}: ${t('cop.' + status)}`,
      clear: () => {
        setStatus('');
        setPage(1);
      },
    });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-semibold">{t('cop.assets')}</h1>
          {query.data && (
            <span className="text-sm text-gray-400">{query.data.total}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <InlineSearchInput
            value={draft}
            placeholder={t('cop.assetsSearchPlaceholder')}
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
          {has('asset:manage') && (
            <Link className={secondary} to="/assets/import">
              {t('cop.importAssets')}
            </Link>
          )}
          <button
            className={secondary}
            disabled={exporting.isPending}
            onClick={() => exporting.mutate()}
          >
            {t('cop.export')}
          </button>
          {has('asset:manage') && (
            <button className={button} onClick={() => setCreating(true)}>
              {t('cop.newAsset')}
            </button>
          )}
        </div>
      </div>
      <ActiveFilterBar
        tags={activeTags}
        resetLabel={t('cop.resetFilters')}
        onReset={resetFilters}
      />
      {query.isError && <Failure error={query.error} retry={query.refetch} />}{' '}
      {exporting.isError && <Failure error={exporting.error} />}
      {deleteMut.isError && <Failure error={deleteMut.error} />}
      <div className={panel + ' overflow-x-auto'}>
        <table className="w-full text-left text-sm">
          <thead className="border-b text-xs text-gray-500">
            <tr>
              <ColumnFilterHeader
                label={t('cop.code')}
                value={registered}
                options={[
                  { value: 'yes', label: t('cop.registeredYes') },
                  { value: 'no', label: t('cop.registeredNo') },
                ]}
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setRegistered(v);
                  setPage(1);
                }}
              />
              <th className="whitespace-nowrap pb-2.5 pr-4">{t('cop.name')}</th>
              <ColumnFilterHeader
                label={t('cop.category')}
                value={category}
                options={dictionaryOptions(options.data?.dictionaries?.categories)}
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
                options={dictionaryOptions(options.data?.dictionaries?.manufacturers)}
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
                options={dictionaryOptions(options.data?.dictionaries?.models)}
                allowText
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setModel(v);
                  setPage(1);
                }}
              />
              <th className="whitespace-nowrap pb-2.5 pr-4">
                {t('cop.serialNumber')}
              </th>
              <ColumnFilterHeader
                label={t('cop.datacenterId')}
                value={datacenterId}
                options={(options.data?.datacenters ?? []).map((dc) => ({
                  value: dc.id,
                  label: dc.name,
                }))}
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setDatacenterId(v);
                  setPage(1);
                }}
              />
              <th className="whitespace-nowrap pb-2.5 pr-4">
                {t('cop.custodianId')}
              </th>
              <ColumnFilterHeader
                label={t('cop.status')}
                value={status}
                options={states.map((s) => ({ value: s, label: t('cop.' + s) }))}
                allLabel={t('cop.all')}
                filterPlaceholder={t('cop.filterPlaceholder')}
                onChange={(v) => {
                  setStatus(v);
                  setPage(1);
                }}
              />
              {has('asset:manage') && (
                <th className="whitespace-nowrap pb-2.5 text-right">
                  {t('cop.actions')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {query.data?.items.map((a) => (
              <tr
                className="border-b border-gray-100 hover:bg-gray-50/60 dark:border-gray-800 dark:hover:bg-gray-800/40"
                key={a.id}
              >
                <td className="whitespace-nowrap py-2.5 pr-4">
                  <Link
                    className="font-mono text-xs font-medium text-brand-700 underline dark:text-brand-300"
                    to={'/assets/' + a.id}
                  >
                    {a.code || t('cop.awaitingNumber')}
                  </Link>
                </td>
                <td className="py-2.5 pr-4 font-medium">{a.name}</td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-gray-600 dark:text-gray-300">
                  {a.category || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-gray-600 dark:text-gray-300">
                  {a.manufacturer || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                  {a.model || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs">
                  {a.serialNumber || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                  {a.datacenter?.name || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4 text-xs">
                  {a.custodian?.name || '—'}
                </td>
                <td className="whitespace-nowrap py-2.5 pr-4">
                  <Status value={a.status} />
                </td>
                {has('asset:manage') && (
                  <td className="whitespace-nowrap text-right text-xs">
                    <button
                      type="button"
                      className="mr-3 text-brand-700 hover:underline dark:text-brand-300"
                      onClick={() => setEditingAsset(a)}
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
                            t('cop.confirmDeleteAsset', { name: a.name }),
                          )
                        ) {
                          deleteMut.mutate(a.id);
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
        {query.isLoading && <p className="p-4">{t('cop.loading')}</p>}
        {query.data?.total === 0 && (
          <p className="p-4 text-gray-400">{t('cop.empty')}</p>
        )}
        <Pager page={page} total={query.data?.total ?? 0} onChange={setPage} />
      </div>
      {creating && (
        <ResourceForm
          title={t('cop.newAsset')}
          hint={t('cop.numberHint')}
          fields={fields}
          initial={{
            status: 'PENDING_REGISTRATION',
            currency: 'CNY',
            ownership: 'UNCONFIRMED',
            labelVerified: false,
          }}
          onClose={() => setCreating(false)}
          onSave={async (data) => {
            const response = await api.post<Asset>('/assets', data);
            await qc.invalidateQueries({ queryKey: ['cop'] });
            navigate('/assets/' + response.data.id);
          }}
        />
      )}
      {editingAsset && (
        <ResourceForm
          title={t('cop.edit') + ' · ' + editingAsset.name}
          hint={t('cop.labelHint')}
          fields={editFields}
          initial={{ ...editingAsset }}
          onClose={() => setEditingAsset(null)}
          onSave={async (data) => {
            await api.put('/assets/' + editingAsset.id, data);
            await qc.invalidateQueries({ queryKey: ['cop'] });
          }}
        />
      )}
    </>
  );
}

export function AssetDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { has } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const asset = useCopQuery<Asset>('/assets/' + id);
  const options = useCopQuery<Options>('/platform/options');
  const installedUnits = useCopQuery<Page<SparePartUnit>>(
    '/spare-part-units',
    { assetId: id, pageSize: 50 },
    has('inventory:read'),
  );
  const fields = useAssetFields(options.data, asset.data);
  const register = useMutation({
    mutationFn: () => api.post('/assets/' + id + '/register'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cop'] }),
  });
  const deleteMut = useMutation({
    mutationFn: () => api.delete('/assets/' + id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['cop'] });
      navigate('/assets');
    },
  });
  if (asset.isError)
    return <Failure error={asset.error} retry={asset.refetch} />;
  if (!asset.data) return <p>{t('cop.loading')}</p>;
  const a = asset.data;
  const rows: Record<string, any> = {
    code: a.code || t('cop.awaitingNumber'),
    serialNumber: a.serialNumber,
    category: a.category,
    manufacturer: a.manufacturer,
    model: a.model,
    datacenterId: a.datacenter?.name,
    clusterId: a.cluster?.name,
    rackName: a.rackName,
    rackUnit: a.rackUnit,
    location: a.location,
    departmentId: a.department?.name,
    custodianId: a.custodian?.name,
    ownerName: a.ownerName,
    ownership: t('cop.' + a.ownership),
    purchaseDate: a.purchaseDate?.slice(0, 10),
    purchaseCost: a.purchaseCost,
    currency: a.currency,
    warrantyUntil: a.warrantyUntil?.slice(0, 10),
  };
  return (
    <>
      <Link className="mb-4 inline-block text-sm text-brand-700" to="/assets">
        ← {t('cop.assets')}
      </Link>
      <PageHeading title={a.name} hint={a.code || t('cop.awaitingNumber')}>
        {!a.code && has('asset:manage') && (
          <button
            className={secondary}
            disabled={register.isPending}
            onClick={() => register.mutate()}
          >
            {t('cop.assignNumber')}
          </button>
        )}
        {has('asset:manage') && (
          <>
            <button className={button} onClick={() => setEditing(true)}>
              {t('cop.edit')}
            </button>
            <button
              className={secondary + ' text-red-600 dark:text-red-400'}
              disabled={deleteMut.isPending}
              onClick={() => {
                if (
                  window.confirm(t('cop.confirmDeleteAsset', { name: a.name }))
                ) {
                  deleteMut.mutate();
                }
              }}
            >
              {t('cop.delete')}
            </button>
          </>
        )}
      </PageHeading>
      {register.isError && <Failure error={register.error} />}
      {deleteMut.isError && <Failure error={deleteMut.error} />}
      <div className="grid gap-5 xl:grid-cols-2">
        <section className={panel}>
          <div className="mb-4 flex gap-2">
            <Status value={a.status} />
            <span className="text-sm text-gray-500">
              {t('cop.labelVerified')}: {a.labelVerified ? '✓' : '—'}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {Object.entries(rows).map(([key, v]) => (
              <div key={key}>
                <dt className="text-xs text-gray-400">{t('cop.' + key)}</dt>
                <dd className="mt-1 break-words text-sm">{v || '—'}</dd>
              </div>
            ))}
          </dl>
          {a.description && (
            <p className="mt-4 whitespace-pre-wrap text-sm text-gray-500">
              {a.description}
            </p>
          )}
          {a.sourceSystem && (
            <p className="mt-4 border-t pt-3 text-sm text-gray-500">
              {t('cop.source')}: {a.sourceSystem}
              {a.sourceUrl && (
                <a
                  className="ml-3 underline"
                  href={a.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  NetBox ↗
                </a>
              )}
            </p>
          )}
        </section>
        {has('inventory:read') && (
          <section className={panel}>
            <h2 className="mb-3 font-semibold">{t('cop.installedUnits')}</h2>
            {installedUnits.isError && <Failure error={installedUnits.error} />}
            <ul className="space-y-2 text-sm">
              {installedUnits.data?.items.map((u) => (
                <li
                  key={u.id}
                  className="flex items-start justify-between gap-2 border-b pb-2 dark:border-gray-800"
                >
                  <div>
                    <Link
                      className="font-medium text-brand-700 underline dark:text-brand-300"
                      to={'/spare-parts/' + u.sparePart.id}
                    >
                      {u.sparePart.name}
                    </Link>
                    <p className="font-mono text-xs text-gray-500">
                      SN: {u.serialNumber}
                      {u.slotLocation ? ` · ${u.slotLocation}` : ''}
                    </p>
                  </div>
                  <Status value={u.status} />
                </li>
              ))}
            </ul>
            {installedUnits.data?.total === 0 && (
              <p className="text-sm text-gray-400">{t('cop.empty')}</p>
            )}
          </section>
        )}
        <Files kind="asset" id={id} canWrite={has('asset:manage')} />
        <Activity kind="asset" id={id} />
      </div>
      {editing && (
        <ResourceForm
          title={t('cop.edit') + ' · ' + a.name}
          hint={t('cop.labelHint')}
          fields={fields}
          initial={{ ...a }}
          onClose={() => setEditing(false)}
          onSave={async (data) => {
            await api.put('/assets/' + id, data);
            await qc.invalidateQueries({ queryKey: ['cop'] });
          }}
        />
      )}
    </>
  );
}
