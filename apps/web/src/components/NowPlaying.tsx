import { useEffect, useRef, useState } from 'react';
import { absoluteUrl, api, newIdempotencyKey } from '../api';
import { Cover } from './Cover';
import { useI18n } from '../i18n';
import { useJukebox } from '../state/store';

export function NowPlaying() {
  const playback = useJukebox((state) => state.playback);
  const now = useJukebox((state) => state.nowPlaying);
  const items = useJukebox((state) => state.items);
  const pause = useJukebox((state) => state.pause);
  const resume = useJukebox((state) => state.resume);
  const next = useJukebox((state) => state.next);
  const previous = useJukebox((state) => state.previous);
  const volume = useJukebox((state) => state.volume);
  const mute = useJukebox((state) => state.mute);
  const seek = useJukebox((state) => state.seek);
  const nudge = useJukebox((state) => state.nudge);
  const isAdmin = useJukebox((state) => state.isAdmin);
  const skipPrice = useJukebox((state) => state.skipPriceMinor);
  const radioMode = useJukebox((state) => state.radioMode);
  const radioName = useJukebox((state) => state.radioName);
  const radioIcy = useJukebox((state) => state.radioIcy);
  const track = now?.track;
  const duration = playback?.durationMs || track?.durationMs || 0;
  const position = playback?.positionMs ?? 0;
  const audio = useRef<HTMLAudioElement>(null);
  const [listen, setListen] = useState(false);
  const [phoneVolume, setPhoneVolume] = useState(1);
  const [playOn, setPlayOn] = useState<'pc' | 'phone' | 'both'>('pc');
  const [favourites, setFavourites] = useState<{ id: number; name: string }[]>([]);
  const trackId = playback?.trackId;
  const { t } = useI18n();

  useEffect(() => {
    const element = audio.current;
    if (element) element.volume = phoneVolume;
  }, [phoneVolume]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || !track) {
      if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: radioMode === 'radio' ? radioName || t('radio') : track.title,
      artist: radioMode === 'radio' ? radioIcy || t('live') : track.artist,
    });
    navigator.mediaSession.playbackState = playback?.state === 'paused' ? 'paused' : playback?.state === 'playing' ? 'playing' : 'none';
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        if (isAdmin) void resume();
        else void audio.current?.play();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (isAdmin) void pause();
        else audio.current?.pause();
      });
      navigator.mediaSession.setActionHandler('nexttrack', isAdmin ? () => void next() : null);
      navigator.mediaSession.setActionHandler('previoustrack', isAdmin ? () => void previous() : null);
      navigator.mediaSession.setActionHandler('seekbackward', isAdmin ? () => void nudge(-10_000) : null);
      navigator.mediaSession.setActionHandler('seekforward', isAdmin ? () => void nudge(10_000) : null);
    } catch {
      /* older browsers */
    }
  }, [track, radioMode, radioName, radioIcy, playback?.state, isAdmin, t, resume, pause, next, previous, nudge]);

  useEffect(() => {
    const element = audio.current;
    if (!listen || !element) return;
    if (radioMode === 'radio') {
      let cancelled = false;
      void api<{ listenPath: string }>('/api/radio/now')
        .then((now) => {
          if (cancelled) return;
          element.src = absoluteUrl(now.listenPath);
          void element.play().catch(() => undefined);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }
    if (!trackId) return;
    let cancelled = false;
    void api<{ token: string }>('/api/stream-token/current')
      .then((signed) => {
        if (cancelled) return;
        const next = absoluteUrl(`/api/stream/current?st=${signed.token}`);
        if (!element.src.includes(signed.token)) {
          element.src = next;
          void element.play().catch(() => undefined);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [listen, radioMode, trackId]);

  useEffect(() => {
    const element = audio.current;
    if (!listen || !element || !playback || playback.state === 'idle') return;
    const target = playback.positionMs / 1000;
    if (Math.abs(element.currentTime - target) > 0.7) element.currentTime = target;
    if (playback.state === 'paused') element.pause();
  }, [listen, playback]);

  const controlClass = 'min-h-12 min-w-12 rounded-full bg-stone-800 px-3 text-sm';
  useEffect(() => {
    if (!isAdmin) return;
    void api<{ stations: { id: number; name: string }[] }>('/api/admin/radio/stations?favorites=1&limit=8')
      .then((data) => setFavourites(data.stations))
      .catch(() => undefined);
  }, [isAdmin]);

  const playOnChoice = (next: 'pc' | 'phone' | 'both') => {
    setPlayOn(next);
    setListen(next !== 'pc');
    if (isAdmin) void mute(next === 'phone');
  };

  return (
    <section className="sticky bottom-0 mt-6 max-w-full overflow-x-hidden rounded-2xl border border-amber-200/20 bg-stone-950/95 p-4 backdrop-blur">
      {playback?.lastError ? (
        <p className="mb-3 break-words rounded-xl bg-red-950/80 px-3 py-2 text-sm text-red-100" role="alert">
          {playback.lastError}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Cover hash={track?.artHash} title={track?.title} artist={track?.artist} className="h-14 w-14 shrink-0 rounded-lg text-base" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-medium">{radioMode === 'radio' ? radioName || t('radio') : track?.title || t('nothingPlaying')}</p>
          <p className="truncate text-sm text-amber-100/70">
            {radioMode === 'radio' ? radioIcy || t('live') : track?.artist || t('addFromLibrary')}
          </p>
          <p className="text-xs tabular-nums text-amber-200/70">
            {formatClock(position)} / {duration ? formatClock(duration) : '—'}
          </p>
        </div>
        <audio ref={audio} />
        {isAdmin ? (
          <div className="flex w-full flex-wrap gap-2 sm:w-auto" role="radiogroup" aria-label={t('playOn')}>
            <span className="self-center text-sm text-amber-100/70">{t('playOn')}</span>
            {([
              ['pc', t('playOnPc')],
              ['phone', t('playOnPhone')],
              ['both', t('playOnBoth')],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`${controlClass} ${playOn === id ? 'bg-amber-500 text-stone-950' : ''}`}
                aria-pressed={playOn === id}
                onClick={() => playOnChoice(id)}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <button type="button" className={controlClass} onClick={() => setListen((value) => !value)}>
            {listen ? t('speakerOff') : t('listenHere')}
          </button>
        )}
      </div>
      {listen ? (
        <p className="mt-2 text-sm text-amber-200">
          {t('playingOnPhone')}
          {typeof document !== 'undefined' && document.visibilityState === 'hidden' ? ` · ${t('phoneLockedWarn')}` : ''}
        </p>
      ) : null}
      {isAdmin ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="min-h-12 min-w-12 rounded-full bg-amber-500 px-4 font-medium text-stone-950" onClick={() => void (playback?.state === 'playing' ? pause() : resume())}>
            {playback?.state === 'playing' ? t('pause') : t('play')}
          </button>
          <button type="button" className={controlClass} onClick={() => void previous()}>
            {t('previous')}
          </button>
          <button type="button" className={controlClass} onClick={() => void next()}>
            {t('next')}
          </button>
          <button type="button" className={controlClass} onClick={() => void nudge(-10_000)}>
            {t('rewind')}
          </button>
          <button type="button" className={controlClass} onClick={() => void nudge(10_000)}>
            {t('forward')}
          </button>
          <button
            type="button"
            className={controlClass}
            onClick={() => {
              const first = favourites[0];
              if (first) void api('/api/admin/radio/play', { method: 'POST', body: JSON.stringify({ stationId: first.id }) });
            }}
          >
            {t('radio')}
          </button>
        </div>
      ) : null}
      {isAdmin && favourites.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <span className="self-center text-sm text-amber-100/70">{t('favouriteStations')}</span>
          {favourites.map((station) => (
            <button
              key={station.id}
              type="button"
              className="min-h-12 rounded-full bg-stone-800 px-3 text-sm"
              onClick={() => void api('/api/admin/radio/play', { method: 'POST', body: JSON.stringify({ stationId: station.id }) })}
            >
              {station.name}
            </button>
          ))}
        </div>
      ) : null}
      <label className="mt-3 flex min-h-12 flex-wrap items-center gap-3 text-sm text-amber-100/70">
        <span className="tabular-nums">{formatClock(position)}</span>
        <input
          type="range"
          min={0}
          max={Math.max(duration, 1)}
          step={250}
          value={Math.min(position, duration || 0)}
          className="min-h-12 min-w-0 flex-1"
          disabled={!isAdmin || !duration}
          onChange={(event) => {
            if (isAdmin) void seek(Number(event.target.value));
          }}
        />
        <span className="tabular-nums">{duration ? formatClock(duration) : '—'}</span>
      </label>
      {isAdmin ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-amber-100/70">
          <label className="flex min-h-12 min-w-0 flex-1 items-center gap-3">
            {t('volume')}
            <input
              type="range"
              min={0}
              max={100}
              className="min-h-12 min-w-0 flex-1"
              value={playback?.muted ? 0 : (playback?.volume ?? 80)}
              onChange={(event) => {
                if (playback?.muted) void mute(false);
                void volume(Number(event.target.value));
              }}
            />
          </label>
          <button type="button" className={controlClass} onClick={() => void mute(!(playback?.muted ?? false))}>
            {playback?.muted ? t('unmute') : t('mute')}
          </button>
        </div>
      ) : null}
      {listen ? (
        <label className="mt-3 flex min-h-12 items-center gap-3 text-sm text-amber-100/70">
          {t('volume')}
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            className="min-h-12 min-w-0 flex-1"
            value={phoneVolume}
            onChange={(event) => setPhoneVolume(Number(event.target.value))}
          />
        </label>
      ) : null}
      {isAdmin ? (
        <button type="button" className="mt-3 min-h-12 text-sm underline" onClick={() => void api('/api/admin/queue/clear', { method: 'POST' })}>
          {t('jukebox.clearQueue')}
        </button>
      ) : null}
      <ol className="mt-3 max-h-64 space-y-2 overflow-auto text-sm">
        {items.map((item, index) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="truncate">
              {index + 1}. {item.track.title}
              <span className="text-amber-200/50"> · {item.addedBy.nickname || t('guest')}</span>
            </span>
            <span className="flex flex-wrap gap-1">
              {skipPrice > 0 && index > 0 ? (
                <button
                  type="button"
                  className="min-h-12 rounded-full bg-amber-500 px-3 text-stone-950"
                  onClick={() =>
                    void api(`/api/queue/${item.id}/skip`, {
                      method: 'POST',
                      headers: { 'idempotency-key': newIdempotencyKey() },
                    })
                  }
                >
                  {t('jukebox.skip')}
                </button>
              ) : null}
              {isAdmin ? (
                <>
                  <button type="button" className="min-h-12 rounded-full bg-stone-800 px-3" onClick={() => void move(item.id, index === 0 ? null : items[index - 1]?.id ?? null, true)}>
                    {t('jukebox.playNext')}
                  </button>
                  <button type="button" className="min-h-12 rounded-full bg-stone-800 px-3" disabled={index === 0} onClick={() => void move(item.id, index <= 1 ? null : items[index - 2]?.id ?? null, false)}>
                    {t('jukebox.moveUp')}
                  </button>
                  <button
                    type="button"
                    className="min-h-12 rounded-full bg-stone-800 px-3"
                    disabled={index === items.length - 1}
                    onClick={() => void api(`/api/admin/queue/${item.id}/move`, { method: 'POST', body: JSON.stringify({ afterItemId: items[index + 1]?.id ?? item.id }) })}
                  >
                    {t('jukebox.moveDown')}
                  </button>
                  <button type="button" className="min-h-12 rounded-full bg-stone-800 px-3" onClick={() => void api(`/api/admin/queue/${item.id}`, { method: 'DELETE' })}>
                    {t('jukebox.remove')}
                  </button>
                </>
              ) : null}
            </span>
          </li>
        ))}
        {items.length === 0 ? <li className="text-amber-200/50">{t('queueEmpty')}</li> : null}
      </ol>
      {isAdmin ? <AdminPeople /> : null}
    </section>
  );
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function move(itemId: number, afterItemId: number | null, _next: boolean): Promise<unknown> {
  return api(`/api/admin/queue/${itemId}/move`, { method: 'POST', body: JSON.stringify({ afterItemId }) });
}

function AdminPeople() {
  const { t } = useI18n();
  const [users, setUsers] = useState<{ id: string; nickname: string; banned: boolean }[]>([]);
  useEffect(() => {
    void api<{ users: { id: string; nickname: string; banned: boolean }[] }>('/api/admin/users').then((data) => setUsers(data.users));
  }, []);
  return (
    <section className="mt-4">
      <h3 className="text-sm text-amber-100/70">{t('jukebox.users')}</h3>
      <ul className="mt-2 flex flex-col gap-2">
        {users.map((user) => (
          <li key={user.id} className="flex items-center justify-between gap-2">
            <span>{user.nickname}</span>
            <span className="flex gap-1">
              <button type="button" className="min-h-12 rounded-full bg-stone-800 px-3" onClick={() => void api(`/api/members/${user.id}/kick`, { method: 'POST', body: JSON.stringify({ reason: 'kick' }) })}>
                {t('jukebox.kick')}
              </button>
              <button type="button" className="min-h-12 rounded-full bg-stone-800 px-3" onClick={() => void api(user.banned ? `/api/admin/users/${user.id}/unban` : `/api/admin/users/${user.id}/ban`, { method: 'POST', body: user.banned ? undefined : JSON.stringify({}) })}>
                {user.banned ? t('jukebox.unban') : t('jukebox.ban')}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
