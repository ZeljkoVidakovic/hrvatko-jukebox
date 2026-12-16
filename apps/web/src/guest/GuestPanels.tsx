import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { absoluteUrl, api, newIdempotencyKey } from '../api';
import { useI18n } from '../i18n';
import { FloorBoard } from '../staff/floor-board';
import { Money } from '../ui/money';

interface MenuProduct {
  id: number;
  name: Record<string, string>;
  effectiveMinor: number;
  available: boolean;
  stockMode: string;
  stockCount: number | null;
  image: string | null;
}
interface MenuPayload {
  currency: string;
  featured: MenuProduct[];
  categories: { id: number; name: Record<string, string>; products: MenuProduct[] }[];
  uncategorised: MenuProduct[];
}

function nameOf(map: Record<string, string>, lang: string): string {
  return map[lang] || map.en || map.hr || Object.values(map)[0] || '';
}

export function MenuOrder() {
  const { t, lang } = useI18n();
  const [menu, setMenu] = useState<MenuPayload | null>(null);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [note, setNote] = useState('');
  useEffect(() => {
    void api<MenuPayload>('/api/menu').then(setMenu).catch(() => undefined);
  }, []);
  if (!menu) return <p>{t('common.loading')}</p>;
  const products = [...menu.featured, ...menu.categories.flatMap((category) => category.products), ...menu.uncategorised];
  const unique = [...new Map(products.map((product) => [product.id, product])).values()];
  const lines = Object.entries(cart)
    .map(([id, qty]) => ({ product: unique.find((item) => item.id === Number(id)), qty }))
    .filter((line) => line.product && line.qty > 0);
  const blocked = lines.some((line) => line.product?.stockMode === 'count' && line.product.stockCount != null && line.qty > line.product.stockCount);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg">{t('bar.menu')}</h2>
      <p className="text-sm text-amber-100/70">{t('bar.order')}</p>
      {menu.featured.length > 0 ? <p className="text-sm text-amber-200">{t('bar.featured')}</p> : null}
      <ul className="flex flex-col gap-2">
        {unique.map((product) => {
          const short = product.stockMode === 'count' && product.stockCount != null && (cart[product.id] ?? 0) > product.stockCount;
          return (
            <li key={product.id} className="flex items-center gap-3 rounded-xl bg-stone-900 px-3 py-2">
              {product.image ? <img alt="" src={absoluteUrl(product.image)} className="h-12 w-12 rounded-lg object-cover" /> : null}
              <div className="min-w-0 flex-1">
                <p className="truncate">{nameOf(product.name, lang)}</p>
                <p className="text-sm text-amber-100/70">
                  <Money minor={product.effectiveMinor} currency={menu.currency} />
                  {product.stockMode === 'count' ? ` · ${t('bar.inStock')} ${product.stockCount ?? 0}` : ''}
                </p>
                {short ? <p className="text-sm text-red-200">{t('errors.stock')}</p> : null}
              </div>
              <button type="button" className="min-h-12 min-w-12 rounded-full bg-amber-500 text-stone-950" onClick={() => setCart((prev) => ({ ...prev, [product.id]: (prev[product.id] ?? 0) + 1 }))}>
                +
              </button>
            </li>
          );
        })}
      </ul>
      <textarea className="min-h-20 rounded-xl bg-stone-900 p-3" placeholder={t('bar.note')} value={note} onChange={(event) => setNote(event.target.value)} />
      <button
        type="button"
        disabled={lines.length === 0 || blocked}
        className="min-h-12 rounded-xl bg-amber-500 font-medium text-stone-950 disabled:opacity-40"
        onClick={() => {
          void api('/api/orders', {
            method: 'POST',
            headers: { 'idempotency-key': newIdempotencyKey() },
            body: JSON.stringify({ note, items: lines.map((line) => ({ productId: line.product!.id, qty: line.qty })) }),
          })
            .then(() => {
              setCart({});
              toast.success(t('bar.sent'));
            })
            .catch((error: unknown) => toast.error(error instanceof Error ? error.message : t('errors.stock')));
        }}
      >
        {t('bar.checkout')}
      </button>
    </section>
  );
}

export function TablePanel() {
  const { t } = useI18n();
  const [tables, setTables] = useState<{ id: number; label: string; free: boolean; status: string }[]>([]);
  const [mine, setMine] = useState<{ sessionId: number; label: string; members: { userId: string; nickname: string; status: string }[]; tabId: number | null; balanceMinor: number } | null>(null);
  const [name, setName] = useState('');
  function reload() {
    void api<{ tables: { id: number; label: string; free: boolean; status: string }[] }>('/api/tables').then((data) => setTables(data.tables));
    void api<typeof mine>('/api/me/table').then(setMine).catch(() => setMine(null));
  }
  useEffect(() => {
    reload();
  }, []);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg">{t('bar.table')}</h2>
      <FloorBoard mode="pick" />
      {mine ? (
        <div className="rounded-xl bg-stone-900 p-3">
          <p>
            {mine.label} · {t('bar.tab')} {mine.tabId != null ? <Money minor={mine.balanceMinor} currency="EUR" /> : null}
          </p>
          <ul className="mt-2 text-sm">
            {mine.members.map((member) => (
              <li key={member.userId} className="flex items-center justify-between gap-2">
                <span>
                  {member.nickname} · {member.status}
                </span>
                {member.status === 'pending' ? (
                  <button
                    type="button"
                    className="min-h-12 rounded-xl bg-amber-500 px-3 text-stone-950"
                    onClick={() =>
                      void api(`/api/tables/${mine.sessionId}/members/${member.userId}`, {
                        method: 'POST',
                        body: JSON.stringify({ action: 'approve' }),
                      }).then(reload)
                    }
                  >
                    {t('bar.host')}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {mine.tabId != null ? (
            <button type="button" className="mt-2 min-h-12 underline" onClick={() => void api(`/api/tabs/${mine.tabId}/request-bill`, { method: 'POST' })}>
              {t('bar.requestBill')}
            </button>
          ) : null}
          <p className="mt-2 text-xs text-stone-400">{t('common.notFiscal')}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {tables.map((table) => (
            <li key={table.id}>
              <button
                type="button"
                className="min-h-12 w-full rounded-xl bg-stone-900 px-3 text-left"
                onClick={() =>
                  void api('/api/tables/open', { method: 'POST', body: JSON.stringify({ tableId: table.id }) })
                    .then(reload)
                    .catch((error: unknown) => toast.error(error instanceof Error ? error.message : t('bar.openTable')))
                }
              >
                {table.label} · {table.free ? t('bar.openTable') : t('bar.joinTable')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void api('/api/tables/adhoc', { method: 'POST', body: JSON.stringify({ name, seats: 4 }) }).then(reload);
        }}
      >
        <input className="min-h-12 flex-1 rounded-xl bg-stone-900 px-3" placeholder={t('bar.openTable')} value={name} onChange={(event) => setName(event.target.value)} />
        <button type="submit" className="min-h-12 rounded-xl bg-amber-500 px-4 text-stone-950">
          {t('bar.openTable')}
        </button>
      </form>
    </section>
  );
}

export function TokenShop() {
  const { t } = useI18n();
  const [price, setPrice] = useState(0);
  const [balance, setBalance] = useState(0);
  const [qty, setQty] = useState(1);
  useEffect(() => {
    void api<{ priceMinor: number }>('/api/tokens/config').then((data) => setPrice(data.priceMinor)).catch(() => undefined);
    void api<{ tokens: number }>('/api/me/tab').then((data) => setBalance(data.tokens)).catch(() => undefined);
  }, []);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg">{t('bar.tokens')}</h2>
      <p>
        {t('bar.balance')} {balance}
      </p>
      <p>
        {t('staff.price')} <Money minor={price * qty} currency="EUR" />
      </p>
      <input className="min-h-12 w-24 rounded-xl bg-stone-900 px-3" inputMode="numeric" value={qty} onChange={(event) => setQty(Number(event.target.value) || 1)} />
      <button
        type="button"
        className="min-h-12 rounded-xl bg-amber-500 text-stone-950"
        onClick={() =>
          void api('/api/tokens/purchase', { method: 'POST', body: JSON.stringify({ qty }) })
            .then(() => toast.success(t('bar.waiting')))
            .catch((error: unknown) => toast.error(error instanceof Error ? error.message : t('bar.tokens')))
        }
      >
        {t('bar.tokens')}
      </button>
    </section>
  );
}

export function HelpPanel() {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [messages, setMessages] = useState<{ id: number; body: string; from_staff: number }[]>([]);
  function load() {
    void api<{ messages?: { id: number; body: string; from_staff: number }[] } | { id: number; body: string; from_staff: number }[]>('/api/thread')
      .then((data) => setMessages(Array.isArray(data) ? data : (data.messages ?? [])))
      .catch(() => undefined);
  }
  useEffect(() => {
    load();
  }, []);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg">{t('bar.help')}</h2>
      <p className="text-sm text-amber-100/70">{t('bluetoothHelp')}</p>
      <p className="text-sm text-amber-100/70">{t('phoneLockedWarn')}</p>
      <p className="text-sm text-amber-100/70">{t('approveGuestsHelp')}</p>
      <p className="text-sm text-amber-100/70">{t('bannedNamesHelp')}</p>
      <p className="text-sm text-amber-100/70">{t('addTvHelp')}</p>
      <p className="text-sm text-amber-100/70">{t('addressHelp')}</p>
      <p className="text-sm text-amber-100/70">{t('howToGetIn')}</p>
      <p className="text-sm text-amber-100/70">{t('importRights')}</p>
      <ul className="flex flex-col gap-2">
        {messages.map((message) => (
          <li key={message.id} className="rounded-xl bg-stone-900 px-3 py-2">
            {message.body}
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void api('/api/messages', { method: 'POST', body: JSON.stringify({ body: text }) }).then(() => {
            setText('');
            load();
          });
        }}
      >
        <input className="min-h-12 flex-1 rounded-xl bg-stone-900 px-3" value={text} onChange={(event) => setText(event.target.value)} placeholder={t('bar.help')} />
        <button type="submit" className="min-h-12 rounded-xl bg-amber-500 px-4 text-stone-950">
          {t('staff.reply')}
        </button>
      </form>
    </section>
  );
}

export function Announcements() {
  const [rows, setRows] = useState<{ id: number; text_i18n: string }[]>([]);
  useEffect(() => {
    void api<{ announcements: { id: number; text_i18n: string }[] }>('/api/announcements')
      .then((data) => setRows(data.announcements))
      .catch(() => undefined);
  }, []);
  if (rows.length === 0) return null;
  return (
    <ul className="mb-4 flex flex-col gap-2">
      {rows.map((row) => (
        <li key={row.id} className="rounded-xl bg-amber-950/70 px-3 py-2 text-sm">
          {labelText(row.text_i18n)}
        </li>
      ))}
    </ul>
  );
}

function labelText(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed.hr || parsed.en || raw;
  } catch {
    return raw;
  }
}

export function SponsorBar() {
  const { t } = useI18n();
  const [rows, setRows] = useState<{ id: number; name: string; image: string | null }[]>([]);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    void api<{ sponsors: { id: number; name: string; image: string | null }[] }>('/api/sponsors/active')
      .then((data) => setRows(data.sponsors))
      .catch(() => undefined);
  }, []);
  if (rows.length === 0) return null;
  const sponsor = rows[0];
  const showImage = Boolean(sponsor?.image) && !broken;
  return (
    <aside className="mt-4 flex items-center gap-3 rounded-2xl border border-amber-200/15 bg-stone-900/80 px-4 py-3">
      {showImage ? (
        <img
          alt=""
          src={absoluteUrl(sponsor!.image!)}
          className="h-12 w-20 rounded-lg object-cover"
          onError={() => setBroken(true)}
        />
      ) : (
        <p className="text-base font-semibold text-amber-50">{sponsor?.name}</p>
      )}
      <p className="text-xs tracking-wide text-amber-100/60 uppercase">{t('bar.sponsor')}</p>
    </aside>
  );
}
