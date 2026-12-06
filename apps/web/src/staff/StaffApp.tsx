import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { Toaster, toast } from 'sonner';
import { formatMinor } from '@hrvatko-jukebox/shared';
import { staffApi } from '../api';
import { LanguageToggle, useI18n } from '../i18n';
import { Button } from '../ui/button';
import { Money } from '../ui/money';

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
  ['reports', 'staff.reports'],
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
        <h1 className="text-2xl font-semibold">{t('staff.title')}</h1>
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
      {section === 'orders' ? <Orders /> : null}
      {section === 'reports' ? <Reports /> : null}
      {section === 'events' ? <Events /> : null}
      {section !== 'approvals' && section !== 'orders' && section !== 'reports' && section !== 'events' ? (
        <p className="text-stone-300">{t('staff.empty')}</p>
      ) : null}
    </main>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [staffId, setStaffId] = useState('');
  const [secret, setSecret] = useState('');
  return (
    <main className="staff-shell mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
      <LanguageToggle />
      <h1 className="text-3xl font-semibold">{t('staff.title')}</h1>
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
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('staff.id')} value={staffId} onChange={(event) => setStaffId(event.target.value)} />
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('staff.pin')} inputMode="numeric" value={secret} onChange={(event) => setSecret(event.target.value)} />
        <Button type="submit">{t('staff.signIn')}</Button>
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
        <li key={row.id} className="flex items-center justify-between gap-3 rounded-xl bg-stone-900 px-3 py-2">
          <span>{row.nickname}</span>
          <span className="flex gap-2">
            <Button
              type="button"
              onClick={() => {
                void staffApi(`/api/members/${row.id}/approve`, { method: 'POST' }).then(() => query.refetch());
              }}
            >
              {t('staff.approve')}
            </Button>
            <Deny userId={row.id} onDone={() => void query.refetch()} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Deny({ userId, onDone }: { userId: string; onDone: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button tone="quiet" type="button">
          {t('staff.deny')}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 w-80 -translate-x-1/2 -translate-y-1/2 rounded-xl bg-stone-900 p-4">
          <Dialog.Title>{t('staff.deny')}</Dialog.Title>
          <Button
            type="button"
            onClick={() => {
              void staffApi(`/api/members/${userId}/deny`, { method: 'POST', body: JSON.stringify({ reason: 'no' }) }).then(onDone);
            }}
          >
            {t('staff.deny')}
          </Button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Orders() {
  const { t } = useI18n();
  return (
    <p>
      {t('bar.order')} · {t('bar.tab')} <Money minor={0} currency="EUR" />
    </p>
  );
}

function Reports() {
  const { t } = useI18n();
  return (
    <section className="flex flex-col gap-2">
      <p>
        {t('reports.charges')} {formatMinor(0, 'EUR', 'en')}
      </p>
      <p>
        {t('reports.payments')} {formatMinor(0, 'EUR', 'en')}
      </p>
      <p>
        {t('reports.owed')} <Money minor={0} currency="EUR" />
      </p>
      <p className="text-sm text-stone-400">{t('common.notFiscal')}</p>
    </section>
  );
}

function Events() {
  const { t } = useI18n();
  const [name, setName] = useState('');
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void staffApi('/api/events', {
          method: 'POST',
          body: JSON.stringify({ name, mode: 'jukebox' }),
        })
          .then(() => toast.success(t('staff.startEvent')))
          .catch((error: unknown) => toast.error(error instanceof Error ? error.message : t('staff.events')));
      }}
    >
      <input className="min-h-12 rounded-xl bg-stone-900 px-3" value={name} onChange={(event) => setName(event.target.value)} />
      <Button type="submit">{t('staff.startEvent')}</Button>
    </form>
  );
}
