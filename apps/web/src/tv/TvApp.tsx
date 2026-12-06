import { useEffect, useState } from 'react';
import { absoluteUrl } from '../api';

interface TvPayload {
  venueName: string;
  partyName: string;
  currency: string;
  accentColor: string;
  joinUrl: string;
  qrSvg: string;
  nowPlaying: { track?: { title?: string; artist?: string; artHash?: string | null } } | null;
  playback: { positionMs: number; durationMs: number | null; state: string } | null;
  queue: { id: number; track?: { title?: string; artist?: string }; addedBy?: { nickname?: string | null } }[];
  sponsors: { id: number; name: string; image: string | null }[];
  highlights: { id: number; name: Record<string, string>; effectiveMinor: number; currency?: string }[];
  rotationSeconds: number;
  show: { nowPlaying: boolean; queue: boolean; qr: boolean; sponsors: boolean; products: boolean };
}

export function TvApp() {
  const [data, setData] = useState<TvPayload | null>(null);
  const [slide, setSlide] = useState(0);
  const [tick, setTick] = useState<TvPayload['playback']>(null);

  useEffect(() => {
    let stop = false;
    const load = () => {
      void fetch('/api/tv')
        .then((res) => res.json())
        .then((body: TvPayload) => {
          if (!stop) setData(body);
        })
        .catch(() => undefined);
    };
    load();
    const poll = window.setInterval(load, 4000);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${proto}://${location.host}/ws`);
    socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', role: 'tv' }));
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { type?: string; positionMs?: number; durationMs?: number | null; state?: string };
      if (message.type === 'playback.tick') {
        setTick({
          positionMs: message.positionMs ?? 0,
          durationMs: message.durationMs ?? null,
          state: message.state ?? 'playing',
        });
      }
      if (message.type === 'queue.updated' || message.type === 'state.snapshot') load();
    };
    return () => {
      stop = true;
      window.clearInterval(poll);
      socket.close();
    };
  }, []);

  useEffect(() => {
    const seconds = data?.rotationSeconds || 8;
    const timer = window.setInterval(() => setSlide((value) => value + 1), seconds * 1000);
    return () => window.clearInterval(timer);
  }, [data?.rotationSeconds]);

  if (!data) {
    return <main className="tv-root grid min-h-screen place-items-center bg-stone-950 text-amber-50">Hrvatko Jukebox</main>;
  }
  const playback = tick ?? data.playback;
  const duration = playback?.durationMs || 0;
  const ratio = duration > 0 ? Math.min(100, ((playback?.positionMs ?? 0) / duration) * 100) : 0;
  const cards = [
    ...(data.show.sponsors ? data.sponsors.map((item) => ({ key: `s${item.id}`, title: item.name, image: item.image, price: '' })) : []),
    ...(data.show.products
      ? data.highlights.map((item) => ({
          key: `p${item.id}`,
          title: item.name.hr || item.name.en || Object.values(item.name)[0] || '',
          image: null as string | null,
          price: formatMoney(item.effectiveMinor, data.currency),
        }))
      : []),
  ];
  const card = cards.length ? cards[slide % cards.length] : null;
  const art = data.nowPlaying?.track?.artHash ? absoluteUrl(`/api/art/${data.nowPlaying.track.artHash}`) : '';

  return (
    <main className="tv-root grid min-h-screen grid-cols-1 bg-stone-950 text-amber-50 lg:grid-cols-[1.4fr_1fr]" style={{ ['--tv-accent' as string]: data.accentColor }}>
      <section className="flex flex-col justify-between gap-8 p-[4vh]">
        <p className="text-[clamp(1.5rem,3vw,3rem)] tracking-[0.2em] uppercase text-amber-200/80">{data.partyName || data.venueName}</p>
        {data.show.nowPlaying ? (
          <div className="flex items-end gap-[3vw]">
            {art ? <img alt="" src={art} className="h-[28vh] w-[28vh] rounded-3xl object-cover" /> : <div className="h-[28vh] w-[28vh] rounded-3xl bg-amber-950" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[clamp(3rem,6vw,7rem)] leading-none font-semibold">{data.nowPlaying?.track?.title || '—'}</p>
              <p className="mt-4 truncate text-[clamp(1.5rem,3vw,3rem)] text-amber-100/70">{data.nowPlaying?.track?.artist || data.venueName}</p>
              <div className="mt-8 h-3 overflow-hidden rounded-full bg-stone-800" aria-hidden="true">
                <div className="h-full bg-amber-400" style={{ width: `${ratio}%` }} />
              </div>
            </div>
          </div>
        ) : null}
        {card ? (
          <aside className="flex items-center gap-6 rounded-3xl bg-stone-900/80 p-6">
            {card.image ? <img alt="" src={absoluteUrl(card.image)} className="h-28 w-48 rounded-2xl object-cover" /> : null}
            <div>
              <p className="text-[clamp(2rem,4vw,4rem)] font-semibold">{card.title}</p>
              {card.price ? <p className="text-[clamp(1.5rem,3vw,3rem)] text-amber-200">{card.price}</p> : null}
            </div>
          </aside>
        ) : null}
      </section>
      <section className="flex flex-col justify-between border-t border-amber-200/10 p-[4vh] lg:border-t-0 lg:border-l">
        {data.show.queue ? (
          <ol className="flex flex-col gap-4">
            {data.queue.map((item, index) => (
              <li key={item.id} className="truncate text-[clamp(1.4rem,2.4vw,2.6rem)]">
                <span className="mr-4 text-amber-300">{index + 1}</span>
                {item.track?.title}
                <span className="text-amber-100/50"> · {item.addedBy?.nickname || ''}</span>
              </li>
            ))}
          </ol>
        ) : <div />}
        {data.show.qr ? (
          <div className="mt-8 flex items-end gap-6">
            <div className="w-[22vh] rounded-2xl bg-white p-3" dangerouslySetInnerHTML={{ __html: data.qrSvg }} />
            <p className="min-w-0 text-[clamp(1rem,1.6vw,1.8rem)] break-all text-amber-100/80">{data.joinUrl}</p>
          </div>
        ) : null}
      </section>
    </main>
  );
}

function formatMoney(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}
