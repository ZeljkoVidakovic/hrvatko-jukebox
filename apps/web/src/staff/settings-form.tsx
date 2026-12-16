import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import type { PartyMode } from '@hrvatko-jukebox/shared';
import { staffApi } from '../api';
import { FolderPicker } from '../components/FolderPicker';
import { ModeSwitch } from '../components/ModeSwitch';
import { useI18n } from '../i18n';
import { Button } from '../ui/button';

const COUNTRIES = ['HR', 'SI', 'BA', 'RS', 'DE', 'AT', 'PL', 'FR', 'IT', 'HU'];

type Settings = {
  queueSkipEnabled: boolean;
  queueSkipPriceMinor: number;
  radioCountries: string[];
  tvShowNowPlaying: boolean;
  tvShowQueue: boolean;
  tvShowQr: boolean;
  tvShowSponsors: boolean;
  tvShowProducts: boolean;
  venueName: string;
  currency: string;
  listenPort: number;
  httpsEnabled: boolean;
  volume: number;
  defaultLocale: string;
  explicitFilter: boolean;
  guestsCanQueue: boolean;
  guestsCanSkip: boolean;
  joinApproval: 'off' | 'on';
  tvShowNames: boolean;
  allowGuestUploads: boolean;
  perUserLimit: number | null;
  partyMode: PartyMode;
  limitLockedByEvent?: boolean;
  effectivePerUserLimit?: number | null;
  uploadsRoot: string | null;
  dataDir: string;
  backupsDir: string;
  castAppId?: string;
  autoplayWhenEmpty?: 'off' | 'shuffle_library' | 'radio';
  importMaxBytes?: number;
  importMaxFiles?: number;
  importAllowNas?: boolean;
};

function errText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function SettingsForm() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => staffApi<Settings>('/api/admin/settings'),
  });
  const roots = useQuery({
    queryKey: ['library-roots'],
    queryFn: () => staffApi<{ roots: { id: number; path: string; kind: string; lastScanStatus: string | null }[] }>('/api/admin/library/roots'),
  });
  const scan = useQuery({
    queryKey: ['library-scan'],
    queryFn: () => staffApi<{ running?: boolean; done?: number; total?: number; status?: string }>('/api/admin/library/scan'),
    refetchInterval: 2000,
  });
  const backups = useQuery({
    queryKey: ['backups'],
    queryFn: () => staffApi<{ files: string[] }>('/api/backup'),
  });
  const outputs = useQuery({
    queryKey: ['outputs'],
    queryFn: () => staffApi<{ devices: { name: string; description: string }[]; current: { name: string } | null }>('/api/outputs'),
  });
  const loaded = query.data;
  const [folder, setFolder] = useState('');
  const [uploads, setUploads] = useState('');
  const [venue, setVenue] = useState('');
  const [port, setPort] = useState('');
  const [price, setPrice] = useState('');
  const [limit, setLimit] = useState('');
  const [volume, setVolume] = useState('');
  const [currency, setCurrency] = useState('');
  const [locale, setLocale] = useState('');
  const [party, setParty] = useState('');
  const [castAppId, setCastAppId] = useState('');
  const [applyNow, setApplyNow] = useState(false);
  const [countries, setCountries] = useState<string[]>([]);
  const [flags, setFlags] = useState<Partial<Settings>>({});
  const countryValue = countries.length ? countries : (loaded?.radioCountries ?? ['HR']);
  const flag = <K extends keyof Settings>(key: K, fallback: Settings[K]): Settings[K] =>
    (flags[key] as Settings[K] | undefined) ?? loaded?.[key] ?? fallback;

  if (!loaded) return <p>{t('staff.empty')}</p>;

  function save(event: FormEvent) {
    event.preventDefault();
    const body = {
      venueName: venue || loaded!.venueName || 'Hrvatko',
      currency: (currency || loaded!.currency || 'EUR').toUpperCase(),
      defaultLocale: locale || loaded!.defaultLocale,
      partyMode: (party || loaded!.partyMode) as PartyMode,
      listenPort: Number(port || loaded!.listenPort),
      httpsEnabled: flag('httpsEnabled', false),
      volume: Number(volume || loaded!.volume),
      queueSkipEnabled: flag('queueSkipEnabled', false),
      queueSkipPriceMinor: Number(price || loaded!.queueSkipPriceMinor || 0),
      radioCountries: countryValue,
      allowGuestUploads: flag('allowGuestUploads', true),
      guestsCanQueue: flag('guestsCanQueue', true),
      guestsCanSkip: flag('guestsCanSkip', true),
      joinApproval: flag('joinApproval', loaded!.joinApproval ?? 'off'),
      autoplayWhenEmpty: flag('autoplayWhenEmpty', loaded!.autoplayWhenEmpty ?? 'off'),
      importAllowNas: flag('importAllowNas', loaded!.importAllowNas ?? false),
      importMaxFiles: loaded!.importMaxFiles,
      importMaxBytes: loaded!.importMaxBytes,
      tvShowNames: flag('tvShowNames', true),
      perUserLimit: limit === '' ? loaded!.perUserLimit : limit === '0' ? null : Number(limit),
      applyLimitToEvent: applyNow,
      explicitFilter: flag('explicitFilter', false),
      tvShowNowPlaying: flag('tvShowNowPlaying', true),
      tvShowQueue: flag('tvShowQueue', true),
      tvShowQr: flag('tvShowQr', true),
      tvShowSponsors: flag('tvShowSponsors', true),
      tvShowProducts: flag('tvShowProducts', true),
      uploadsRootPath: uploads || undefined,
      castAppId: castAppId || loaded!.castAppId || '',
    };
    void staffApi<{ restartRequired?: boolean }>('/api/admin/settings', { method: 'PATCH', body: JSON.stringify(body) })
      .then((saved) => {
        toast.success(saved.restartRequired ? t('staff.restartHint') : t('common.save'));
        return query.refetch();
      })
      .catch((error: unknown) => toast.error(errText(error, t('staff.settings'))));
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={save}>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.venue')}
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" value={venue || loaded.venueName} onChange={(event) => setVenue(event.target.value)} />
      </label>
      <label className="flex flex-col gap-2 text-sm">
        {t('jukebox.partyMode')}
        <ModeSwitch
          value={(party || loaded.partyMode) as PartyMode}
          onChange={(next) => {
            setParty(next);
            void staffApi('/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ partyMode: next }) })
              .then(() => query.refetch())
              .catch((error: unknown) => toast.error(errText(error, t('staff.settings'))));
          }}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.language')}
        <select className="min-h-12 rounded-xl bg-stone-900 px-3" value={locale || loaded.defaultLocale} onChange={(event) => setLocale(event.target.value)}>
          <option value="hr">hr</option>
          <option value="en">en</option>
          <option value="fr">fr</option>
          <option value="de">de</option>
          <option value="pl">pl</option>
        </select>
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          {t('staff.currency')}
          <input className="min-h-12 rounded-xl bg-stone-900 px-3" maxLength={3} value={currency || loaded.currency} onChange={(event) => setCurrency(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('staff.skipPrice')}
          <input className="min-h-12 rounded-xl bg-stone-900 px-3" inputMode="numeric" value={price || String(loaded.queueSkipPriceMinor)} onChange={(event) => setPrice(event.target.value)} />
        </label>
      </div>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={flag('queueSkipEnabled', false)} onChange={(event) => setFlags({ ...flags, queueSkipEnabled: event.target.checked })} />
        {t('staff.skipPrice')}
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input
          type="checkbox"
          checked={flag('joinApproval', loaded.joinApproval ?? 'off') === 'on'}
          onChange={(event) => setFlags({ ...flags, joinApproval: event.target.checked ? 'on' : 'off' })}
        />
        {t('staff.approveGuests')}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.autoplayEmpty')}
        <select
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={flag('autoplayWhenEmpty', loaded.autoplayWhenEmpty ?? 'off')}
          onChange={(event) =>
            setFlags({ ...flags, autoplayWhenEmpty: event.target.value as Settings['autoplayWhenEmpty'] })
          }
        >
          <option value="off">{t('staff.autoplaySilence')}</option>
          <option value="radio">{t('staff.autoplayRadio')}</option>
          <option value="shuffle_library">{t('staff.autoplayShuffle')}</option>
        </select>
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input
          type="checkbox"
          checked={flag('importAllowNas', loaded.importAllowNas ?? false)}
          onChange={(event) => setFlags({ ...flags, importAllowNas: event.target.checked })}
        />
        {t('staff.allowNas')}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.library')}
        <span className="flex min-w-0 flex-wrap gap-2">
          <input className="min-h-12 min-w-0 flex-1 rounded-xl bg-stone-900 px-3" value={folder} onChange={(event) => setFolder(event.target.value)} />
          <FolderPicker staff value={folder} onSelect={setFolder} />
          <Button
            type="button"
            onClick={() =>
              void staffApi('/api/admin/library/roots', { method: 'POST', body: JSON.stringify({ path: folder }) }).then(() => {
                setFolder('');
                return roots.refetch();
              })
            }
          >
            {t('staff.create')}
          </Button>
        </span>
      </label>
      <ul className="text-sm">
        {(roots.data?.roots ?? []).map((root) => (
          <li key={root.id} className="flex items-center justify-between gap-2">
            <span className="truncate">{root.path}</span>
            {root.kind === 'uploads' ? null : (
              <Button tone="quiet" type="button" onClick={() => void staffApi(`/api/admin/library/roots/${root.id}`, { method: 'DELETE' }).then(() => roots.refetch())}>
                {t('jukebox.remove')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Button
        type="button"
        tone="quiet"
        onClick={() => void staffApi('/api/admin/library/rescan', { method: 'POST', body: '{}' }).then(() => scan.refetch())}
      >
        {t('staff.rescan')} {scan.data?.status ?? ''}
      </Button>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.uploadsFolder')}
        <span className="flex min-w-0 flex-wrap gap-2">
          <input className="min-h-12 min-w-0 flex-1 rounded-xl bg-stone-900 px-3" placeholder={loaded.uploadsRoot ?? ''} value={uploads} onChange={(event) => setUploads(event.target.value)} />
          <FolderPicker staff value={uploads || loaded.uploadsRoot || ''} onSelect={setUploads} />
        </span>
      </label>
      <p className="text-sm text-stone-400">
        {t('staff.dataFolder')}: {loaded.dataDir}
      </p>
      <p className="text-sm text-stone-400">
        {t('staff.backups')}: {loaded.backupsDir}
      </p>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.port')}
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" inputMode="numeric" value={port || String(loaded.listenPort)} onChange={(event) => setPort(event.target.value)} />
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={flag('httpsEnabled', false)} onChange={(event) => setFlags({ ...flags, httpsEnabled: event.target.checked })} />
        {t('staff.https')}
      </label>
      <p className="text-sm text-amber-100/80">{t('staff.restartHint')}</p>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.output')}
        <select
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={outputs.data?.current?.name ?? 'auto'}
          onChange={(event) => void staffApi('/api/admin/outputs', { method: 'PUT', body: JSON.stringify({ name: event.target.value }) })}
        >
          <option value="auto">auto</option>
          {(outputs.data?.devices ?? []).map((device) => (
            <option key={device.name} value={device.name}>
              {device.description || device.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.volume')}
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" inputMode="numeric" value={volume || String(loaded.volume)} onChange={(event) => setVolume(event.target.value)} />
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={flag('allowGuestUploads', true)} onChange={(event) => setFlags({ ...flags, allowGuestUploads: event.target.checked })} />
        {t('staff.guestUpload')}
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={flag('guestsCanQueue', true)} onChange={(event) => setFlags({ ...flags, guestsCanQueue: event.target.checked })} />
        {t('staff.guestQueue')}
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={flag('guestsCanSkip', true)} onChange={(event) => setFlags({ ...flags, guestsCanSkip: event.target.checked })} />
        {t('staff.guestSkip')}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.songLimit')}
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" inputMode="numeric" placeholder={loaded.perUserLimit == null ? '∞' : String(loaded.perUserLimit)} value={limit} onChange={(event) => setLimit(event.target.value)} />
      </label>
      {loaded.limitLockedByEvent ? (
        <>
          <p className="text-sm text-amber-100/80">{t('limitLocked')}</p>
          <label className="flex min-h-12 items-center gap-2">
            <input type="checkbox" checked={applyNow} onChange={(event) => setApplyNow(event.target.checked)} />
            {t('applyLimitNow')}
          </label>
        </>
      ) : null}
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={flag('explicitFilter', false)} onChange={(event) => setFlags({ ...flags, explicitFilter: event.target.checked })} />
        {t('staff.explicit')}
      </label>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="text-sm">{t('staff.countries')}</legend>
        {COUNTRIES.map((code) => (
          <label key={code} className="flex min-h-12 items-center gap-2 rounded-xl bg-stone-900 px-3">
            <input
              type="checkbox"
              checked={countryValue.includes(code)}
              onChange={(event) => {
                const next = event.target.checked ? [...countryValue, code] : countryValue.filter((item) => item !== code);
                setCountries(next.length ? next : ['HR']);
              }}
            />
            {code}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.castAppId')}
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" value={castAppId || loaded.castAppId || ''} onChange={(event) => setCastAppId(event.target.value)} />
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm">{t('staff.tv')}</legend>
        {(['tvShowNowPlaying', 'tvShowQueue', 'tvShowQr', 'tvShowSponsors', 'tvShowProducts', 'tvShowNames'] as const).map((key) => (
          <label key={key} className="flex min-h-12 items-center gap-2">
            <input type="checkbox" checked={flag(key, true)} onChange={(event) => setFlags({ ...flags, [key]: event.target.checked })} />
            {key}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.venue')}
        <input
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            const body = new FormData();
            body.append('file', file);
            const headers = new Headers();
            const token = localStorage.getItem('hj.staffToken');
            if (token) headers.set('authorization', `Bearer ${token}`);
            void fetch('/api/venue/logo', { method: 'POST', body, headers }).then(() => toast.success(t('staff.venue')));
          }}
        />
      </label>
      <div className="rounded-xl bg-stone-900 p-3">
        <p className="text-sm">{t('staff.tv')}</p>
        <p className="text-sm text-stone-400">{t('staff.tvLayout')}</p>
        {(['queue', 'menu', 'sponsors', 'mixed'] as const).map((screen) => (
          <a key={screen} className="block min-h-12 break-all underline" href={`/tv?screen=${screen}`}>
            {`/tv?screen=${screen}`}
          </a>
        ))}
        <p className="break-all text-sm">{`${location.origin}/tv`}</p>
        <Button
          tone="quiet"
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(`${location.origin}/tv`).then(() => toast.success(t('common.copied')));
          }}
        >
          {t('common.copy')}
        </Button>
      </div>
      <Button type="submit">{t('common.save')}</Button>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          tone="quiet"
          onClick={() =>
            void staffApi('/api/admin/restart', { method: 'POST', body: '{}' })
              .then(() => toast.success(t('staff.restart')))
              .catch((error: unknown) => toast.error(errText(error, t('staff.restart'))))
          }
        >
          {t('staff.restart')}
        </Button>
        <Button type="button" tone="quiet" onClick={() => void staffApi('/api/backup', { method: 'POST', body: '{}' }).then(() => backups.refetch())}>
          {t('staff.backupNow')}
        </Button>
        <Button
          type="button"
          tone="quiet"
          onClick={() => {
            if (!window.confirm(t('staff.confirmReset'))) return;
            void staffApi('/api/admin/reset', { method: 'POST', body: JSON.stringify({ confirm: 'RESET' }) }).then(() => query.refetch());
          }}
        >
          {t('staff.reset')}
        </Button>
      </div>
      <ul className="text-sm">
        {(backups.data?.files ?? []).map((file) => (
          <li key={file} className="flex items-center justify-between gap-2">
            <span className="truncate">{file}</span>
            <Button
              type="button"
              tone="quiet"
              onClick={() => {
                if (!window.confirm(t('staff.restore'))) return;
                void staffApi('/api/backup/restore', { method: 'POST', body: JSON.stringify({ file }) }).then(() => toast.success(t('staff.restartHint')));
              }}
            >
              {t('staff.restore')}
            </Button>
          </li>
        ))}
      </ul>
    </form>
  );
}
