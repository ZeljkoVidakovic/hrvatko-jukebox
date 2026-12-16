import type { HelloResponse } from '@hrvatko-jukebox/shared';
import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { AdminLibrary, LibrarySearch, OutputPanel, PartySettings } from '../App';
import { adminToken, api } from '../api';
import { applyTheme } from '../brand';
import { NowPlaying } from '../components/NowPlaying';
import { LanguageToggle, useI18n } from '../i18n';
import { AdminShell } from '../staff/AdminShell';
import { useJukebox } from '../state/store';
import { AdminAuth, BrandHeader } from '../welcome';

export function HostApp() {
  const { t } = useI18n();
  const [hello, setHello] = useState<HelloResponse | null>(null);
  const [authed, setAuthed] = useState(() => Boolean(adminToken()));
  const connect = useJukebox((state) => state.connect);
  const reconnect = useJukebox((state) => state.reconnect);
  const localAdmins = location.pathname.startsWith('/local-admins');
  const invite = new URLSearchParams(location.search).has('invite');

  useEffect(() => {
    void api<HelloResponse>('/api/hello').then((data) => {
      setHello(data);
      applyTheme(data.theme);
    });
  }, []);

  useEffect(() => {
    if (authed && !localAdmins) {
      connect();
      reconnect();
    }
  }, [authed, connect, reconnect, localAdmins]);

  if (localAdmins) return <LocalAdmins />;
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
        initialSection={invite ? 'invite' : 'music'}
        music={
          <>
            <PartySettings />
            <LibrarySearch />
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

function LocalAdmins() {
  const { t } = useI18n();
  const [admins, setAdmins] = useState<{ username: string }[]>([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  function reload() {
    void api<{ admins: { username: string }[] }>('/api/admin/local-accounts')
      .then((data) => setAdmins(data.admins))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : t('couldNotSave')));
  }

  useEffect(() => {
    reload();
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
      <LanguageToggle />
      <BrandHeader title={t('adminAccounts')} />
      <p className="text-sm text-amber-100/80">{t('forgotAdmin')}</p>
      <ul className="flex flex-col gap-2">
        {admins.map((row) => (
          <li key={row.username} className="flex flex-col gap-2 rounded-xl bg-stone-900 px-3 py-3">
            <div className="flex items-center justify-between gap-2">
              <span>{row.username}</span>
              <button type="button" className="min-h-12 rounded-xl bg-stone-800 px-3" onClick={() => setResetFor(row.username)}>
                {t('resetPassword')}
              </button>
            </div>
            {resetFor === row.username ? (
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void api('/api/admin/local-accounts/reset', {
                    method: 'POST',
                    body: JSON.stringify({ username: row.username, password: resetPassword }),
                  })
                    .then(() => {
                      setResetFor(null);
                      setResetPassword('');
                      setError(null);
                    })
                    .catch((err: unknown) => setError(err instanceof Error ? err.message : t('couldNotSave')));
                }}
              >
                <input
                  type="password"
                  required
                  minLength={8}
                  placeholder={t('newPassword')}
                  className="min-h-12 rounded-xl bg-stone-950 px-3"
                  value={resetPassword}
                  onChange={(event) => setResetPassword(event.target.value)}
                />
                <button type="submit" className="min-h-12 rounded-xl bg-amber-500 font-medium text-stone-950">
                  {t('save')}
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void api('/api/admin/local-accounts', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
          })
            .then(() => {
              setUsername('');
              setPassword('');
              reload();
            })
            .catch((err: unknown) => setError(err instanceof Error ? err.message : t('couldNotSave')));
        }}
      >
        <h2 className="text-lg">{t('addAdminAccount')}</h2>
        <input
          required
          minLength={2}
          placeholder={t('adminUsername')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
        <input
          type="password"
          required
          minLength={8}
          placeholder={t('adminPassword')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button type="submit" className="min-h-12 rounded-xl bg-amber-500 font-medium text-stone-950">
          {t('addAdminAccount')}
        </button>
      </form>
      {error ? <p className="text-sm text-red-200">{error}</p> : null}
    </main>
  );
}
