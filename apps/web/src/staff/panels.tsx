import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { staffApi, staffDownload } from '../api';
import { FloorBoard } from './floor-board';
import { SettingsForm } from './settings-form';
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
    queryFn: () => staffApi<{ members: { id: string; nickname: string; status: string; flagged?: boolean }[] }>('/api/members'),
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
              {row.flagged ? <span className="ml-2 text-xs text-red-300">{t('staff.flagged')}</span> : null}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button
                tone="quiet"
                type="button"
                onClick={() => {
                  const nickname = window.prompt(t('staff.name'), row.nickname);
                  if (!nickname) return;
                  void staffApi(`/api/admin/users/${row.id}/rename`, { method: 'POST', body: JSON.stringify({ nickname }) })
                    .then(() => query.refetch())
                    .catch((error: unknown) => toast.error(errText(error, t('staff.name'))));
                }}
              >
                {t('staff.edit')}
              </Button>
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
                {t('staff.deny')}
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
  featured: number;
  featured_rank: number;
  featured_until: number | null;
  category_id: number | null;
  image_file: string | null;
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
  const [editing, setEditing] = useState<Product | null>(null);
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
        <input className="min-h-12 min-w-0 flex-1 rounded-xl bg-stone-900 px-3" placeholder={t('staff.name')} value={name} onChange={(event) => setName(event.target.value)} />
        <input className="min-h-12 w-28 rounded-xl bg-stone-900 px-3" inputMode="numeric" aria-label={t('staff.price')} value={price} onChange={(event) => setPrice(event.target.value)} />
        <input className="min-h-12 w-24 rounded-xl bg-stone-900 px-3" inputMode="numeric" aria-label={t('staff.stock')} placeholder={t('staff.stock')} value={stock} onChange={(event) => setStock(event.target.value)} />
        <Button type="submit">{t('staff.create')}</Button>
      </form>
      <div className="flex flex-wrap gap-2">
        <Button
          tone="quiet"
          type="button"
          onClick={() => void staffDownload('/api/products/export.csv', 'products.csv').catch((error: unknown) => toast.error(errText(error, t('staff.exportCsv'))))}
        >
          {t('staff.exportCsv')}
        </Button>
        <Button
          tone="quiet"
          type="button"
          onClick={() => void staffDownload('/api/products/export.json', 'products.json').catch((error: unknown) => toast.error(errText(error, t('staff.exportJson'))))}
        >
          {t('staff.exportJson')}
        </Button>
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
            <li key={product.id} className="flex min-w-0 items-center justify-between gap-2 rounded-xl bg-stone-900 px-3 py-2">
              <span className="min-w-0 truncate">
                {product.featured ? '★ ' : ''}
                {label} · <Money minor={product.price_minor} currency="EUR" />
                {product.stock_mode === 'count' ? ` · ${t('staff.stock')} ${product.stock_count ?? 0}` : ''}
              </span>
              <Button tone="quiet" type="button" onClick={() => setEditing(product)}>
                {t('staff.edit')}
              </Button>
            </li>
          );
        })}
      </ul>
      {editing ? <ProductEditor product={editing} onClose={() => { setEditing(null); void query.refetch(); }} /> : null}
    </section>
  );
}

function productLabel(name: string): string {
  try {
    const parsed = JSON.parse(name) as Record<string, string>;
    return parsed.hr || parsed.en || name;
  } catch {
    return name;
  }
}

function ProductEditor({ product, onClose }: { product: Product; onClose: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(productLabel(product.name_i18n));
  const [price, setPrice] = useState(String(product.price_minor));
  const [stock, setStock] = useState(product.stock_count == null ? '' : String(product.stock_count));
  const [featured, setFeatured] = useState(product.featured === 1);
  const [until, setUntil] = useState(
    product.featured_until ? new Date(product.featured_until).toISOString().slice(0, 16) : '',
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center">
      <form
        className="flex w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-2xl bg-stone-950 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi(`/api/products/${product.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name: { en: name, hr: name },
              priceMinor: Number(price),
              stockCount: stock.trim() === '' ? null : Number(stock),
              stockMode: stock.trim() === '' ? 'none' : 'count',
              featured,
              featuredUntil: until ? new Date(until).getTime() : null,
            }),
          })
            .then(onClose)
            .catch((error: unknown) => toast.error(errText(error, t('staff.edit'))));
        }}
      >
        <h2 className="text-lg">{t('staff.edit')}</h2>
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" value={name} onChange={(event) => setName(event.target.value)} />
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" inputMode="numeric" aria-label={t('staff.price')} value={price} onChange={(event) => setPrice(event.target.value)} />
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" inputMode="numeric" aria-label={t('staff.stock')} placeholder={t('staff.stock')} value={stock} onChange={(event) => setStock(event.target.value)} />
        <label className="flex min-h-12 items-center gap-2">
          <input type="checkbox" checked={featured} onChange={(event) => setFeatured(event.target.checked)} />
          {t('staff.featured')}
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('staff.featuredUntil')}
          <input className="min-h-12 rounded-xl bg-stone-900 px-3" type="datetime-local" value={until} onChange={(event) => setUntil(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('staff.photo')}
          <input
            type="file"
            accept="image/*"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              const body = new FormData();
              body.append('file', file);
              void staffApi(`/api/products/${product.id}/image`, { method: 'POST', body }).catch((error: unknown) =>
                toast.error(errText(error, t('staff.photo'))),
              );
            }}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{t('common.save')}</Button>
          <Button
            tone="quiet"
            type="button"
            onClick={() => {
              void staffApi(`/api/products/${product.id}`, { method: 'DELETE' }).then(onClose);
            }}
          >
            {t('staff.archive')}
          </Button>
          <Button tone="quiet" type="button" onClick={onClose}>
            {t('common.back')}
          </Button>
        </div>
      </form>
    </div>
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
  return (
    <div className="flex flex-col gap-4">
      <FloorBoard mode="edit" />
      <FloorTables />
    </div>
  );
}

function FloorTables() {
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
      <p className="text-sm text-stone-400">{t('staff.addOnPlan')}</p>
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

type Sponsor = {
  id: number;
  name: string;
  link_url: string | null;
  image_file: string;
  active: number;
  placement?: 'guest' | 'tv' | 'both';
};

export function SponsorsPanel() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['sponsors'],
    queryFn: () => staffApi<{ sponsors: Sponsor[] }>('/api/sponsors'),
  });
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [placement, setPlacement] = useState<'guest' | 'tv' | 'both'>('both');
  return (
    <section className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/sponsors', {
            method: 'POST',
            body: JSON.stringify({ name, linkUrl: link || null, weight: 1, placement }),
          }).then(() => {
            setName('');
            return query.refetch();
          });
        }}
      >
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('staff.name')} value={name} onChange={(event) => setName(event.target.value)} />
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('staff.link')} value={link} onChange={(event) => setLink(event.target.value)} />
        <select className="min-h-12 rounded-xl bg-stone-900 px-3" aria-label={t('staff.placement')} value={placement} onChange={(event) => setPlacement(event.target.value as 'guest' | 'tv' | 'both')}>
          <option value="both">{t('staff.bothPlaces')}</option>
          <option value="guest">{t('staff.phones')}</option>
          <option value="tv">{t('staff.tvs')}</option>
        </select>
        <Button type="submit">{t('staff.create')}</Button>
      </form>
      <ul className="flex flex-col gap-2">
        {(query.data?.sponsors ?? []).map((sponsor) => (
          <li key={sponsor.id} className="flex min-w-0 flex-col gap-2 rounded-xl bg-stone-900 px-3 py-2">
            <span className="truncate">{sponsor.name}</span>
            <div className="flex flex-wrap gap-2">
              <Button
                tone="quiet"
                type="button"
                onClick={() =>
                  void staffApi(`/api/sponsors/${sponsor.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ active: sponsor.active !== 1 }),
                  }).then(() => query.refetch())
                }
              >
                {sponsor.active === 1 ? t('staff.off') : t('staff.on')}
              </Button>
              <select
                className="min-h-12 rounded-xl bg-stone-950 px-3"
                aria-label={t('staff.placement')}
                value={sponsor.placement ?? 'both'}
                onChange={(event) =>
                  void staffApi(`/api/sponsors/${sponsor.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ placement: event.target.value }),
                  }).then(() => query.refetch())
                }
              >
                <option value="both">{t('staff.bothPlaces')}</option>
                <option value="guest">{t('staff.phones')}</option>
                <option value="tv">{t('staff.tvs')}</option>
              </select>
              <label className="inline-flex min-h-12 items-center text-sm">
                {t('staff.photo')}
                <input
                  className="ml-2 max-w-40"
                  type="file"
                  accept="image/*"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    const body = new FormData();
                    body.append('file', file);
                    void staffApi(`/api/sponsors/${sponsor.id}/image`, { method: 'POST', body }).then(() => query.refetch());
                  }}
                />
              </label>
            </div>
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
      <div className="flex flex-wrap gap-3">
        <Button tone="quiet" type="button" onClick={() => void staffDownload(`/api/events/${id}/report.csv.zip`, 'report.csv.zip')}>
          {t('staff.csv')}
        </Button>
        <Button tone="quiet" type="button" onClick={() => void staffDownload(`/api/events/${id}/report.pdf`, 'report.pdf')}>
          {t('staff.pdf')}
        </Button>
      </div>
    </section>
  );
}

export function SettingsPanel() {
  return (
    <section className="flex flex-col gap-4">
      <SettingsForm />
      <StaffAccounts />
    </section>
  );
}

export function StaffAccounts() {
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

type TvDevice = {
  id: string;
  name: string | null;
  code: string;
  screen: string;
  lastSeen: number;
  online: boolean;
  showNames?: boolean;
};

export function PendingGuests({ badge }: { badge?: boolean }) {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['members', 'pending'],
    queryFn: () => staffApi<{ members: { id: string; nickname: string; status: string }[] }>('/api/members?status=pending'),
    refetchInterval: 4000,
  });
  const rows = query.data?.members ?? [];
  return (
    <section className="flex flex-col gap-3">
      <h2 className="flex items-center gap-2 text-lg">
        {t('staff.approvals')}
        {badge || rows.length > 0 ? (
          <span className="rounded-full bg-amber-500 px-2 text-sm text-stone-950">{rows.length}</span>
        ) : null}
      </h2>
      {rows.length === 0 ? <p>{t('staff.empty')}</p> : null}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-900 px-3 py-2">
            <span>{row.nickname}</span>
            <span className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void staffApi(`/api/members/${row.id}/approve`, { method: 'POST', body: '{}' }).then(() => query.refetch())}>
                {t('staff.approve')}
              </Button>
              <Button
                tone="quiet"
                type="button"
                onClick={() => {
                  const nickname = window.prompt(t('staff.name'), row.nickname);
                  if (!nickname) return;
                  void staffApi(`/api/members/${row.id}/approve`, { method: 'POST', body: JSON.stringify({ nickname }) }).then(() => query.refetch());
                }}
              >
                {t('staff.renameApprove')}
              </Button>
              <Button
                tone="quiet"
                type="button"
                onClick={() => void staffApi(`/api/members/${row.id}/deny`, { method: 'POST', body: JSON.stringify({ reason: 'no' }) }).then(() => query.refetch())}
              >
                {t('staff.deny')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BannedNamesPanel() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['banned-names'],
    queryFn: () => staffApi<{ entries: { id: number; kind: string; pattern: string }[] }>('/api/admin/banned-names'),
  });
  const [kind, setKind] = useState<'exact' | 'contains'>('contains');
  const [pattern, setPattern] = useState('');
  const rows = query.data?.entries ?? [];
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg">{t('staff.bannedNames')}</h2>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/admin/banned-names', { method: 'POST', body: JSON.stringify({ kind, pattern }) })
            .then(() => {
              setPattern('');
              return query.refetch();
            })
            .catch((error: unknown) => toast.error(errText(error, t('staff.bannedNames'))));
        }}
      >
        <select className="min-h-12 rounded-xl bg-stone-900 px-3" value={kind} onChange={(event) => setKind(event.target.value as 'exact' | 'contains')}>
          <option value="exact">{t('staff.bannedExact')}</option>
          <option value="contains">{t('staff.bannedContains')}</option>
        </select>
        <input className="min-h-12 min-w-0 flex-1 rounded-xl bg-stone-900 px-3" value={pattern} onChange={(event) => setPattern(event.target.value)} />
        <Button type="submit">{t('staff.create')}</Button>
      </form>
      <div className="flex flex-wrap gap-2">
        <Button
          tone="quiet"
          type="button"
          onClick={() =>
            void staffApi<{ text?: string }>('/api/admin/banned-names/export').then((body) => {
              const text = typeof body === 'string' ? body : JSON.stringify(body);
              void navigator.clipboard.writeText(typeof body === 'string' ? body : String(text));
              toast.success(t('staff.exportList'));
            })
          }
        >
          {t('staff.exportList')}
        </Button>
        <Button
          tone="quiet"
          type="button"
          onClick={() => {
            const text = window.prompt(t('staff.importList'), '');
            if (!text) return;
            void staffApi('/api/admin/banned-names/import', { method: 'POST', body: JSON.stringify({ text }) }).then(() => query.refetch());
          }}
        >
          {t('staff.importList')}
        </Button>
      </div>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-2 rounded-xl bg-stone-900 px-3 py-2">
            <span>
              {row.kind} · {row.pattern}
            </span>
            <Button tone="quiet" type="button" onClick={() => void staffApi(`/api/admin/banned-names/${row.id}`, { method: 'DELETE' }).then(() => query.refetch())}>
              {t('jukebox.remove')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TvsPanel() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['tvs'],
    queryFn: () => staffApi<{ tvs: TvDevice[]; tvUrl: string; castAppId?: string; pairUrl?: string }>('/api/admin/tvs'),
    refetchInterval: 4000,
  });
  const [text, setText] = useState('');
  const [seconds, setSeconds] = useState('20');
  const tvs = query.data?.tvs ?? [];
  const tvUrl = query.data?.tvUrl ?? `${location.origin}/tv`;
  const castAppId = query.data?.castAppId ?? '';
  const [found, setFound] = useState<{ id: string; name: string; type: string; ip: string; source: string; canCastPage: boolean; canPlayAudio: boolean }[]>([]);
  return (
    <section className="flex flex-col gap-4 overflow-x-hidden">
      <p className="break-all text-sm text-amber-100/80">{tvUrl}</p>
      <p className="text-sm text-amber-100/70">{t('staff.pairTvHint')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          tone="quiet"
          onClick={() => {
            void navigator.clipboard.writeText(tvUrl).then(() => toast.success(t('common.copied')));
          }}
        >
          {t('staff.copyTvLink')}
        </Button>
        <Button
          type="button"
          onClick={() =>
            void staffApi<{ tvs: typeof found }>('/api/admin/tvs/discover')
              .then((data) => setFound(data.tvs))
              .catch((error: unknown) => toast.error(errText(error, t('staff.discoverTvs'))))
          }
        >
          {t('staff.discoverTvs')}
        </Button>
      </div>
      {castAppId ? (
        <p className="text-sm">{t('staff.castReady')}</p>
      ) : (
        <p className="text-sm text-amber-100/70">{t('staff.castNeedsId')}</p>
      )}
      {found.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {found.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-900 px-3 py-2">
              <span>
                {row.name} · {row.type} · {row.ip}
              </span>
              {row.canPlayAudio && !row.canCastPage ? (
                <Button
                  tone="quiet"
                  type="button"
                  onClick={() =>
                    void staffApi('/api/admin/tvs/dlna/play', { method: 'POST', body: JSON.stringify({ location: `http://${row.ip}/` }) }).then(() =>
                      toast.success(t('staff.dlnaOnly')),
                    )
                  }
                >
                  {t('staff.playOnTv')}
                </Button>
              ) : null}
              {row.canCastPage && castAppId ? <span className="text-sm">{t('staff.castReady')}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void staffApi('/api/admin/tvs/announce', {
            method: 'POST',
            body: JSON.stringify({ text, durationS: Number(seconds) || 20 }),
          })
            .then(() => {
              setText('');
              toast.success(t('staff.announce'));
            })
            .catch((error: unknown) => toast.error(errText(error, t('staff.announce'))));
        }}
      >
        <input className="min-h-12 rounded-xl bg-stone-900 px-3" placeholder={t('staff.announce')} value={text} onChange={(event) => setText(event.target.value)} />
        <input className="min-h-12 w-28 rounded-xl bg-stone-900 px-3" inputMode="numeric" aria-label={t('staff.duration')} value={seconds} onChange={(event) => setSeconds(event.target.value)} />
        <Button type="submit">{t('staff.sendAnnounce')}</Button>
      </form>
      {tvs.length === 0 ? <p>{t('staff.empty')}</p> : null}
      <ul className="flex flex-col gap-3">
        {tvs.map((tv) => (
          <li key={tv.id} className="flex flex-col gap-2 rounded-xl bg-stone-900 p-3">
            <p className="flex flex-wrap items-center gap-2">
              <span className={`inline-block h-3 w-3 rounded-full ${tv.online ? 'bg-emerald-400' : 'bg-stone-600'}`} />
              <span className="font-medium">{tv.name || `TV ${tv.code}`}</span>
              <span className="text-sm text-stone-400">{tv.online ? t('staff.online') : t('staff.offline')}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['queue', 'staff.screenQueue'],
                  ['menu', 'staff.screenMenu'],
                  ['sponsors', 'staff.screenSponsors'],
                  ['mixed', 'staff.screenMixed'],
                  ['names', 'staff.screenNames'],
                ] as const
              ).map(([screen, key]) => (
                <Button
                  key={screen}
                  tone={tv.screen === screen ? 'accent' : 'quiet'}
                  type="button"
                  onClick={() => void staffApi(`/api/admin/tvs/${tv.id}`, { method: 'PATCH', body: JSON.stringify({ screen }) }).then(() => query.refetch())}
                >
                  {t(key)}
                </Button>
              ))}
            </div>
            <label className="flex min-h-12 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={tv.showNames !== false}
                onChange={(event) =>
                  void staffApi(`/api/admin/tvs/${tv.id}`, { method: 'PATCH', body: JSON.stringify({ showNames: event.target.checked }) }).then(() =>
                    query.refetch(),
                  )
                }
              />
              {t('staff.tvShowNames')}
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                tone="quiet"
                type="button"
                onClick={() => {
                  const name = window.prompt(t('staff.name'), tv.name ?? '');
                  if (name == null) return;
                  void staffApi(`/api/admin/tvs/${tv.id}`, { method: 'PATCH', body: JSON.stringify({ name }) }).then(() => query.refetch());
                }}
              >
                {t('staff.edit')}
              </Button>
              <Button
                tone="quiet"
                type="button"
                onClick={() => void staffApi(`/api/admin/tvs/${tv.id}`, { method: 'DELETE' }).then(() => query.refetch())}
              >
                {t('staff.forgetTv')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
