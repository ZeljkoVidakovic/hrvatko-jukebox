import type { HelloResponse } from '@hrvatko-jukebox/shared';
import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { AdminLibrary, OutputPanel, PartySettings } from '../App';
import { adminToken, api } from '../api';
import { applyTheme } from '../brand';
import { NowPlaying } from '../components/NowPlaying';
import { LanguageToggle, useI18n } from '../i18n';
import { AdminShell } from '../staff/AdminShell';
import { useJukebox } from '../state/store';
import { AdminAuth } from '../welcome';

export function HostApp() {
  const { t } = useI18n();
  const [hello, setHello] = useState<HelloResponse | null>(null);
  const [authed, setAuthed] = useState(() => Boolean(adminToken()));
  const connect = useJukebox((state) => state.connect);
  const reconnect = useJukebox((state) => state.reconnect);

  useEffect(() => {
    void api<HelloResponse>('/api/hello').then((data) => {
      setHello(data);
      applyTheme(data.theme);
    });
  }, []);

  useEffect(() => {
    if (authed) {
      connect();
      reconnect();
    }
  }, [authed, connect, reconnect]);

  if (!hello) return <p className="p-6 text-amber-100">{t('connecting')}</p>;
  if (hello.setupRequired) {
    window.location.replace('/');
    return null;
  }
  if (!authed) return <AdminAuth hello={hello} onDone={() => setAuthed(true)} />;

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col overflow-x-hidden px-4 py-6 pb-28">
      <Toaster />
      <div className="mb-4 flex justify-end">
        <LanguageToggle />
      </div>
      <AdminShell
        music={
          <>
            <PartySettings />
            <OutputPanel />
            <AdminLibrary />
          </>
        }
        invite={<InviteGuests />}
      />
      <NowPlaying />
    </div>
  );
}

function InviteGuests() {
  const { t } = useI18n();
  const [info, setInfo] = useState<{
    svg: string;
    url: string;
    pcUrl?: string;
    mdnsUrl?: string;
  } | null>(null);
  useEffect(() => {
    void api<{ svg: string; url: string; pcUrl?: string; mdnsUrl?: string }>('/api/invite').then(setInfo);
  }, []);
  if (!info) return <p>{t('common.loading')}</p>;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg">{t('inviteGuests')}</h2>
      <p className="text-sm text-amber-100/80">{t('howToGetIn')}</p>
      <div className="w-56 rounded-2xl bg-white p-3" dangerouslySetInnerHTML={{ __html: info.svg }} />
      <p className="break-all text-sm">{info.url}</p>
      {info.pcUrl ? <p className="break-all text-sm text-amber-100/80">{info.pcUrl}</p> : null}
      {info.mdnsUrl ? <p className="break-all text-sm text-amber-100/80">{info.mdnsUrl}</p> : null}
    </section>
  );
}

