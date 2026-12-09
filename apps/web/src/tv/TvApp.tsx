import { useEffect, useState } from 'react';
import { absoluteUrl } from '../api';
import { Cover } from '../components/Cover';
import { useI18n } from '../i18n';

interface TvTrack {
  title?: string;
  artist?: string;
  artHash?: string | null;
}
interface TvItem {
  id: number;
  track?: TvTrack;
  addedBy?: { nickname?: string | null };
}
interface TvCard {
  key: string;
  title: string;
  image: string | null;
  price: string;
}
interface TvPayload {
  venueName: string;
  partyName: string;
  currency: string;
  logoUrl: string | null;
  joinUrl: string;
  qrSvg: string;
  screen: string;
  nowPlaying: { track?: TvTrack } | null;
  playback: { positionMs: number; durationMs: number | null; state: string } | null;
  queue: TvItem[];
  sponsors: { id: number; name: string; image: string | null }[];
  highlights: { id: number; name: Record<string, string>; effectiveMinor: number; image: string | null }[];
  rotationSeconds: number;
  show: { nowPlaying: boolean; queue: boolean; qr: boolean; sponsors: boolean; products: boolean };
}

export function TvApp() {
  const { t } = useI18n();
  const [data, setData] = useState<TvPayload | null>(null);
  const [slide, setSlide] = useState(0);
  const [tick, setTick] = useState<TvPayload['playback']>(null);

  useEffect(() => {
    let stop = false;
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    let attempt = 0;
    const screen = new URLSearchParams(location.search).get('screen');
    const query = screen ? `?screen=${encodeURIComponent(screen)}` : '';
    const load = () => {
      void fetch(`/api/tv${query}`)
        .then((res) => res.json())
        .then((body: TvPayload) => {
          if (!stop) setData(body);
        })
        .catch(() => undefined);
    };
    const connect = () => {
      if (stop) return;
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${proto}://${location.host}/ws`);
      socket.onopen = () => {
        attempt = 0;
        socket?.send(JSON.stringify({ type: 'auth', role: 'tv' }));
      };
      socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as {
          type?: string;
          positionMs?: number;
          durationMs?: number | null;
          state?: string;
        };
        if (message.type === 'playback.tick') {
          setTick({
            positionMs: message.positionMs ?? 0,
            durationMs: message.durationMs ?? null,
            state: message.state ?? 'playing',
          });
        }
        if (message.type === 'queue.updated' || message.type === 'state.snapshot') load();
      };
      socket.onclose = () => {
        if (stop) return;
        const delay = Math.min(15_000, 800 * 2 ** attempt);
        attempt += 1;
        retry = window.setTimeout(connect, delay);
      };
    };
    load();
    connect();
    const poll = window.setInterval(load, 4000);
    return () => {
      stop = true;
      window.clearInterval(poll);
      if (retry) window.clearTimeout(retry);
      socket?.close();
    };
  }, []);

  useEffect(() => {
    const seconds = data?.rotationSeconds || 8;
    const timer = window.setInterval(() => setSlide((value) => value + 1), seconds * 1000);
    return () => window.clearInterval(timer);
  }, [data?.rotationSeconds]);

  if (!data) {
    return <main className="tv-root grid min-h-screen place-items-center bg-[#0c0a09] text-amber-50">Hrvatko Jukebox</main>;
  }
  const playback = tick ?? data.playback;
  const duration = playback?.durationMs || 0;
  const position = playback?.positionMs ?? 0;
  const ratio = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  const track = data.nowPlaying?.track;
  const cards: TvCard[] = [
    ...(data.show.sponsors
      ? data.sponsors.map((item) => ({ key: `s${item.id}`, title: item.name, image: item.image, price: '' }))
      : []),
    ...(data.show.products
      ? data.highlights.map((item) => ({
          key: `p${item.id}`,
          title: item.name.hr || item.name.en || Object.values(item.name)[0] || '',
          image: item.image,
          price: formatMoney(item.effectiveMinor, data.currency),
        }))
      : []),
  ];
  const card = cards.length ? cards[slide % cards.length] : null;
  const header = data.partyName || data.venueName;

  return (
    <main className="tv-root grid min-h-screen grid-cols-1 bg-[#0c0a09] text-amber-50 lg:grid-cols-[1.45fr_0.9fr]">
      <section className="flex flex-col justify-between gap-6 p-[4vh]">
        <div className="flex items-center gap-4">
          {data.logoUrl ? <img alt="" src={absoluteUrl(data.logoUrl)} className="h-16 w-16 rounded-2xl object-cover" /> : null}
          <p className="text-[clamp(1.4rem,2.4vw,2.6rem)] tracking-[0.28em] text-amber-200/80 uppercase">{header}</p>
        </div>
        {data.show.nowPlaying ? (
          <div className="tv-rise flex items-end gap-[3vw]">
            <Cover
              hash={track?.artHash}
              title={track?.title}
              artist={track?.artist}
              className="h-[34vh] w-[34vh] shrink-0 rounded-[2rem] text-6xl shadow-2xl shadow-black/50"
            />
            <div className="min-w-0 flex-1 pb-2">
              <p className="truncate text-[clamp(3rem,6vw,6.5rem)] leading-[0.95] font-semibold">{track?.title || '—'}</p>
              <p className="mt-3 truncate text-[clamp(1.4rem,2.6vw,2.8rem)] text-amber-100/70">{track?.artist || data.venueName}</p>
              <div className="mt-8">
                <div className="h-2 overflow-hidden rounded-full bg-stone-800">
                  <div className="tv-progress h-full rounded-full bg-amber-400" style={{ width: `${ratio}%` }} />
                </div>
                <p className="mt-2 flex justify-between text-[clamp(1rem,1.4vw,1.4rem)] text-amber-100/60 tabular-nums">
                  <span>{clock(position)}</span>
                  <span>{duration ? clock(duration) : ''}</span>
                </p>
              </div>
            </div>
          </div>
        ) : null}
        {card ? (
          <aside key={card.key} className="tv-rise flex items-center gap-6 rounded-3xl bg-stone-900/90 p-5">
            {card.image ? (
              <img alt="" src={absoluteUrl(card.image)} className="h-28 w-44 rounded-2xl object-cover" />
            ) : (
              <Cover hash={null} title={card.title} className="h-28 w-44 rounded-2xl text-3xl" />
            )}
            <div className="min-w-0">
              <p className="truncate text-[clamp(1.8rem,3.4vw,3.4rem)] font-semibold">{card.title}</p>
              {card.price ? <p className="text-[clamp(1.4rem,2.4vw,2.4rem)] text-amber-200">{card.price}</p> : null}
            </div>
          </aside>
        ) : null}
      </section>
      <section className="flex flex-col justify-between border-t border-amber-200/10 bg-black/20 p-[4vh] lg:border-t-0 lg:border-l">
        {data.show.queue ? (
          <div>
            <h2 className="mb-4 text-[clamp(1.1rem,1.6vw,1.6rem)] tracking-[0.22em] text-amber-300/80 uppercase">{t('jukebox.upNext')}</h2>
            <ol className="flex flex-col gap-3">
              {data.queue.slice(0, 8).map((item, index) => (
                <li key={item.id} className="flex items-center gap-4">
                  <Cover
                    hash={item.track?.artHash}
                    title={item.track?.title}
                    artist={item.track?.artist}
                    className="h-14 w-14 shrink-0 rounded-xl text-sm"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[clamp(1.2rem,2vw,2rem)]">
                      <span className="mr-3 text-amber-300">{index + 1}</span>
                      {item.track?.title}
                    </p>
                    <p className="truncate text-[clamp(0.9rem,1.3vw,1.3rem)] text-amber-100/55">
                      {item.addedBy?.nickname || data.venueName}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <div />
        )}
        {data.show.qr ? (
          <div className="mt-8 flex items-center gap-6">
            <div className="w-[24vh] shrink-0 rounded-3xl bg-white p-3 shadow-xl" dangerouslySetInnerHTML={{ __html: data.qrSvg }} />
            <p className="min-w-0 text-[clamp(1.4rem,2.2vw,2.4rem)] leading-tight font-medium break-all">{data.joinUrl}</p>
          </div>
        ) : null}
      </section>
    </main>
  );
}

function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatMoney(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}
