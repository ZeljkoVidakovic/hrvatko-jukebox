import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { Toaster, toast } from 'sonner';
import { staffApi } from '../api';
import { AppLogo } from '../brand';
import { LanguageToggle, useI18n } from '../i18n';
import { Button } from '../ui/button';
import {
  EventsPanel,
  FloorPanel,
  InboxPanel,
  MembersPanel,
  MenuPanel,
  OrdersPanel,
  ReportsPanel,
  BannedNamesPanel,
  SettingsPanel,
  SponsorsPanel,
  TokensPanel,
  TvsPanel,
} from './panels';

const queryClient = new QueryClient();

const SECTIONS = [
  ['approvals', 'staff.approvals'],
  ['members', 'staff.members'],
  ['events', 'staff.events'],
  ['tokens', 'staff.tokens'],
  ['menu', 'staff.menu'],
  ['orders', 'staff.orders'],
  ['floor', 'staff.floor'],
  ['inbox', 'staff.inbox'],
  ['sponsors', 'staff.sponsors'],
  ['tvs', 'staff.tvs'],
  ['reports', 'staff.reports'],
  ['names', 'staff.bannedNames'],
  ['settings', 'staff.settings'],
] as const;

type Section = (typeof SECTIONS)[number][0];

export function StaffApp() {
  return (
    <QueryClientProvider client={queryClient}>
      <Toaster />
      <Shell />
    </QueryClientProvider>
  );
}

function Shell() {
  const { t } = useI18n();
  const [token, setToken] = useState(localStorage.getItem('hj.staffToken'));
  const [section, setSection] = useState<Section>('approvals');
  const [theme, setTheme] = useState(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  if (!token) return <Login onDone={() => setToken(localStorage.getItem('hj.staffToken'))} />;
  return (
    <main className="staff-shell mx-auto flex min-h-screen max-w-3xl flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <AppLogo size={48} />
          <h1 className="text-2xl font-semibold">{t('staff.title')}</h1>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle />
          <Button
            tone="quiet"
            type="button"
            onClick={() => {
              const next = theme === 'dark' ? 'light' : 'dark';
              document.documentElement.dataset.theme = next;
              setTheme(next);
            }}
          >
            {theme === 'dark' ? t('common.light') : t('common.dark')}
          </Button>
          <Button
            tone="quiet"
            type="button"
            onClick={() => {
              localStorage.removeItem('hj.staffToken');
              setToken(null);
            }}
          >
            <LogOut size={18} /> {t('staff.signOut')}
          </Button>
        </div>
      </header>
      <nav className="flex flex-wrap gap-2">
        {SECTIONS.map(([id, key]) => (
          <Button key={id} tone={section === id ? 'accent' : 'quiet'} type="button" onClick={() => setSection(id)}>
            {t(key)}
          </Button>
        ))}
      </nav>
      <a className="min-h-12 text-sm underline" href="/">
        {t('common.back')}
      </a>
      {section === 'approvals' ? <Approvals /> : null}
      {section === 'members' ? <MembersPanel /> : null}
      {section === 'events' ? <EventsPanel /> : null}
      {section === 'tokens' ? <TokensPanel /> : null}
      {section === 'menu' ? <MenuPanel /> : null}
      {section === 'orders' ? <OrdersPanel /> : null}
      {section === 'floor' ? <FloorPanel /> : null}
      {section === 'inbox' ? <InboxPanel /> : null}
      {section === 'sponsors' ? <SponsorsPanel /> : null}
      {section === 'tvs' ? <TvsPanel /> : null}
      {section === 'reports' ? <ReportsPanel /> : null}
      {section === 'names' ? <BannedNamesPanel /> : null}
      {section === 'settings' ? <SettingsPanel /> : null}
    </main>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const picker = useQuery({
    queryKey: ['staff-picker'],
    queryFn: async () => {
      const res = await fetch('/api/staff/picker');
      if (!res.ok) throw new Error(t('staff.signIn'));
      return (await res.json()) as { staff: { id: string; displayName: string }[] };
    },
  });
  const [staffId, setStaffId] = useState('');
  const [secret, setSecret] = useState('');
  const names = picker.data?.staff ?? [];
  return (
    <main className="staff-shell mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
      <LanguageToggle />
      <AppLogo />
      <h1 className="text-3xl font-semibold">{t('staff.title')}</h1>
      <p className="text-sm text-stone-300">{t('staff.pick')}</p>
      <div className="flex flex-wrap gap-2" role="listbox" aria-label={t('staff.id')}>
        {names.map((person) => (
          <Button key={person.id} tone={staffId === person.id ? 'accent' : 'quiet'} type="button" onClick={() => setStaffId(person.id)}>
            {person.displayName}
          </Button>
        ))}
      </div>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi<{ token: string }>('/api/staff/login', {
            method: 'POST',
            body: JSON.stringify({ staffId, secret }),
          })
            .then((result) => {
              localStorage.setItem('hj.staffToken', result.token);
              onDone();
            })
            .catch((error: unknown) => toast.error(error instanceof Error ? error.message : t('staff.signIn')));
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          {t('staff.pin')}
          <input
            className="min-h-12 rounded-xl bg-stone-900 px-3"
            placeholder={t('staff.secret')}
            autoComplete="current-password"
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={!staffId || secret.length < 4}>
          {t('staff.signIn')}
        </Button>
      </form>
    </main>
  );
}

function Approvals() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['members', 'pending'],
    queryFn: () => staffApi<{ members: { id: string; nickname: string; status: string }[] }>('/api/members?status=pending'),
  });
  const rows = query.data?.members ?? [];
  if (rows.length === 0) return <p>{t('staff.empty')}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-stone-900 px-3 py-2">
          <span>{row.nickname}</span>
          <span className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                void staffApi(`/api/members/${row.id}/approve`, { method: 'POST', body: '{}' }).then(() => query.refetch());
              }}
            >
              {t('staff.approve')}
            </Button>
            <Button
              tone="quiet"
              type="button"
              onClick={() => {
                const nickname = window.prompt(t('staff.name'), row.nickname);
                if (!nickname) return;
                void staffApi(`/api/members/${row.id}/approve`, { method: 'POST', body: JSON.stringify({ nickname }) }).then(() =>
                  query.refetch(),
                );
              }}
            >
              {t('staff.renameApprove')}
            </Button>
            <Button
              tone="quiet"
              type="button"
              onClick={() => {
                void staffApi(`/api/members/${row.id}/deny`, { method: 'POST', body: JSON.stringify({ reason: 'no' }) }).then(() =>
                  query.refetch(),
                );
              }}
            >
              {t('staff.deny')}
            </Button>
          </span>
        </li>
      ))}
    </ul>
  );
}
