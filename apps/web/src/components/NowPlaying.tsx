import { useEffect, useRef, useState } from 'react';
import { absoluteUrl, api } from '../api';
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
  const isAdmin = useJukebox((state) => state.isAdmin);
  const radioMode = useJukebox((state) => state.radioMode);
  const radioName = useJukebox((state) => state.radioName);
  const radioIcy = useJukebox((state) => state.radioIcy);
  const track = now?.track;
  const duration = playback?.durationMs || track?.durationMs || 0;
  const position = playback?.positionMs ?? 0;
  const ratio = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  const audio = useRef<HTMLAudioElement>(null);
  const [listen, setListen] = useState(false);
  const trackId = playback?.trackId;
  const { t } = useI18n();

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
    void api<{ token: string }>(`/api/stream-token/${trackId}`)
      .then((signed) => {
        if (cancelled) return;
        const next = absoluteUrl(`/api/stream/${trackId}?st=${signed.token}`);
        if (!element.src.endsWith(signed.token)) {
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

  return (
    <section className="sticky bottom-0 mt-6 rounded-2xl border border-amber-200/20 bg-stone-950/95 p-4 backdrop-blur">
      <div className="flex items-center gap-3">
        {track?.artHash ? (
          <img alt="" src={absoluteUrl(`/api/art/${track.artHash}`)} className="h-14 w-14 rounded-lg object-cover" />
        ) : (
          <div className="h-14 w-14 rounded-lg bg-amber-950" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-medium">{radioMode === 'radio' ? radioName || t('radio') : track?.title || t('nothingPlaying')}</p>
          <p className="truncate text-sm text-amber-100/70">
            {radioMode === 'radio' ? radioIcy || t('live') : track?.artist || t('addFromLibrary')}
          </p>
        </div>
        <button
          type="button"
          className="rounded-full bg-stone-800 px-4 py-2"
          onClick={() => setListen((value) => !value)}
        >
          {listen ? t('speakerOff') : t('listenHere')}
        </button>
        <audio ref={audio} />
        {isAdmin ? (
          <>
            <button
              type="button"
              className="rounded-full bg-amber-500 px-4 py-2 font-medium text-stone-950"
              onClick={() => void (playback?.state === 'playing' ? pause() : resume())}
            >
              {playback?.state === 'playing' ? t('pause') : t('play')}
            </button>
            <button type="button" className="rounded-full bg-stone-800 px-4 py-2" onClick={() => void previous()}>
              {t('previous')}
            </button>
            <button type="button" className="rounded-full bg-stone-800 px-4 py-2" onClick={() => void next()}>
              {t('next')}
            </button>
          </>
        ) : null}
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-stone-800">
        <div className="h-full bg-amber-400" style={{ width: `${ratio}%` }} />
      </div>
      {isAdmin ? (
        <label className="mt-3 flex items-center gap-3 text-sm text-amber-100/70">
          {t('volume')}
          <input
            type="range"
            min={0}
            max={100}
            value={playback?.volume ?? 80}
            onChange={(event) => void volume(Number(event.target.value))}
          />
        </label>
      ) : null}
      <ol className="mt-3 max-h-40 space-y-1 overflow-auto text-sm">
        {items.map((item, index) => (
          <li key={item.id} className="flex justify-between gap-3">
            <span className="truncate">
              {index + 1}. {item.track.title}
              <span className="text-amber-200/50"> · {item.addedBy.nickname || t('guest')}</span>
            </span>
          </li>
        ))}
        {items.length === 0 ? <li className="text-amber-200/50">{t('queueEmpty')}</li> : null}
      </ol>
    </section>
  );
}
