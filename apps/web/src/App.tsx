import type { HelloResponse, PartyMode } from '@hrvatko-jukebox/shared';
import { parseJoinUrl } from '@hrvatko-jukebox/shared';
import { FolderPicker } from './components/FolderPicker';
import { ModeSwitch } from './components/ModeSwitch';
import { AdminShell } from './staff/AdminShell';
import { useEffect, useState } from 'react';
import { absoluteUrl, adminToken, api, apiBase, userToken, type LibraryRoot, type Track } from './api';
import { BrowserBridge } from './bridge/client';
import { forgetHost, isNativeApp, rememberHost, savedHosts } from './native';
import { Toaster } from 'sonner';
import { Cover } from './components/Cover';
import { NowPlaying } from './components/NowPlaying';
import { Announcements, HelpPanel, MenuOrder, SponsorBar, TablePanel, TokenShop } from './guest/GuestPanels';
import { RadioPanel } from './radio/RadioPanel';
import { VirtualList } from './components/VirtualList';
import { applyTheme } from './brand';
import { LanguageToggle, useI18n } from './i18n';
import { useJukebox } from './state/store';
import { BrandHeader, GuestAuth, storeAdminSession, WelcomeGate } from './welcome';

type Tab = 'library' | 'folders' | 'upload' | 'menu' | 'table' | 'tokens' | 'help' | 'radio' | 'admin';

export function App() {
  const [tab, setTab] = useState<Tab>('library');
  const [hello, setHello] = useState<HelloResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(() => Boolean(userToken()));
  const connect = useJukebox((state) => state.connect);
  const isAdmin = useJukebox((state) => state.isAdmin);
  const partyMode = useJukebox((state) => state.partyMode);
  const tokensEnabled = useJukebox((state) => state.tokensEnabled);
  const guestsCanQueue = useJukebox((state) => state.guestsCanQueue);
  const radioMode = useJukebox((state) => state.radioMode);
  const radioName = useJukebox((state) => state.radioName);
  const radioIcy = useJukebox((state) => state.radioIcy);
  const { t } = useI18n();

  useEffect(() => {
    api<HelloResponse>('/api/hello')
      .then((data) => {
        setHello(data);
        applyTheme(data.theme);
        useJukebox.setState({
          partyMode: data.partyMode,
          guestsCanQueue: data.guestsCanQueue ?? true,
          tokensEnabled: data.tokensEnabled ?? false,
        });
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : t('hostUnreachable')));
  }, []);

  useEffect(() => {
    if (joined && !hello?.setupRequired) connect();
  }, [connect, joined, hello]);

  useEffect(() => {
    const allowed: Tab[] = ['library', 'folders', 'upload', 'help'];
    if (partyMode === 'bar') allowed.push('menu', 'table');
    if (partyMode === 'bar' || tokensEnabled) allowed.push('tokens');
    if (isAdmin || adminToken()) allowed.push('radio', 'admin');
    if (!allowed.includes(tab)) setTab('library');
  }, [tab, partyMode, tokensEnabled, isAdmin]);

  if (isNativeApp() && !apiBase()) {
    return <Welcome onReady={() => window.location.reload()} />;
  }
  if (!hello) {
    return <p className="p-6 text-amber-100">{error ?? t('connecting')}</p>;
  }
  if (hello.setupRequired) {
    return <Setup hello={hello} />;
  }
  if (!joined) {
    const params = new URLSearchParams(location.search);
    if (params.has('t') || params.get('as') === 'guest') {
      return <GuestAuth hello={hello} onDone={() => setJoined(true)} />;
    }
    return (
      <WelcomeGate
        hello={hello}
        onGuest={() => {
          sessionStorage.setItem('hj.guestChosen', '1');
          setJoined(false);
          const url = new URL(location.href);
          url.searchParams.set('as', 'guest');
          history.replaceState(null, '', url);
          setHello({ ...hello });
        }}
      />
    );
  }

  const tabs: Tab[] = ['library'];
  if (partyMode === 'bar') tabs.push('menu', 'table');
  if (partyMode === 'bar' || tokensEnabled) tabs.push('tokens');
  tabs.push('folders', 'upload', 'help');

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col overflow-x-hidden px-4 py-6 pb-28">
      <Toaster />
      <header className="mb-5 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs tracking-[0.28em] text-amber-200/70 uppercase">{t('lanJukebox')}</p>
          <h1 className="text-3xl font-semibold text-amber-100">Hrvatko Jukebox</h1>
        </div>
        <div className="flex flex-col items-end gap-2">
          <LanguageToggle />
          <button
            type="button"
            className="min-h-12 rounded-full px-4 text-sm text-amber-100 underline"
            onClick={() => {
              void api('/api/account/logout', { method: 'POST' }).finally(() => {
                localStorage.removeItem('hj.userToken');
                localStorage.removeItem('hj.nickname');
                setJoined(false);
              });
            }}
          >
            {t('jukebox.logOut')}
          </button>
          <p className="text-right text-xs text-amber-50/70">
            {error ? error : hello ? `${hello.name} · ${hello.version}` : t('connecting')}
            {isNativeApp() ? (
              <>
                <br />
                <button type="button" className="underline" onClick={() => { forgetHost(); window.location.reload(); }}>
                  {t('forgetHost')}
                </button>
              </>
            ) : null}
          </p>
        </div>
      </header>
      <nav className="mb-4 flex gap-2 overflow-x-auto overscroll-x-contain pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((item) => (
          <button
            key={item}
            type="button"
            className={`min-h-12 shrink-0 rounded-full px-4 text-sm ${tab === item ? 'bg-amber-500 text-stone-950' : 'bg-amber-950/50 text-amber-100'}`}
            onClick={() => setTab(item)}
          >
            {t(item)}
          </button>
        ))}
      </nav>
      {!guestsCanQueue && !isAdmin ? (
        <p className="mb-4 rounded-xl bg-amber-950/60 px-3 py-2 text-sm text-amber-100">{t('guestsLocked')}</p>
      ) : null}
      <Announcements />
      {tab === 'library' ? <LibrarySearch /> : null}
      {tab === 'folders' ? <Folders /> : null}
      {tab === 'upload' ? <Uploads /> : null}
      {tab === 'menu' ? <MenuOrder /> : null}
      {tab === 'table' ? <TablePanel /> : null}
      {tab === 'tokens' ? <TokenShop /> : null}
      {tab === 'help' ? <HelpPanel /> : null}
      {radioMode === 'radio' ? (
        <p className="mb-4 rounded-xl bg-amber-950/60 px-3 py-2 text-sm text-amber-100">
          {t('radioLine', { name: radioName || t('radio'), title: radioIcy || t('radioWaiting') })}
          <span className="mt-1 block text-amber-100/70">{t('radioHold')}</span>
        </p>
      ) : null}
      {tab === 'radio' ? <RadioPanel /> : null}
      {tab === 'admin' ? (
        <AdminShell
          music={
            <>
              <PartySettings />
              <OutputPanel />
              <AdminLibrary />
            </>
          }
        />
      ) : null}
      <SponsorBar />
      <NowPlaying />
    </div>
  );
}

export function LibrarySearch() {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [note, setNote] = useState('');

  async function search(next = q) {
    const data = await api<{ tracks: Track[]; total: number }>(
      `/api/library/search?q=${encodeURIComponent(next)}&limit=100`,
    );
    setTracks(data.tracks);
    if (data.total === 0) setNote(next.trim() ? t('emptySearch') : t('emptyLibrary'));
    else setNote(t('tracks', { n: data.total }));
  }

  useEffect(() => {
    void search('').catch((err: unknown) => setNote(err instanceof Error ? err.message : t('searchFailed')));
  }, []);

  return (
    <section className="flex flex-col gap-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void search().catch((err: unknown) => setNote(err instanceof Error ? err.message : t('searchFailed')));
        }}
      >
        <input
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder={t('searchPlaceholder')}
          className="min-h-12 flex-1 rounded-xl border border-amber-200/20 bg-stone-950 px-3 text-amber-50 outline-none"
        />
        <button type="submit" className="min-h-12 rounded-xl bg-amber-500 px-4 font-medium text-stone-950">
          {t('search')}
        </button>
      </form>
      <QuotaLine />
      <p className="text-xs text-amber-200/70">{note}</p>
      <VirtualList
        items={tracks}
        rowHeight={64}
        height={480}
        keyOf={(track) => track.id}
        render={(track) => (
          <div className="flex h-full items-center gap-3">
            <Cover hash={track.artHash} title={track.title} artist={track.artist} className="h-10 w-10 shrink-0 rounded text-xs" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{track.title}</p>
              <p className="truncate text-sm text-amber-100/70">
                {track.artist || t('unknownArtist')}
                {track.album ? ` · ${track.album}` : ''}
              </p>
            </div>
            <AddButton trackId={track.id} />
          </div>
        )}
      />
    </section>
  );
}

function Uploads() {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [artist, setArtist] = useState('');
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg">{t('upload')}</h2>
      <p className="text-sm text-amber-100/70">{t('uploadHint')}</p>
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const params = new URLSearchParams();
          if (query) params.set('title', query);
          if (artist) params.set('artist', artist);
          void api<{ likely: boolean; matches: { title: string; artist: string }[] }>(`/api/library/duplicates?${params.toString()}`).then((found) => {
            if (found.likely) setNote(t('jukebox.duplicateBody'));
            else setNote(found.matches.length ? t('jukebox.duplicateTitle') : t('jukebox.checkDuplicates'));
          });
        }}
      >
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('searchPlaceholder')} value={query} onChange={(event) => setQuery(event.target.value)} />
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('unknownArtist')} value={artist} onChange={(event) => setArtist(event.target.value)} />
        <button type="submit" className="min-h-12 rounded-xl bg-stone-800">{t('jukebox.checkDuplicates')}</button>
      </form>
      <input
        type="file"
        accept="audio/*"
        multiple
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          void (async () => {
            for (const file of files) {
              const body = new FormData();
              body.append('file', file);
              const headers = new Headers();
              const token = localStorage.getItem('hj.userToken');
              if (token) headers.set('authorization', `Bearer ${token}`);
              const res = await fetch(absoluteUrl('/api/uploads'), { method: 'POST', body, headers });
              if (!res.ok) {
                setNote(t('notAccepted', { name: file.name }));
                return;
              }
              const saved = (await res.json()) as { trackId: number };
              await api('/api/queue', { method: 'POST', body: JSON.stringify({ trackId: saved.trackId }) }).catch(() => {
                setNote(t('queueLater', { name: file.name }));
              });
            }
            setNote(files.length ? t('uploaded') : '');
          })();
        }}
      />
      <p className="text-sm text-amber-100/70">{note}</p>
    </section>
  );
}

function QuotaLine() {
  const { t } = useI18n();
  const quota = useJukebox((state) => state.quota);
  if (!quota || quota.limit == null) return null;
  return (
    <p className="text-sm text-amber-100">
      {t('yourSongs', { used: quota.used, limit: quota.limit })}
      {quota.remaining === 0 ? t('waitingSlot') : ''}
    </p>
  );
}

function AddButton({ trackId }: { trackId: number }) {
  const { t } = useI18n();
  const add = useJukebox((state) => state.add);
  const remaining = useJukebox((state) => state.quota?.remaining);
  const guestsCanQueue = useJukebox((state) => state.guestsCanQueue);
  const isAdmin = useJukebox((state) => state.isAdmin);
  const [note, setNote] = useState('');
  const blocked = remaining === 0 || (!guestsCanQueue && !isAdmin);
  return (
    <button
      type="button"
      disabled={blocked}
      className="min-h-12 shrink-0 rounded-full bg-amber-500/90 px-4 text-sm font-medium text-stone-950 disabled:opacity-40"
      onClick={() =>
        void add(trackId)
          .then(() => setNote(t('added')))
          .catch((err: unknown) => setNote(err instanceof Error ? err.message : t('couldNotAdd')))
      }
    >
      {note || t('add')}
    </button>
  );
}

function Folders() {
  const { t } = useI18n();
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [rootId, setRootId] = useState<number | null>(null);
  const [dir, setDir] = useState('');
  const [subfolders, setSubfolders] = useState<{ name: string; trackCount: number }[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ roots: LibraryRoot[] }>('/api/library/roots')
      .then((data) => {
        setRoots(data.roots);
        if (data.roots[0]) setRootId(data.roots[0].id);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed'));
  }, []);

  useEffect(() => {
    if (rootId == null) return;
    api<{ subfolders: { name: string; trackCount: number }[]; tracks: Track[] }>(
      `/api/library/folders?rootId=${rootId}&dir=${encodeURIComponent(dir)}`,
    )
      .then((data) => {
        setSubfolders(data.subfolders);
        setTracks(data.tracks);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed'));
  }, [rootId, dir]);

  const crumbs = dir ? dir.split('/') : [];

  return (
    <section className="flex flex-col gap-3">
      {error ? <p className="text-red-200">{error}</p> : null}
      <div className="flex flex-wrap gap-2 text-sm">
        {roots.map((root) => (
          <button
            key={root.id}
            type="button"
            className={`rounded-full px-3 py-1 ${rootId === root.id ? 'bg-amber-500 text-stone-950' : 'bg-stone-900'}`}
            onClick={() => {
              setRootId(root.id);
              setDir('');
            }}
          >
            {root.label || root.path}
          </button>
        ))}
      </div>
      <p className="text-sm text-amber-100/80">
        <button type="button" className="underline" onClick={() => setDir('')}>
          {t('root')}
        </button>
        {crumbs.map((crumb, index) => {
          const next = crumbs.slice(0, index + 1).join('/');
          return (
            <span key={next}>
              {' / '}
              <button type="button" className="underline" onClick={() => setDir(next)}>
                {crumb}
              </button>
            </span>
          );
        })}
      </p>
      <ul className="flex flex-col gap-2">
        {subfolders.map((folder) => (
          <li key={folder.name}>
            <button
              type="button"
              className="w-full rounded-xl bg-stone-900 px-3 py-3 text-left"
              onClick={() => setDir(dir ? `${dir}/${folder.name}` : folder.name)}
            >
              {folder.name}{' '}
              <span className="text-amber-200/60">
                {t('tracks', { n: folder.trackCount })}
              </span>
            </button>
          </li>
        ))}
        {tracks.map((track) => (
          <li key={track.id} className="rounded-xl border border-amber-200/10 px-3 py-2">
            <p>{track.title}</p>
            <p className="text-sm text-amber-100/60">{track.artist}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PartySettings() {
  const { t } = useI18n();
  const [limit, setLimit] = useState('1');
  const [mode, setMode] = useState<PartyMode>('party');
  const [uploads, setUploads] = useState(true);
  const [https, setHttps] = useState(false);
  const [autoplay, setAutoplay] = useState<'off' | 'shuffle_library' | 'radio'>('off');
  const [guestsCanAdd, setGuestsCanAdd] = useState(true);
  const [trustPc, setTrustPc] = useState(true);
  const [needQr, setNeedQr] = useState(false);
  const [theme, setTheme] = useState('amber');
  const [limitLocked, setLimitLocked] = useState(false);
  const [applyNow, setApplyNow] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    void api<{
      partyMode: PartyMode;
      perUserLimit: number | null;
      allowGuestUploads: boolean;
      httpsEnabled: boolean;
      autoplayWhenEmpty: string;
      guestsCanQueue: boolean;
      trustThisPc?: boolean;
      requireQrToJoin?: boolean;
      theme?: string;
      limitLockedByEvent: boolean;
    }>('/api/admin/settings').then((settings) => {
      setMode(settings.partyMode);
      setLimit(settings.perUserLimit == null ? '' : String(settings.perUserLimit));
      setUploads(settings.allowGuestUploads);
      setHttps(settings.httpsEnabled);
      setAutoplay(
        settings.autoplayWhenEmpty === 'radio' || settings.autoplayWhenEmpty === 'shuffle_library'
          ? settings.autoplayWhenEmpty
          : 'off',
      );
      setGuestsCanAdd(settings.guestsCanQueue);
      setTrustPc(settings.trustThisPc !== false);
      setNeedQr(Boolean(settings.requireQrToJoin));
      setTheme(settings.theme || 'amber');
      setLimitLocked(settings.limitLockedByEvent);
    }).catch(() => undefined);
  }, []);
  function saveMode(next: PartyMode) {
    setMode(next);
    void api('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ partyMode: next }),
    })
      .then(() => setNote(t('saved')))
      .catch((err: unknown) => setNote(err instanceof Error ? err.message : t('couldNotSave')));
  }
  return (
    <section className="mb-6 flex flex-col gap-2 rounded-2xl border border-amber-200/15 p-3">
      <h2 className="text-lg">{t('party')}</h2>
      <ModeSwitch value={mode} onChange={saveMode} />
      <label className="flex min-h-12 items-center gap-2 text-sm">
        <input type="checkbox" checked={guestsCanAdd} onChange={(event) => {
          setGuestsCanAdd(event.target.checked);
          void api('/api/admin/settings', {
            method: 'PATCH',
            body: JSON.stringify({ guestsCanQueue: event.target.checked }),
          });
        }} />
        {t('guestsCanAdd')}
      </label>
      <label className="flex min-h-12 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={trustPc}
          onChange={(event) => {
            setTrustPc(event.target.checked);
            void api('/api/admin/settings', {
              method: 'PATCH',
              body: JSON.stringify({ trustThisPc: event.target.checked }),
            });
          }}
        />
        {t('trustThisPc')}
      </label>
      <label className="flex min-h-12 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={needQr}
          onChange={(event) => {
            setNeedQr(event.target.checked);
            void api('/api/admin/settings', {
              method: 'PATCH',
              body: JSON.stringify({ requireQrToJoin: event.target.checked }),
            });
          }}
        />
        {t('requireQr')}
      </label>
      <label className="flex min-h-12 items-center gap-2 text-sm">
        {t('themeLabel')}
        <select
          className="min-h-12 flex-1 rounded-xl bg-stone-900 px-2"
          value={theme}
          onChange={(event) => {
            const next = event.target.value;
            setTheme(next);
            applyTheme(next);
            void api('/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ theme: next }) });
          }}
        >
          <option value="amber">{t('themeAmber')}</option>
          <option value="ocean">{t('themeOcean')}</option>
          <option value="forest">{t('themeForest')}</option>
          <option value="light">{t('themeLight')}</option>
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <input className="w-24 rounded-lg bg-stone-900 px-2 py-2" value={limit} onChange={(event) => setLimit(event.target.value)} />
        <label className="flex min-h-12 items-center gap-2 text-sm">
          <input type="checkbox" checked={uploads} onChange={(event) => setUploads(event.target.checked)} /> {t('jukebox.uploads')}
        </label>
        <label className="flex min-h-12 items-center gap-2 text-sm">
          <input type="checkbox" checked={https} onChange={(event) => setHttps(event.target.checked)} /> {t('jukebox.https')}
        </label>
        <label className="flex min-h-12 min-w-0 flex-1 flex-col gap-1 text-sm">
          {t('jukebox.autoplay')}
          <select
            className="min-h-12 rounded-lg bg-stone-900 px-2"
            value={autoplay}
            onChange={(event) => setAutoplay(event.target.value as 'off' | 'shuffle_library' | 'radio')}
          >
            <option value="off">{t('autoplaySilence')}</option>
            <option value="radio">{t('autoplayRadio')}</option>
            <option value="shuffle_library">{t('autoplayShuffle')}</option>
          </select>
        </label>
        <button
          type="button"
          className="rounded-lg bg-amber-500 px-3 py-2 text-stone-950"
          onClick={() =>
            void api('/api/admin/settings', {
              method: 'PATCH',
              body: JSON.stringify({
                partyMode: mode,
                perUserLimit: limit.trim() === '' ? null : Number(limit),
                queueMode: 'fair',
                allowGuestUploads: uploads,
                httpsEnabled: https,
                autoplayWhenEmpty: autoplay,
                guestsCanQueue: guestsCanAdd,
                applyLimitToEvent: applyNow,
              }),
            })
              .then(() => setNote(t('saved')))
              .catch((err: unknown) => setNote(err instanceof Error ? err.message : t('couldNotSave')))
          }
        >
          {t('save')}
        </button>
      </div>
      {limitLocked ? (
        <label className="flex min-h-12 items-center gap-2 text-sm">
          <input type="checkbox" checked={applyNow} onChange={(event) => setApplyNow(event.target.checked)} />
          {t('applyLimitNow')}
        </label>
      ) : null}
      <p className="text-sm text-amber-100/70">{note || (limitLocked ? t('limitLocked') : t('partyHint'))}</p>
    </section>
  );
}

async function speakHere(setNote: (note: string) => void): Promise<void> {
  const bridge = new BrowserBridge();
  try {
    await bridge.start('This browser');
    setNote('This browser is the speaker. Keep the screen on.');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not claim the speaker';
    if (message.startsWith('Move output') && window.confirm(`${message} Move it to this browser?`)) {
      await bridge.start('This browser', true);
      setNote('This browser is the speaker. Keep the screen on.');
      return;
    }
    setNote(message);
  }
}

export function OutputPanel() {
  const [devices, setDevices] = useState<{ name: string; description: string; handsFree: boolean }[]>([]);
  const [current, setCurrent] = useState('');
  const [note, setNote] = useState('');

  async function load() {
    const data = await api<{ current: { name: string } | null; devices: { name: string; description: string; handsFree: boolean }[] }>(
      '/api/outputs',
    );
    setDevices(data.devices);
    setCurrent(data.current?.name ?? '');
  }

  useEffect(() => {
    void load().catch((err: unknown) => setNote(err instanceof Error ? err.message : 'No outputs'));
  }, []);

  return (
    <section className="mb-6 flex flex-col gap-2 rounded-2xl border border-amber-200/15 p-3">
      <h2 className="text-lg">Output</h2>
      <p className="text-sm text-amber-100/70">
        JBL 720 on a cable: pick the Realtek speakers or headphones jack. Over Bluetooth: pair it in Windows Settings, then pick the Stereo entry. Hands-Free is phone quality.
      </p>
      {devices.map((device) => (
        <button
          key={device.name}
          type="button"
          className={`rounded-lg px-3 py-2 text-left text-sm ${current === device.name ? 'bg-amber-500 text-stone-950' : 'bg-stone-900'}`}
          onClick={() =>
            void api('/api/admin/outputs', { method: 'PUT', body: JSON.stringify({ name: device.name }) })
              .then(() => load())
              .catch((err: unknown) => setNote(err instanceof Error ? err.message : 'Could not switch'))
          }
        >
          {device.description}
          {device.handsFree ? ' · hands-free' : ''}
        </button>
      ))}
      <button
        type="button"
        className="self-start rounded-lg bg-stone-800 px-3 py-2 text-sm"
        onClick={() => void api('/api/admin/outputs/test', { method: 'POST', body: '{}' }).then(() => setNote('Test tone sent'))}
      >
        Play test sound
      </button>
      <button
        type="button"
        className="self-start rounded-lg bg-stone-800 px-3 py-2 text-sm"
        onClick={() => void speakHere(setNote)}
      >
        Use this device as speaker
      </button>
      <button
        type="button"
        className="self-start rounded-lg bg-stone-800 px-3 py-2 text-sm"
        onClick={() =>
          void api('/api/admin/bridge/release', { method: 'POST', body: '{}' }).then(() =>
            setNote('This device stopped being the speaker'),
          )
        }
      >
        Stop being speaker
      </button>
      <p className="text-sm text-amber-100/70">
        A browser tab is best effort. Keep this screen on. The Android app keeps playing with the screen off.
      </p>
      <p className="text-sm text-amber-100/70">{note}</p>
    </section>
  );
}

export function AdminLibrary() {
  const { t } = useI18n();
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [folder, setFolder] = useState('');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [importUrl, setImportUrl] = useState('');
  const [importFolder, setImportFolder] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [destDir, setDestDir] = useState('');
  const [fromDir, setFromDir] = useState('');
  const [toDir, setToDir] = useState('');

  async function refresh() {
    const data = await api<{ roots: LibraryRoot[] }>('/api/admin/library/roots');
    setRoots(data.roots);
    const listed = await api<{ tracks: Track[] }>('/api/library/tracks?limit=200');
    setTracks(listed.tracks);
  }

  useEffect(() => {
    void refresh().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed'));
  }, []);

  async function addFolder(path: string) {
    if (!path) return;
    await api('/api/admin/library/roots', {
      method: 'POST',
      body: JSON.stringify({ path }),
    });
    setFolder(path);
    await refresh();
    setProgress('Folder added. Scanning…');
    await poll();
  }

  async function rescan() {
    await api('/api/admin/library/rescan', { method: 'POST', body: '{}' });
    setProgress('Scanning…');
    await poll();
  }

  async function poll() {
    for (let i = 0; i < 60; i += 1) {
      const scan = await api<{ running: boolean; scanned: number; added: number; error: string | null }>(
        '/api/admin/library/scan',
      );
      setProgress(
        scan.error
          ? scan.error
          : scan.running
            ? `Scanning… ${scan.scanned} files`
            : `Scan finished. ${scan.added} new, ${scan.scanned} seen.`,
      );
      if (!scan.running) return;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  return (
    <section className="flex flex-col gap-4">
      {error ? <p className="text-red-200">{error}</p> : null}
      <p className="text-sm text-amber-100/80">{t('musicFolder')}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input className="min-h-12 min-w-0 flex-1 rounded-xl bg-stone-900 px-3" value={folder} onChange={(event) => setFolder(event.target.value)} />
        <FolderPicker value={folder} onSelect={(path) => void addFolder(path)} />
        <button type="button" className="min-h-12 rounded-xl bg-amber-500 px-3 text-stone-950" onClick={() => void addFolder(folder)}>
          {t('useFolder')}
        </button>
      </div>
      <button type="button" className="self-start rounded-xl bg-stone-800 px-4 py-2" onClick={() => void rescan()}>
        {t('staff.rescan')}
      </button>
      <form
        className="flex min-w-0 flex-col gap-2 rounded-2xl border border-amber-200/15 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          void api<{ id: string; folder: string; status: string }>(
            '/api/admin/library/import',
            { method: 'POST', body: JSON.stringify({ url: importUrl, folderName: importFolder || undefined }) },
          )
            .then(async (job) => {
              setProgress(t('importStart'));
              for (let i = 0; i < 80; i += 1) {
                const snap = await api<{
                  status: string;
                  downloaded: number;
                  skipped: number;
                  failed: number;
                  folder: string;
                  summary: string | null;
                  error: string | null;
                }>(`/api/admin/library/import/${job.id}`);
                setProgress(
                  snap.summary ||
                    `${snap.status} · ${snap.downloaded} in ${snap.folder}` +
                      (snap.error ? ` · ${snap.error}` : ''),
                );
                if (snap.status !== 'running') {
                  await refresh();
                  return;
                }
                await new Promise((resolve) => setTimeout(resolve, 400));
              }
            })
            .catch((err: unknown) => setError(err instanceof Error ? err.message : t('importStart')));
        }}
      >
        <h3 className="text-sm font-medium">{t('importFromLink')}</h3>
        <p className="text-sm text-amber-100/70">{t('importHelp')}</p>
        <p className="text-sm text-amber-100/70">{t('importRights')}</p>
        <input
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          placeholder="https://"
          value={importUrl}
          onChange={(event) => setImportUrl(event.target.value)}
          required
        />
        <input
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          placeholder={t('importFolder')}
          value={importFolder}
          onChange={(event) => setImportFolder(event.target.value)}
        />
        <button type="submit" className="self-start min-h-12 rounded-xl bg-amber-500 px-4 text-stone-950">
          {t('importStart')}
        </button>
      </form>
      <p className="text-sm text-amber-100/70">{progress}</p>
      <ul className="flex flex-col gap-2">
        {roots.map((root) => (
          <li key={root.id} className="flex items-center justify-between gap-3 rounded-xl bg-stone-900 px-3 py-2 text-sm">
            <span className="min-w-0 truncate">
              {root.label} <span className="text-amber-200/50">{root.path}</span>
            </span>
            <button
              type="button"
              className="text-red-200"
              onClick={() =>
                void api(`/api/admin/library/roots/${root.id}`, { method: 'DELETE' }).then(() => refresh())
              }
            >
              {t('jukebox.remove')}
            </button>
          </li>
        ))}
      </ul>
      <LibraryFiles
        tracks={tracks}
        selected={selected}
        destDir={destDir}
        fromDir={fromDir}
        toDir={toDir}
        roots={roots}
        onToggle={(id) => setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))}
        onDest={setDestDir}
        onFrom={setFromDir}
        onTo={setToDir}
        onDone={() => void refresh().then(() => setSelected([]))}
        onError={setError}
      />
    </section>
  );
}

function LibraryFiles({
  tracks,
  selected,
  destDir,
  fromDir,
  toDir,
  roots,
  onToggle,
  onDest,
  onFrom,
  onTo,
  onDone,
  onError,
}: {
  tracks: Track[];
  selected: number[];
  destDir: string;
  fromDir: string;
  toDir: string;
  roots: LibraryRoot[];
  onToggle: (id: number) => void;
  onDest: (dir: string) => void;
  onFrom: (dir: string) => void;
  onTo: (dir: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useI18n();
  const dirs = [...new Set(tracks.map((track) => track.relDir).filter(Boolean))];
  const rootId = roots[0]?.id;
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-amber-200/15 p-3">
      <h3 className="text-sm font-medium">{t('library')}</h3>
      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {tracks.map((track) => (
          <li key={track.id}>
            <label className="flex min-h-12 items-center gap-2 text-sm">
              <input type="checkbox" checked={selected.includes(track.id)} onChange={() => onToggle(track.id)} />
              <span className="min-w-0 truncate">
                {track.title}
                {track.relDir ? ` · ${track.relDir}` : ''}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <label className="flex min-h-12 items-center gap-2 text-sm">
        {t('destFolder')}
        <select className="min-h-12 flex-1 rounded-xl bg-stone-900 px-2" value={destDir} onChange={(event) => onDest(event.target.value)}>
          <option value="">{t('root')}</option>
          {dirs.map((dir) => (
            <option key={dir} value={dir}>
              {dir}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="min-h-12 rounded-xl bg-stone-800"
        disabled={selected.length === 0 || rootId == null}
        onClick={() => {
          if (rootId == null) return;
          void api('/api/admin/library/tracks/move', {
            method: 'POST',
            body: JSON.stringify({ trackIds: selected, destRootId: rootId, destDir }),
          })
            .then(onDone)
            .catch((err: unknown) => onError(err instanceof Error ? err.message : t('couldNotSave')));
        }}
      >
        {t('moveSongs')}
      </button>
      <div className="flex min-w-0 flex-wrap gap-2">
        <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 text-sm">
          {t('fromFolder')}
          <select className="min-h-12 min-w-0 flex-1 rounded-xl bg-stone-900 px-2" value={fromDir} onChange={(event) => onFrom(event.target.value)}>
            <option value="">{t('selectFolder')}</option>
            {dirs.map((dir) => (
              <option key={`from-${dir}`} value={dir}>
                {dir}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 text-sm">
          {t('toFolder')}
          <select className="min-h-12 min-w-0 flex-1 rounded-xl bg-stone-900 px-2" value={toDir} onChange={(event) => onTo(event.target.value)}>
            <option value="">{t('selectFolder')}</option>
            {dirs.map((dir) => (
              <option key={`to-${dir}`} value={dir}>
                {dir}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="min-h-12 rounded-xl bg-stone-800 px-4"
          disabled={!fromDir || !toDir || rootId == null}
          onClick={() => {
            if (rootId == null) return;
            void api('/api/admin/library/folders/merge', {
              method: 'POST',
              body: JSON.stringify({ rootId, fromDir, toDir }),
            })
              .then(onDone)
              .catch((err: unknown) => onError(err instanceof Error ? err.message : t('couldNotSave')));
          }}
        >
          {t('mergeFolders')}
        </button>
      </div>
      <button
        type="button"
        className="min-h-12 rounded-xl bg-red-900/80"
        disabled={selected.length === 0}
        onClick={() => {
          if (!window.confirm(t('confirmDelete'))) return;
          void api('/api/admin/library/tracks/delete', {
            method: 'POST',
            body: JSON.stringify({ trackIds: selected }),
          })
            .then(onDone)
            .catch((err: unknown) => onError(err instanceof Error ? err.message : t('couldNotSave')));
        }}
      >
        {t('deleteSongs')}
      </button>
    </section>
  );
}

function Welcome({ onReady }: { onReady: () => void }) {
  const { t } = useI18n();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const hosts = savedHosts();

  async function useTarget(raw: string) {
    const target = parseJoinUrl(raw);
    if (!target) {
      setError(t('notJoinLink'));
      return;
    }
    const hello = await fetch(`${target.apiBase}/api/hello`);
    if (!hello.ok) {
      setError(t('couldNotReach'));
      return;
    }
    const body = (await hello.json()) as HelloResponse;
    if (body.hostId !== target.hostId) {
      setError(t('wrongJukebox'));
      return;
    }
    rememberHost({ hostId: body.hostId, apiBase: target.apiBase, name: body.name, joinToken: target.joinToken });
    sessionStorage.setItem('hj.joinToken', target.joinToken);
    onReady();
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
      <LanguageToggle />
      <h1 className="text-3xl font-semibold text-amber-100">Hrvatko Jukebox</h1>
      <button
        type="button"
        className="rounded-xl bg-amber-500 px-4 py-3 font-medium text-stone-950"
        onClick={() => {
          void import('@capacitor-mlkit/barcode-scanning')
            .then(({ BarcodeScanner }) => BarcodeScanner.scan())
            .then((result) => {
              const code = result.barcodes[0];
              const value = code?.rawValue || code?.displayValue;
              if (!value) {
                setError(t('noCode'));
                return;
              }
              return useTarget(value);
            })
            .catch((err: unknown) => setError(err instanceof Error ? err.message : t('cameraUnavailable')));
        }}
      >
        {t('scanQr')}
      </button>
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void useTarget(url).catch((err: unknown) => setError(err instanceof Error ? err.message : t('couldNotConnect')));
        }}
      >
        <input
          className="rounded-xl bg-stone-900 px-3 py-3"
          placeholder="http://192.168.1.20:8787/join?t=…&h=…"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <button type="submit" className="rounded-xl bg-stone-800 px-4 py-3">
          {t('useLink')}
        </button>
      </form>
      {hosts.length > 0 ? (
        <ul className="flex flex-col gap-2 text-sm">
          {hosts.map((host) => (
            <li key={host.hostId}>
              <button type="button" className="underline" onClick={() => void useTarget(`${host.apiBase}/join?t=${host.joinToken}&h=${host.hostId}`)}>
                {host.name} · {host.apiBase}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="text-sm text-red-200">{error}</p> : null}
    </main>
  );
}

function Setup({ hello }: { hello: HelloResponse }) {
  const { t } = useI18n();
  const [username, setUsername] = useState(hello.adminUsername || 'admin');
  const [password, setPassword] = useState('');
  const [passwordAgain, setPasswordAgain] = useState('');
  const [venue, setVenue] = useState('');
  const [musicPath, setMusicPath] = useState('');
  const [partyMode, setPartyMode] = useState<PartyMode>('party');
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<'ask' | 'keep' | 'wipe'>(hello.hasExistingData ? 'ask' : 'keep');

  if (fresh === 'ask') {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-4">
        <LanguageToggle />
        <BrandHeader title={t('setupTitle')} />
        <p className="text-sm text-amber-100/80">{t('startFreshHelp')}</p>
        <button type="button" className="min-h-14 rounded-2xl bg-amber-500 px-4 text-lg font-semibold text-stone-950" onClick={() => setFresh('keep')}>
          {t('keepExisting')}
        </button>
        <button
          type="button"
          className="min-h-14 rounded-2xl bg-stone-800 px-4 text-lg font-semibold text-amber-100"
          onClick={() => {
            void api('/api/setup/wipe', { method: 'POST' })
              .then(() => setFresh('wipe'))
              .catch((err: unknown) => setError(err instanceof Error ? err.message : t('setupFailed')));
          }}
        >
          {t('startFresh')}
        </button>
        {error ? <p className="text-sm text-red-200">{error}</p> : null}
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
      <LanguageToggle />
      <BrandHeader title={t('setupTitle')} />
      <p className="text-sm text-amber-100/70">{t('setupHint')}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (password !== passwordAgain) {
            setError(t('adminPasswordAgain'));
            return;
          }
          void api<{ joinToken: string; adminToken?: string }>('/api/setup', {
            method: 'POST',
            body: JSON.stringify({
              username,
              password,
              passwordAgain,
              startFresh: fresh === 'wipe',
              musicPath: musicPath || undefined,
              partyMode,
              venueName: venue || undefined,
            }),
          })
            .then((result) => {
              sessionStorage.setItem('hj.joinToken', result.joinToken);
              if (result.adminToken) storeAdminSession(result.adminToken);
              location.assign('/host?invite=1');
            })
            .catch((err: unknown) => setError(err instanceof Error ? err.message : t('setupFailed')));
        }}
      >
        <input
          required
          placeholder={t('setupVenue')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={venue}
          onChange={(event) => setVenue(event.target.value)}
        />
        <input
          required
          autoComplete="username"
          placeholder={t('adminUsername')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          placeholder={t('adminPassword')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          placeholder={t('adminPasswordAgain')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={passwordAgain}
          onChange={(event) => setPasswordAgain(event.target.value)}
        />
        <label className="flex flex-col gap-2 text-sm">
          {t('jukebox.partyMode')}
          <ModeSwitch value={partyMode} onChange={setPartyMode} />
        </label>
        <div className="flex min-w-0 gap-2">
          <input
            placeholder={t('musicFolder')}
            className="min-h-12 min-w-0 flex-1 rounded-xl bg-stone-900 px-3"
            value={musicPath}
            onChange={(event) => setMusicPath(event.target.value)}
          />
          <FolderPicker value={musicPath} onSelect={setMusicPath} />
        </div>
        {error ? <p className="text-sm text-red-200">{error}</p> : null}
        <button type="submit" className="min-h-12 rounded-xl bg-amber-500 px-4 font-medium text-stone-950">
          {t('createAdmin')}
        </button>
      </form>
    </main>
  );
}
