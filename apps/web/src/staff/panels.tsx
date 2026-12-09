import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { staffApi } from '../api';
import { useI18n } from '../i18n';
import { Button } from '../ui/button';
import { Money } from '../ui/money';

function errText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

type GuestHistory = {
  user: { id: string; nickname: string; username: string | null };
  folder: string | null;
  uploads: { id: number; title: string }[];
  queue: { id: number; title: string; status: string }[];
  orders: { id: number; status: string; totalMinor: number }[];
  tabBalance: number;
};

export function MembersPanel() {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const [pin, setPin] = useState('246810');
  const query = useQuery({
    queryKey: ['members', 'all'],
    queryFn: () => staffApi<{ members: { id: string; nickname: string; status: string }[] }>('/api/members'),
  });
  const history = useQuery({
    queryKey: ['guest-history', open],
    enabled: Boolean(open),
    queryFn: () => staffApi<GuestHistory>(`/api/admin/users/${open}/history`),
  });
  const rows = query.data?.members ?? [];
  if (rows.length === 0) return <p>{t('staff.empty')}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-stone-900 px-3 py-2">
            <span>
              {row.nickname} <span className="text-xs text-stone-400">{row.status}</span>
            </span>
            <span className="flex flex-wrap gap-2">
              <Button tone="quiet" type="button" onClick={() => setOpen(row.id)}>
                {t('staff.history')}
              </Button>
              <Button
                tone="quiet"
                type="button"
                onClick={() =>
                  void staffApi(`/api/admin/users/${row.id}/pin`, { method: 'POST', body: JSON.stringify({ pin }) })
                    .then(() => toast.success(t('staff.resetPin')))
                    .catch((error: unknown) => toast.error(errText(error, t('staff.resetPin'))))
                }
              >
                {t('staff.resetPin')}
              </Button>
              <Button
                tone="quiet"
                type="button"
                onClick={() => void staffApi(`/api/members/${row.id}/kick`, { method: 'POST', body: JSON.stringify({ reason: 'kick' }) }).then(() => query.refetch())}
              >
                {t('staff.kick')}
              </Button>
              <Button
                tone="quiet"
                type="button"
                onClick={() => void staffApi(`/api/members/${row.id}/ban`, { method: 'POST', body: JSON.stringify({ reason: 'ban' }) }).then(() => query.refetch())}
              >
                {t('staff.ban')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <label className="flex items-center gap-2 text-sm">
        {t('staff.guestPin')}
        <input className="min-h-12 w-32 rounded-xl bg-stone-900 px-3" inputMode="numeric" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} />
      </label>
      {history.data ? (
        <section className="rounded-xl bg-stone-900 p-3 text-sm">
          <p>
            {history.data.user.username ?? history.data.user.nickname}
            {history.data.folder ? ` · ${history.data.folder}` : ''}
          </p>
          <p>
            {t('staff.orders')}: <Money minor={history.data.tabBalance} currency="EUR" />
          </p>
          <ul>
            {history.data.uploads.map((item) => (
              <li key={item.id} className="flex justify-between gap-2">
                <span>{item.title}</span>
                <Button
                  tone="quiet"
                  type="button"
                  onClick={() => void staffApi(`/api/admin/uploads/${item.id}`, { method: 'DELETE' }).then(() => history.refetch())}
                >
                  {t('jukebox.remove')}
                </Button>
              </li>
            ))}
            {history.data.queue.map((item) => (
              <li key={item.id} className="flex justify-between gap-2">
                <span>
                  {item.title} · {item.status}
                </span>
                {item.status === 'queued' ? (
                  <Button
                    tone="quiet"
                    type="button"
                    onClick={() => void staffApi(`/api/admin/queue/${item.id}`, { method: 'DELETE' }).then(() => history.refetch())}
                  >
                    {t('jukebox.remove')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function EventsPanel() {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'jukebox' | 'bar' | 'both'>('both');
  const [ordering, setOrdering] = useState(true);
  const [tokens, setTokens] = useState(true);
  const [sponsors, setSponsors] = useState(true);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void staffApi('/api/events', {
          method: 'POST',
          body: JSON.stringify({
            name,
            mode,
            modules: { jukebox: mode !== 'bar', ordering, tokens, sponsors },
          }),
        })
          .then(() => toast.success(t('staff.startEvent')))
          .catch((error: unknown) => toast.error(errText(error, t('staff.events'))));
      }}
    >
      <input className="min-h-12 rounded-xl bg-stone-900 px-3" value={name} onChange={(event) => setName(event.target.value)} placeholder={t('staff.name')} />
      <label className="flex flex-col gap-1 text-sm">
        {t('staff.modules')}
        <select className="min-h-12 rounded-xl bg-stone-900 px-3" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
          <option value="jukebox">{t('staff.jukebox')}</option>
          <option value="bar">{t('staff.ordering')}</option>
          <option value="both">{t('staff.both')}</option>
        </select>
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={ordering} onChange={(event) => setOrdering(event.target.checked)} /> {t('staff.ordering')}
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={tokens} onChange={(event) => setTokens(event.target.checked)} /> {t('staff.tokensOn')}
      </label>
      <label className="flex min-h-12 items-center gap-2">
        <input type="checkbox" checked={sponsors} onChange={(event) => setSponsors(event.target.checked)} /> {t('staff.sponsorsOn')}
      </label>
      <Button type="submit">{t('staff.startEvent')}</Button>
    </form>
  );
}

export function TokensPanel() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['token-purchases'],
    queryFn: () => staffApi<{ purchases: { id: number; nickname: string; tokens: number; total_minor: number; status: string }[] }>('/api/tokens/purchases?status=pending'),
  });
  const [price, setPrice] = useState('150');
  const rows = query.data?.purchases ?? [];
  return (
    <section className="flex flex-col gap-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/tokens/config', {
            method: 'PUT',
            body: JSON.stringify({
              priceMinor: Number(price),
              paidPriority: 'none',
              maxPaidPending: 5,
              unspentTokensAtEnd: 'expire',
              requestTtlMin: 30,
              packs: [],
            }),
          })
            .then(() => toast.success(t('common.save')))
            .catch((error: unknown) => toast.error(errText(error, t('staff.tokens'))));
        }}
      >
        <input className="min-h-12 w-32 rounded-xl bg-stone-900 px-3" inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} aria-label={t('staff.price')} />
        <Button type="submit">{t('common.save')}</Button>
      </form>
      {rows.length === 0 ? <p>{t('staff.empty')}</p> : null}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-2 rounded-xl bg-stone-900 px-3 py-2">
            <span>
              {row.nickname} · {row.tokens} · <Money minor={row.total_minor} currency="EUR" />
            </span>
            <span className="flex gap-2">
              <Button type="button" onClick={() => void staffApi(`/api/tokens/purchases/${row.id}/approve`, { method: 'POST', body: JSON.stringify({ settlement: 'tab' }) }).then(() => query.refetch())}>
                {t('staff.grant')}
              </Button>
              <Button tone="quiet" type="button" onClick={() => void staffApi(`/api/tokens/purchases/${row.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: 'no' }) }).then(() => query.refetch())}>
                {t('staff.reject')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Product {
  id: number;
  name_i18n: string;
  price_minor: number;
  stock_count: number | null;
  stock_mode: string;
  available: number;
}

export function MenuPanel() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['products'],
    queryFn: () => staffApi<{ products: Product[] }>('/api/products'),
  });
  const [name, setName] = useState('');
  const [price, setPrice] = useState('350');
  const [stock, setStock] = useState('');
  const [csv, setCsv] = useState('');
  const [planId, setPlanId] = useState('');
  const products = query.data?.products ?? [];
  return (
    <section className="flex flex-col gap-3">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/products', {
            method: 'POST',
            body: JSON.stringify({
              name: { en: name, hr: name },
              priceMinor: Number(price),
              stockCount: stock.trim() === '' ? null : Number(stock),
            }),
          })
            .then(() => {
              setName('');
              return query.refetch();
            })
            .catch((error: unknown) => toast.error(errText(error, t('staff.menu'))));
        }}
      >
        <input className="min-h-12 flex-1 rounded-xl bg-stone-900 px-3" placeholder={t('staff.name')} value={name} onChange={(event) => setName(event.target.value)} />
        <input className="min-h-12 w-28 rounded-xl bg-stone-900 px-3" inputMode="numeric" aria-label={t('staff.price')} value={price} onChange={(event) => setPrice(event.target.value)} />
        <input className="min-h-12 w-24 rounded-xl bg-stone-900 px-3" inputMode="numeric" aria-label={t('staff.stock')} placeholder={t('staff.stock')} value={stock} onChange={(event) => setStock(event.target.value)} />
        <Button type="submit">{t('staff.create')}</Button>
      </form>
      <div className="flex flex-wrap gap-2">
        <a className="inline-flex min-h-12 items-center underline" href="/api/products/export.csv">
          {t('staff.exportCsv')}
        </a>
        <a className="inline-flex min-h-12 items-center underline" href="/api/products/export.json">
          {t('staff.exportJson')}
        </a>
      </div>
      <textarea className="min-h-28 rounded-xl bg-stone-900 p-3" placeholder={t('staff.importCsv')} value={csv} onChange={(event) => setCsv(event.target.value)} />
      <div className="flex gap-2">
        <Button
          tone="quiet"
          type="button"
          onClick={() => {
            void staffApi<{ planId: string }>('/api/products/import/dry-run', {
              method: 'POST',
              body: JSON.stringify({ text: csv, kind: 'csv' }),
            })
              .then((result) => {
                setPlanId(result.planId);
                toast.success(t('staff.dryRun'));
              })
              .catch((error: unknown) => toast.error(errText(error, t('staff.importCsv'))));
          }}
        >
          {t('staff.dryRun')}
        </Button>
        <Button
          type="button"
          disabled={!planId}
          onClick={() => {
            void staffApi('/api/products/import/apply', {
              method: 'POST',
              body: JSON.stringify({ planId, mode: 'merge' }),
            })
              .then(() => query.refetch())
              .catch((error: unknown) => toast.error(errText(error, t('staff.apply'))));
          }}
        >
          {t('staff.apply')}
        </Button>
      </div>
      <ul className="flex flex-col gap-2">
        {products.map((product) => {
          let label = product.name_i18n;
          try {
            const parsed = JSON.parse(product.name_i18n) as Record<string, string>;
            label = parsed.hr || parsed.en || label;
          } catch {
            /* raw name */
          }
          return (
            <li key={product.id} className="flex items-center justify-between gap-2 rounded-xl bg-stone-900 px-3 py-2">
              <span>
                {label} · <Money minor={product.price_minor} currency="EUR" />
                {product.stock_mode === 'count' ? ` · ${t('staff.stock')} ${product.stock_count ?? 0}` : ''}
              </span>
              <Button
                tone="quiet"
                type="button"
                onClick={() => {
                  const next = window.prompt(t('staff.stock'), String(product.stock_count ?? ''));
                  if (next == null) return;
                  void staffApi(`/api/products/${product.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ stockCount: next.trim() === '' ? null : Number(next), stockMode: next.trim() === '' ? 'none' : 'count' }),
                  }).then(() => query.refetch());
                }}
              >
                {t('staff.stock')}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface OrderItem {
  id: number;
  name_snapshot: string;
  qty: number;
  delivered_qty: number | null;
  unit_price_minor: number;
}
interface OrderRow {
  id: number;
  status: string;
  total_minor: number;
  items?: OrderItem[];
}

export function OrdersPanel() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['orders'],
    queryFn: () => staffApi<{ orders: OrderRow[] }>('/api/orders'),
    refetchInterval: 4000,
  });
  const orders = query.data?.orders ?? [];
  if (orders.length === 0) return <p>{t('staff.empty')}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {orders.map((order) => (
        <li key={order.id} className="rounded-xl bg-stone-900 p-3">
          <p className="flex justify-between">
            <span>
              {t('bar.order')} #{order.id} · {order.status} · {t('bar.tab')}
            </span>
            <Money minor={order.total_minor} currency="EUR" />
          </p>
          <ul className="mt-2 text-sm text-stone-300">
            {(order.items ?? []).map((item) => (
              <li key={item.id}>
                {labelOf(item.name_snapshot)} × {item.qty}
                {item.delivered_qty != null ? ` · ${t('staff.partial')} ${item.delivered_qty}` : ''}
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" onClick={() => void staffApi(`/api/orders/${order.id}/accept`, { method: 'POST' }).then(() => query.refetch())}>
              {t('staff.accept')}
            </Button>
            <Button tone="quiet" type="button" onClick={() => void staffApi(`/api/orders/${order.id}/serve`, { method: 'POST' }).then(() => query.refetch())}>
              {t('staff.serve')}
            </Button>
            <Button
              tone="quiet"
              type="button"
              onClick={() => {
                const lines = (order.items ?? []).map((item) => ({ itemId: item.id, qty: item.qty }));
                const raw = window.prompt(t('staff.partial'), lines.map((line) => line.qty).join(','));
                if (raw == null) return;
                const qty = raw.split(',').map((part) => Number(part.trim()));
                void staffApi(`/api/orders/${order.id}/deliver`, {
                  method: 'POST',
                  body: JSON.stringify({ lines: lines.map((line, index) => ({ ...line, qty: qty[index] ?? line.qty })) }),
                }).then(() => query.refetch());
              }}
            >
              {t('staff.deliver')}
            </Button>
            <Button
              tone="quiet"
              type="button"
              onClick={() =>
                void staffApi(`/api/orders/${order.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'staff' }) }).then(() => query.refetch())
              }
            >
              {t('staff.cancel')}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function labelOf(snapshot: string): string {
  try {
    const parsed = JSON.parse(snapshot) as Record<string, string>;
    return parsed.hr || parsed.en || snapshot;
  } catch {
    return snapshot;
  }
}

export function FloorPanel() {
  const { t } = useI18n();
  const plans = useQuery({
    queryKey: ['floor-plans'],
    queryFn: () => staffApi<{ plans: { id: number; name: string }[] }>('/api/floor/plans'),
  });
  const planId = plans.data?.plans?.[0]?.id;
  const live = useQuery({
    queryKey: ['floor-tables'],
    refetchInterval: 3000,
    queryFn: () => staffApi<{ tables: { id: number; label: string; status?: string; free?: boolean }[] }>('/api/tables'),
  });
  const [label, setLabel] = useState('');
  const [planName, setPlanName] = useState('');
  return (
    <section className="flex flex-col gap-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/floor/plans', { method: 'POST', body: JSON.stringify({ name: planName }) }).then(() => plans.refetch());
        }}
      >
        <input className="min-h-12 flex-1 rounded-xl bg-stone-900 px-3" placeholder={t('staff.name')} value={planName} onChange={(event) => setPlanName(event.target.value)} />
        <Button type="submit">{t('staff.create')}</Button>
      </form>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/tables', { method: 'POST', body: JSON.stringify({ label, seats: 4 }) }).then(() => {
            setLabel('');
            return live.refetch();
          });
        }}
      >
        <input className="min-h-12 flex-1 rounded-xl bg-stone-900 px-3" placeholder={t('staff.addTable')} value={label} onChange={(event) => setLabel(event.target.value)} />
        <Button type="submit">{t('staff.addTable')}</Button>
      </form>
      {planId ? (
        <Button tone="quiet" type="button" onClick={() => void staffApi(`/api/floor/plans/${planId}/publish`, { method: 'POST' })}>
          {t('staff.publish')}
        </Button>
      ) : null}
      <p className="text-sm text-stone-400">{t('staff.live')}</p>
      <ul className="grid grid-cols-2 gap-2">
        {(live.data?.tables ?? []).map((table) => (
          <li key={table.id} className="min-h-24 rounded-2xl border border-stone-700 p-3">
            <p className="text-lg font-semibold">{table.label}</p>
            <p className="text-sm">{table.status || (table.free ? t('staff.empty') : t('staff.live'))}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function InboxPanel() {
  const { t } = useI18n();
  const threads = useQuery({
    queryKey: ['threads'],
    queryFn: () => staffApi<{ threads?: { id: number; nickname: string; status: string }[] } | { id: number; nickname: string; status: string }[]>('/api/threads'),
    refetchInterval: 5000,
  });
  const rows = Array.isArray(threads.data) ? threads.data : (threads.data?.threads ?? []);
  const [text, setText] = useState('');
  const [announce, setAnnounce] = useState('');
  return (
    <section className="flex flex-col gap-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/announcements', {
            method: 'POST',
            body: JSON.stringify({ text: { en: announce, hr: announce } }),
          }).then(() => setAnnounce(''));
        }}
      >
        <input className="min-h-12 flex-1 rounded-xl bg-stone-900 px-3" placeholder={t('staff.announcement')} value={announce} onChange={(event) => setAnnounce(event.target.value)} />
        <Button type="submit">{t('staff.announcement')}</Button>
      </form>
      {rows.length === 0 ? <p>{t('staff.empty')}</p> : null}
      <ul className="flex flex-col gap-3">
        {rows.map((thread) => (
          <li key={thread.id} className="rounded-xl bg-stone-900 p-3">
            <p>
              {thread.nickname} · {thread.status}
            </p>
            <form
              className="mt-2 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void staffApi(`/api/threads/${thread.id}/reply`, {
                  method: 'POST',
                  body: JSON.stringify({ body: text }),
                }).then(() => setText(''));
              }}
            >
              <input className="min-h-12 flex-1 rounded-xl bg-stone-950 px-3" placeholder={t('staff.reply')} value={text} onChange={(event) => setText(event.target.value)} />
              <Button type="submit">{t('staff.reply')}</Button>
            </form>
            <Button tone="quiet" type="button" onClick={() => void staffApi(`/api/threads/${thread.id}/handled`, { method: 'POST', body: JSON.stringify({ handled: true }) })}>
              {t('staff.handled')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SponsorsPanel() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['sponsors'],
    queryFn: () => staffApi<{ sponsors: { id: number; name: string; active: number }[] }>('/api/sponsors'),
  });
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  return (
    <section className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/sponsors', {
            method: 'POST',
            body: JSON.stringify({ name, linkUrl: link || null, weight: 1 }),
          }).then(() => {
            setName('');
            return query.refetch();
          });
        }}
      >
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('staff.name')} value={name} onChange={(event) => setName(event.target.value)} />
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('staff.link')} value={link} onChange={(event) => setLink(event.target.value)} />
        <Button type="submit">{t('staff.create')}</Button>
      </form>
      <ul className="flex flex-col gap-2">
        {(query.data?.sponsors ?? []).map((sponsor) => (
          <li key={sponsor.id} className="rounded-xl bg-stone-900 px-3 py-2">
            {sponsor.name}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReportsPanel() {
  const { t } = useI18n();
  const event = useQuery({
    queryKey: ['event'],
    queryFn: () => staffApi<{ id?: string } | null>('/api/event'),
  });
  const id = event.data && 'id' in event.data ? event.data.id : undefined;
  const report = useQuery({
    queryKey: ['report', id],
    enabled: Boolean(id),
    queryFn: () =>
      staffApi<{
        money: { outstanding: number; skips: number; paymentsByMethod: Record<string, number> };
        people: { nickname: string; balance: number; charges: number; payments: number }[];
        tables: { label: string; balance: number }[];
      }>(`/api/events/${id}/report`),
  });
  if (!report.data) return <p>{t('staff.empty')}</p>;
  const owing = report.data.people.filter((person) => person.balance > 0);
  return (
    <section className="flex flex-col gap-3">
      <p>
        {t('reports.charges')} <Money minor={report.data.money.outstanding} currency="EUR" />
      </p>
      <p>
        {t('reports.payments')} <Money minor={Object.values(report.data.money.paymentsByMethod).reduce((sum, amount) => sum + amount, 0)} currency="EUR" />
      </p>
      <p>
        {t('reports.owed')} <Money minor={report.data.money.outstanding} currency="EUR" />
      </p>
      <p>
        {t('reports.skips')} <Money minor={report.data.money.skips} currency="EUR" />
      </p>
      <h2 className="text-lg">{t('staff.whoOwes')}</h2>
      {owing.length === 0 ? <p>{t('staff.empty')}</p> : null}
      <ul className="flex flex-col gap-2">
        {owing.map((person) => (
          <li key={person.nickname} className="flex justify-between rounded-xl bg-stone-900 px-3 py-2">
            <span>{person.nickname}</span>
            <Money minor={person.balance} currency="EUR" />
          </li>
        ))}
      </ul>
      <h2 className="text-lg">{t('reports.tables')}</h2>
      <ul>
        {report.data.tables.map((table) => (
          <li key={table.label} className="flex justify-between">
            <span>{table.label}</span>
            <Money minor={table.balance} currency="EUR" />
          </li>
        ))}
      </ul>
      <p className="text-sm text-stone-400">{t('common.notFiscal')}</p>
      <div className="flex gap-3">
        <a className="min-h-12 underline" href={`/api/events/${id}/report.csv.zip`}>
          {t('staff.csv')}
        </a>
        <a className="min-h-12 underline" href={`/api/events/${id}/report.pdf`}>
          {t('staff.pdf')}
        </a>
      </div>
    </section>
  );
}

const COUNTRIES = ['HR', 'SI', 'BA', 'RS', 'DE', 'AT', 'PL', 'FR', 'IT', 'HU'];

export function SettingsPanel() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () =>
      staffApi<{
        queueSkipEnabled: boolean;
        queueSkipPriceMinor: number;
        radioCountries: string[];
        tvShowNowPlaying: boolean;
        tvShowQueue: boolean;
        tvShowQr: boolean;
        tvShowSponsors: boolean;
        tvShowProducts: boolean;
        venueName: string;
        currency: string;
        waiterMaxDiscountPct: number;
      }>('/api/admin/settings'),
  });
  const tv = useQuery({
    queryKey: ['tv-link'],
    queryFn: () => staffApi<{ joinUrl: string; qrSvg: string }>('/api/admin/tv'),
  });
  const [price, setPrice] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [countries, setCountries] = useState<string[]>(['HR']);
  const [venue, setVenue] = useState('');
  const loaded = query.data;
  const priceValue = price || (loaded ? String(loaded.queueSkipPriceMinor) : '');
  const countryValue = countries.length ? countries : (loaded?.radioCountries ?? ['HR']);
  return (
    <section className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/admin/settings', {
            method: 'PATCH',
            body: JSON.stringify({
              queueSkipEnabled: enabled || Boolean(loaded?.queueSkipEnabled && price === ''),
              queueSkipPriceMinor: Number(priceValue || 0),
              radioCountries: countryValue,
              tvShowNowPlaying: true,
              tvShowQueue: true,
              tvShowQr: true,
              tvShowSponsors: true,
              tvShowProducts: true,
            }),
          })
            .then(() => toast.success(t('common.save')))
            .catch((error: unknown) => toast.error(errText(error, t('staff.settings'))));
        }}
      >
        <label className="flex min-h-12 items-center gap-2">
          <input type="checkbox" checked={enabled || Boolean(loaded?.queueSkipEnabled)} onChange={(event) => setEnabled(event.target.checked)} />
          {t('staff.skipPrice')}
        </label>
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" inputMode="numeric" aria-label={t('staff.price')} value={priceValue} onChange={(event) => setPrice(event.target.value)} />
        <fieldset className="flex flex-wrap gap-2">
          <legend className="text-sm">{t('staff.countries')}</legend>
          {COUNTRIES.map((code) => (
            <label key={code} className="flex min-h-12 items-center gap-2 rounded-xl bg-stone-900 px-3">
              <input
                type="checkbox"
                checked={countryValue.includes(code)}
                onChange={(event) => {
                  const next = event.target.checked ? [...countryValue, code] : countryValue.filter((item) => item !== code);
                  setCountries(next.length ? next : ['HR']);
                }}
              />
              {code}
            </label>
          ))}
        </fieldset>
        <Button type="submit">{t('common.save')}</Button>
      </form>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/venue', {
            method: 'PUT',
            body: JSON.stringify({
              venueName: venue || loaded?.venueName || 'Hrvatko',
              currency: loaded?.currency || 'EUR',
              defaultLocale: 'hr',
              reportLocale: 'hr',
              accentColor: '#9a3412',
              timezone: 'Europe/Zagreb',
              languagesEnabled: ['en', 'hr', 'fr', 'de', 'pl'],
            }),
          }).then(() => toast.success(t('staff.venue')));
        }}
      >
        <input className="min-h-12 flex-1 rounded-xl bg-stone-900 px-3" placeholder={t('staff.venue')} value={venue} onChange={(event) => setVenue(event.target.value)} />
        <Button type="submit">{t('staff.venue')}</Button>
      </form>
      <div className="rounded-xl bg-stone-900 p-3">
        <p className="text-sm">{t('staff.tv')}</p>
        <p className="break-all text-sm">{tv.data ? `${location.origin}/tv` : ''}</p>
        <Button
          tone="quiet"
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(`${location.origin}/tv`).then(() => toast.success(t('common.copied')));
          }}
        >
          {t('common.copy')}
        </Button>
        {tv.data?.qrSvg ? <div className="mt-3 w-40 bg-white p-2" dangerouslySetInnerHTML={{ __html: tv.data.qrSvg }} /> : null}
      </div>
      <StaffAccounts />
    </section>
  );
}

function StaffAccounts() {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState<'waiter' | 'admin'>('waiter');
  const list = useQuery({
    queryKey: ['staff-accounts'],
    queryFn: () => staffApi<{ staff: { id: string; displayName: string; role: string; active: boolean }[] }>('/api/staff'),
  });
  return (
    <section className="flex flex-col gap-3 rounded-xl bg-stone-900 p-3">
      <h2 className="text-lg">{t('staff.newStaff')}</h2>
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/staff', { method: 'POST', body: JSON.stringify({ displayName: name, role, secret: pin }) })
            .then(() => {
              setName('');
              setPin('');
              toast.success(t('staff.create'));
              return list.refetch();
            })
            .catch((error: unknown) => toast.error(errText(error, t('staff.newStaff'))));
        }}
      >
        <input className="min-h-12 rounded-xl bg-stone-950 px-3" placeholder={t('staff.name')} value={name} onChange={(event) => setName(event.target.value)} required />
        <input className="min-h-12 rounded-xl bg-stone-950 px-3" inputMode="numeric" placeholder={t('staff.pin')} value={pin} onChange={(event) => setPin(event.target.value)} required />
        <select className="min-h-12 rounded-xl bg-stone-950 px-3" aria-label={t('staff.role')} value={role} onChange={(event) => setRole(event.target.value as 'waiter' | 'admin')}>
          <option value="waiter">{t('staff.floor')}</option>
          <option value="admin">{t('admin')}</option>
        </select>
        <Button type="submit">{t('staff.create')}</Button>
      </form>
      <ul className="flex flex-col gap-2">
        {(list.data?.staff ?? []).map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {row.displayName} · {row.role}
              {row.active ? '' : ' ·'}
            </span>
            {row.role === 'owner' ? null : (
              <span className="flex gap-2">
                <Button
                  tone="quiet"
                  type="button"
                  onClick={() => {
                    if (!pin) return;
                    void staffApi(`/api/staff/${row.id}/secret`, { method: 'POST', body: JSON.stringify({ secret: pin }) }).then(() => toast.success(t('staff.resetPin')));
                  }}
                >
                  {t('staff.resetPin')}
                </Button>
                <Button
                  tone="quiet"
                  type="button"
                  onClick={() =>
                    void staffApi(`/api/staff/${row.id}`, { method: 'PATCH', body: JSON.stringify({ active: !row.active }) }).then(() => list.refetch())
                  }
                >
                  {t('staff.disable')}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
