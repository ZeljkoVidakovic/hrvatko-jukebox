import { useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';

interface Source {
  id: number;
  name: string;
  type: string;
  enabled: number;
  last_status: string;
  station_count: number;
  last_error: string | null;
}

interface Station {
  id: number;
  name: string;
  countrycode: string | null;
  codec: string | null;
  bitrate: number | null;
  tags: string | null;
  favorite: number;
}

export function RadioPanel() {
  const [sources, setSources] = useState<Source[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [q, setQ] = useState('');
  const [country, setCountry] = useState('HR');
  const [note, setNote] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  const { t } = useI18n();

  async function loadSources() {
    const data = await api<{ sources: Source[] }>('/api/admin/radio/sources');
    setSources(data.sources);
  }

  async function loadStations() {
    const params = new URLSearchParams({ country, limit: '30' });
    if (q) params.set('q', q);
    const data = await api<{ stations: Station[] }>(`/api/admin/radio/stations?${params}`);
    setStations(data.stations);
  }

  useEffect(() => {
    void loadSources().catch((err: unknown) => setNote(err instanceof Error ? err.message : 'No sources'));
  }, []);

  useEffect(() => {
    void loadStations().catch((err: unknown) => setNote(err instanceof Error ? err.message : 'No stations'));
  }, [q, country]);

  return (
    <section className="mb-6 flex flex-col gap-3 rounded-2xl border border-amber-200/15 p-3">
      <h2 className="text-lg">{t('radio')}</h2>
      <p className="text-sm text-amber-100/70">{t('radioIntro')}</p>
      <div className="flex flex-wrap gap-2">
        {sources.map((source) => (
          <div key={source.id} className="rounded-lg bg-stone-900 px-3 py-2 text-sm">
            <p>{source.name}</p>
            <p className="text-amber-100/60">
              {source.type} · {source.station_count} · {source.last_status}
              {source.enabled ? '' : ' · off'}
            </p>
            <div className="mt-1 flex gap-2">
              <button
                type="button"
                className="underline"
                onClick={() => void api(`/api/admin/radio/sources/${source.id}/refetch`, { method: 'POST', body: '{}' }).then(loadSources)}
              >
                {t('refetch')}
              </button>
              <button
                type="button"
                className="underline"
                onClick={() =>
                  void api(`/api/admin/radio/sources/${source.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ enabled: !source.enabled }),
                  }).then(loadSources)
                }
              >
                {source.enabled ? t('disable') : t('enable')}
              </button>
            </div>
            {source.last_error ? <p className="text-red-300">{source.last_error}</p> : null}
          </div>
        ))}
      </div>
      <button
        type="button"
        className="self-start rounded-lg bg-stone-800 px-3 py-2 text-sm"
        onClick={() => void api('/api/admin/radio/refetch-all', { method: 'POST', body: '{}' }).then(() => loadSources())}
      >
        {t('refetchAll')}
      </button>
      <div className="flex gap-2">
        <input
          className="flex-1 rounded-lg bg-stone-900 px-3 py-2"
          placeholder={t('searchStations')}
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
        <input
          className="w-20 rounded-lg bg-stone-900 px-3 py-2"
          value={country}
          onChange={(event) => setCountry(event.target.value.toUpperCase())}
          aria-label={t('country')}
        />
      </div>
      <ul className="flex flex-col gap-1">
        {stations.map((station) => (
          <li key={station.id} className="flex items-center justify-between gap-2 rounded-lg bg-stone-900 px-3 py-2 text-sm">
            <span className="truncate">
              {station.name}
              <span className="text-amber-100/50">
                {' '}
                · {station.countrycode} {station.codec} {station.bitrate ?? ''}
              </span>
            </span>
            <span className="flex gap-2">
              <button
                type="button"
                className="underline"
                onClick={() => void api(`/api/admin/radio/favorites/${station.id}`, { method: station.favorite ? 'DELETE' : 'PUT' }).then(loadStations)}
              >
                {station.favorite ? '★' : '☆'}
              </button>
              <button
                type="button"
                className="rounded bg-amber-500 px-2 py-1 text-stone-950"
                onClick={() => void api('/api/admin/radio/play', { method: 'POST', body: JSON.stringify({ stationId: station.id }) })}
              >
                {t('play')}
              </button>
            </span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="self-start rounded-lg bg-stone-800 px-3 py-2 text-sm"
        onClick={() => void api('/api/admin/radio/stop', { method: 'POST', body: '{}' }).then(() => setNote(t('backToQueue')))}
      >
        {t('backToQueue')}
      </button>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void api('/api/admin/radio/stations', {
            method: 'POST',
            body: JSON.stringify({ name: manualName, streamUrl: manualUrl }),
          }).then(() => {
            setManualName('');
            setManualUrl('');
            setCountry('');
            return loadStations();
          });
        }}
      >
        <input className="rounded-lg bg-stone-900 px-3 py-2" placeholder={t('stationName')} value={manualName} onChange={(event) => setManualName(event.target.value)} />
        <input className="min-w-48 flex-1 rounded-lg bg-stone-900 px-3 py-2" placeholder="https://stream" value={manualUrl} onChange={(event) => setManualUrl(event.target.value)} />
        <button type="submit" className="rounded-lg bg-stone-800 px-3 py-2 text-sm">
          {t('addStation')}
        </button>
      </form>
      <p className="text-sm text-amber-100/70">{note}</p>
    </section>
  );
}
