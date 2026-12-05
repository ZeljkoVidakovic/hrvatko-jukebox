import { useJukebox } from '../state/store';

export function NowPlaying() {
  const playback = useJukebox((state) => state.playback);
  const now = useJukebox((state) => state.nowPlaying);
  const items = useJukebox((state) => state.items);
  const pause = useJukebox((state) => state.pause);
  const resume = useJukebox((state) => state.resume);
  const next = useJukebox((state) => state.next);
  const volume = useJukebox((state) => state.volume);
  const isAdmin = useJukebox((state) => state.isAdmin);
  const track = now?.track;
  const duration = playback?.durationMs || track?.durationMs || 0;
  const position = playback?.positionMs ?? 0;
  const ratio = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;

  return (
    <section className="sticky bottom-0 mt-6 rounded-2xl border border-amber-200/20 bg-stone-950/95 p-4 backdrop-blur">
      <div className="flex items-center gap-3">
        {track?.artHash ? (
          <img alt="" src={`/api/art/${track.artHash}`} className="h-14 w-14 rounded-lg object-cover" />
        ) : (
          <div className="h-14 w-14 rounded-lg bg-amber-950" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-medium">{track?.title || 'Nothing playing'}</p>
          <p className="truncate text-sm text-amber-100/70">{track?.artist || 'Add a song from the library'}</p>
        </div>
        {isAdmin ? (
          <>
            <button
              type="button"
              className="rounded-full bg-amber-500 px-4 py-2 font-medium text-stone-950"
              onClick={() => void (playback?.state === 'playing' ? pause() : resume())}
            >
              {playback?.state === 'playing' ? 'Pause' : 'Play'}
            </button>
            <button type="button" className="rounded-full bg-stone-800 px-4 py-2" onClick={() => void next()}>
              Next
            </button>
          </>
        ) : null}
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-stone-800">
        <div className="h-full bg-amber-400" style={{ width: `${ratio}%` }} />
      </div>
      {isAdmin ? (
        <label className="mt-3 flex items-center gap-3 text-sm text-amber-100/70">
          Volume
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
              <span className="text-amber-200/50"> · {item.addedBy.nickname || 'Guest'}</span>
            </span>
          </li>
        ))}
        {items.length === 0 ? <li className="text-amber-200/50">Queue is empty</li> : null}
      </ol>
    </section>
  );
}
