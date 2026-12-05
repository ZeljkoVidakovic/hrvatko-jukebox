import type { HelloResponse } from '@hrvatko-jukebox/shared';
import { useEffect, useState } from 'react';

export function App() {
  const [hello, setHello] = useState<HelloResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/hello')
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as HelloResponse;
      })
      .then((body) => {
        if (!cancelled) setHello(body);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'unreachable');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-6 px-6 py-10">
      <p className="text-xs tracking-[0.28em] text-amber-200/70 uppercase">LAN jukebox</p>
      <h1 className="text-4xl font-semibold text-amber-100">Hrvatko Jukebox</h1>
      <p className="text-amber-50/80">
        The host is starting up. This screen only checks that the web app can reach it.
      </p>
      {error ? (
        <p className="rounded-lg border border-red-400/40 bg-red-950/40 px-4 py-3 text-red-100">
          Host unreachable ({error}). Start it with <code>pnpm dev</code> on port 8787.
        </p>
      ) : null}
      {hello ? (
        <dl className="grid grid-cols-[8rem_1fr] gap-y-2 rounded-xl border border-amber-200/20 bg-amber-950/30 p-4 text-sm">
          <dt className="text-amber-200/70">Name</dt>
          <dd>{hello.name}</dd>
          <dt className="text-amber-200/70">Version</dt>
          <dd>{hello.version}</dd>
          <dt className="text-amber-200/70">Host id</dt>
          <dd className="break-all font-mono text-xs">{hello.hostId}</dd>
          <dt className="text-amber-200/70">Party</dt>
          <dd>{hello.partyMode}</dd>
          <dt className="text-amber-200/70">Setup</dt>
          <dd>{hello.setupRequired ? 'required' : 'done'}</dd>
        </dl>
      ) : null}
    </main>
  );
}
