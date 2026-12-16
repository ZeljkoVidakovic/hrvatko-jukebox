import type { HelloResponse } from '@hrvatko-jukebox/shared';
import { useEffect, useState } from 'react';
import { api } from './api';
import { AppLogo } from './brand';
import { LanguageToggle, useI18n } from './i18n';

export function storeAdminSession(adminToken: string): void {
  localStorage.setItem('hj.adminToken', adminToken);
}

export function goHost(): void {
  const next = new URL('/host', location.href);
  location.assign(next.toString());
}

export function BrandHeader({ title }: { title: string }) {
  return (
    <header className="flex flex-col items-center gap-3 text-center">
      <AppLogo />
      <p className="text-xs tracking-[0.28em] text-amber-200/70 uppercase">Hrvatko Jukebox</p>
      <h1 className="text-3xl font-semibold text-amber-100">{title}</h1>
    </header>
  );
}

export function WelcomeGate({
  hello,
  onGuest,
}: {
  hello: HelloResponse;
  onGuest: () => void;
}) {
  const { t } = useI18n();
  const params = new URLSearchParams(location.search);
  const joinToken = params.get('t') || sessionStorage.getItem('hj.joinToken');
  if (joinToken) {
    return <GuestAuth hello={hello} onDone={onGuest} />;
  }
  if (hello.onHost) {
    return <AdminAuth hello={hello} />;
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-4">
      <LanguageToggle />
      <BrandHeader title={t('welcomeTitle')} />
      <p className="text-center text-sm text-amber-100/80">{t('guestLoginHint')}</p>
      <button type="button" className="min-h-14 rounded-2xl bg-amber-500 px-4 text-lg font-semibold text-stone-950" onClick={onGuest}>
        {t('imGuest')}
      </button>
      <button
        type="button"
        className="min-h-14 rounded-2xl bg-stone-800 px-4 text-lg font-semibold text-amber-100"
        onClick={() => goHost()}
      >
        {t('imAdmin')}
      </button>
      {hello.pcUrl ? (
        <p className="break-all text-center text-xs text-amber-100/60">
          {hello.pcUrl}
          {hello.listenPort && hello.listenPort !== 80 ? ` · ${t('addressHelp')}` : null}
        </p>
      ) : null}
    </main>
  );
}

export function GuestAuth({
  hello,
  onDone,
}: {
  hello: HelloResponse;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const params = new URLSearchParams(location.search);
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [joinToken, setJoinToken] = useState(params.get('t') || sessionStorage.getItem('hj.joinToken') || '');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [pinAgain, setPinAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const needQr = Boolean(hello.requireQrToJoin);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => {
      void api<{ status: string }>('/api/join-status')
        .then((data) => {
          if (data.status === 'approved') onDone();
        })
        .catch(() => undefined);
    }, 800);
    return () => window.clearInterval(timer);
  }, [pending, onDone]);

  if (pending) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
        <BrandHeader title={t('jukebox.pendingTitle')} />
        <p>{t('jukebox.pendingBody')}</p>
        <p className="text-sm text-amber-100/70">{t('errors.notApproved')}</p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
      <LanguageToggle />
      <BrandHeader title={mode === 'signup' ? t('jukebox.signUp') : t('jukebox.logIn')} />
      <p className="text-sm text-amber-100/70">{t('guestLoginHint')}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          if (mode === 'signup' && pin !== pinAgain) {
            setError(t('jukebox.pinAgain'));
            return;
          }
          const path = mode === 'signup' ? '/api/account/signup' : '/api/account/login';
          const body = mode === 'signup' ? { joinToken: joinToken || undefined, username, pin } : { username, pin };
          void api<{ userToken: string; user: { nickname: string }; status?: string }>(path, {
            method: 'POST',
            body: JSON.stringify(body),
          })
            .then((result) => {
              localStorage.setItem('hj.userToken', result.userToken);
              localStorage.setItem('hj.nickname', result.user.nickname);
              if (result.status === 'pending') {
                setPending(true);
                return;
              }
              onDone();
            })
            .catch((err: unknown) => {
              const text = err instanceof Error ? err.message : t('couldNotJoin');
              setError(/isn't allowed|nije dopušteno/i.test(text) ? t('errors.nameBanned') : text);
            });
        }}
      >
        {mode === 'signup' && needQr ? (
          joinToken ? (
            <input
              required
              placeholder={t('joinCode')}
              className="min-h-12 rounded-xl bg-stone-900 px-3"
              value={joinToken}
              onChange={(event) => setJoinToken(event.target.value)}
            />
          ) : (
            <p className="rounded-xl bg-amber-950/60 px-3 py-3 text-sm text-amber-100">{t('scanQrHint')}</p>
          )
        ) : null}
        <input
          required
          minLength={2}
          maxLength={24}
          autoComplete="username"
          placeholder={t('jukebox.username')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
        <input
          required
          inputMode="numeric"
          pattern="\d{6}"
          maxLength={6}
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          placeholder={t('jukebox.pin')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
        />
        {mode === 'signup' ? (
          <input
            required
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            autoComplete="new-password"
            placeholder={t('jukebox.pinAgain')}
            className="min-h-12 rounded-xl bg-stone-900 px-3"
            value={pinAgain}
            onChange={(event) => setPinAgain(event.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        ) : null}
        {error ? <p className="text-sm text-red-200">{error}</p> : null}
        <p className="text-sm text-amber-100/70">{mode === 'login' ? t('jukebox.forgotPin') : t('common.privacy')}</p>
        <button type="submit" className="min-h-12 rounded-xl bg-amber-500 px-4 font-medium text-stone-950">
          {mode === 'signup' ? t('jukebox.signUp') : t('jukebox.logIn')}
        </button>
      </form>
      <button type="button" className="min-h-12 text-sm text-amber-100 underline" onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')}>
        {mode === 'signup' ? t('jukebox.haveAccount') : t('jukebox.newHere')}
      </button>
      <button type="button" className="min-h-12 text-base text-amber-100 underline" onClick={() => goHost()}>
        {t('areYouAdmin')}
      </button>
    </main>
  );
}

export function AdminAuth({ hello, onDone }: { hello: HelloResponse; onDone?: () => void }) {
  const { t } = useI18n();
  const [username, setUsername] = useState(hello.adminUsername || 'admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const params = new URLSearchParams(location.search);
  const auto = params.get('auto');

  useEffect(() => {
    let cancelled = false;
    async function run() {
      if (auto) {
        setBusy(true);
        try {
          const session = await api<{ adminToken: string }>('/api/admin/auto-login', {
            method: 'POST',
            body: JSON.stringify({ code: auto }),
          });
          if (cancelled) return;
          storeAdminSession(session.adminToken);
          finish();
          return;
        } catch (err: unknown) {
          if (!cancelled) setError(err instanceof Error ? err.message : t('loginFailed'));
        } finally {
          if (!cancelled) setBusy(false);
        }
      }
      if (hello.onHost && hello.trustThisPc && !auto) {
        setBusy(true);
        try {
          const session = await api<{ adminToken: string }>('/api/admin/local-session');
          if (cancelled) return;
          storeAdminSession(session.adminToken);
          finish();
        } catch {
          if (!cancelled) setBusy(false);
        }
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [auto, hello.onHost, hello.trustThisPc]);

  function finish() {
    if (onDone) onDone();
    else goHost();
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
      <LanguageToggle />
      <BrandHeader title={t('imAdmin')} />
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          void api<{ adminToken: string }>('/api/admin/login', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
          })
            .then((result) => {
              storeAdminSession(result.adminToken);
              finish();
            })
            .catch((err: unknown) => setError(err instanceof Error ? err.message : t('loginFailed')));
        }}
      >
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
          autoComplete="current-password"
          placeholder={t('adminPassword')}
          className="min-h-12 rounded-xl bg-stone-900 px-3"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error ? <p className="text-sm text-red-200">{error}</p> : null}
        <p className="text-sm text-amber-100/70">{t('forgotAdmin')}</p>
        <button type="submit" disabled={busy} className="min-h-12 rounded-xl bg-amber-500 px-4 font-medium text-stone-950">
          {t('signIn')}
        </button>
      </form>
      {!hello.onHost ? (
        <button type="button" className="min-h-12 text-sm text-amber-100 underline" onClick={() => location.assign('/')}>
          {t('imGuest')}
        </button>
      ) : null}
    </main>
  );
}
