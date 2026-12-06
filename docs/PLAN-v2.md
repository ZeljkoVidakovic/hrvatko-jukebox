# Hrvatko Jukebox v2 — Party & Bar Management (Phases 12–21)

> **Self-contained add-on to `docs/PLAN.md`.** v1 (Phases 0–11) is built: Node 24 + TypeScript (ESM), Fastify 5 + `@fastify/websocket`, SQLite via `better-sqlite3`, React 19 + Vite + Tailwind web UI, Capacitor Android APK, mpv playback, Windows 11 host with Inno installer/tray. v2 turns it from a jukebox into a **party/bar management system**: guest approval, staff roles, paid song tokens, a product menu with table ordering, tabs and checkout, a live floor plan, staff messaging/notifications, sponsors, five languages and a modern UI.
>
> **How to use with Cursor:** save as `docs/PLAN-v2.md` next to `docs/PLAN.md`; add "Appendix A — AGENTS.md additions" (at the end) to the repo's `AGENTS.md`; run phases **12 → 21 in order**, one Cursor Agent chat per phase, using the prompt at the end of each phase. Every prompt starts by telling Cursor to read both plans and **inspect the current code first** — the plan was written without seeing the repo's `internal/phases-10-11.md` or the final v1 code, so where the repo differs from `PLAN.md` the *repo wins*; Cursor must reconcile and note differences in `internal/phase-NN.md`.
>
> **Important legal note (read §2):** this app does **cash/tab tracking only. It is not a payment processor and not a fiscal cash register.** Bars in Croatia must still issue fiscalized receipts from a certified POS.

---

## 0. Decisions at a glance

| Topic | Decision |
|---|---|
| Money | Integers in **minor units** (cents) everywhere; one currency per venue (default **EUR**); prices are **gross** (tax-inclusive), the app never calculates VAT. |
| Ledger | **Append-only**: `charges`, `payments`, `token_ledger` rows are never edited/deleted — only voided (with actor + reason). SQLite triggers enforce it. Balances are always **derived** (sums), never stored counters (same rule as the queue limit in v1). |
| Events | A *party* is an **event** (existing `parties` table is extended, not renamed): own join token, queue, tabs, tables-in-use, report. Venue-level data (products, floor plan, staff, sponsors, settings) persists across events. |
| Roles | `owner` (the existing admin password), `admin`, `waiter` (staff accounts with PINs), `guest`; **table host** is a contextual capability of a guest (§1). |
| Tokens vs. limit | Free slots (`per_user_limit`) and paid tokens are separate: an add uses a free slot if one is free, otherwise spends 1 token (§6). |
| Tables | Floor tables (venue, drawn on the floor plan) and ad-hoc guest tables (party mode). One **table session** per table per event. Table host approves joiners; staff can override. |
| Notifications | One `notifications` table drives toasts, sounds, floor-plan bubbles, the bell list, Windows native toasts (tray via `node-notifier`) and the optional staff Android service. |
| Floor plan | **SVG + pointer events** (no canvas library): crisp, accessible, easy badges, touch-friendly. |
| UI | Tailwind 4 + **shadcn/ui-style** components (Radix primitives copied into the repo), Lucide icons, `sonner` toasts, dark mode, 48 px touch targets, two shells: **Guest app** (mobile) and **Staff console** (tablet/desktop). |
| i18n | `en`, `hr`, `fr`, `de`, `pl`; `en` is the source of truth; CI key check; Intl formatting; per-product translations. |
| Reliability | LAN-only, no CDN assets, idempotency keys on money/order mutations, `synchronous=FULL`, automatic daily DB backups. |
| Reports | End-of-event immutable snapshot → CSV (zip) + PDF (Noto Sans embedded for č ć š đ ž ł ą ę ü ö ß é è ç). |

Library versions seen on 2026-12-05 (always re-check with `npm view` at implementation time): tailwindcss 4.3, lucide-react 1.88, sonner 2.0, zustand 5.1, @tanstack/react-query 5.108, i18next 27 / react-i18next 18, @radix-ui/react-dialog 1.3, papaparse 5.7 / csv-parse 7.0, pdfkit 0.21, archiver 8.0, sharp 0.35, node-notifier 12.1, @capacitor/local-notifications 9.0, @use-gesture/react 10.3, @dnd-kit/core 6.3.

---

## 1. Roles & permission matrix

### 1.1 Roles
| Role | Who | How they sign in |
|---|---|---|
| **Owner** | The venue/host owner (Zeljko). Exactly one (transferable). | The existing admin password from v1 (migrated into an owner `staff` row). |
| **Admin** | Trusted managers. Many. | Staff account: name + **PIN** (6 digits recommended, min 4), created by the owner. |
| **Waiter** | Floor staff. Many. | Staff account: name + PIN, created by owner/admin. |
| **Guest** | Everyone else. | Join via QR + nickname (v1 identity token). In v2 also needs **approval** when `join_approval` is on. |
| **Table host** | A guest who created/opened a table session (or was made host by staff). | Contextual — scoped to that table session only. |

The v1 **Admin** button becomes **Staff login**: pick *Owner* (password) or a staff name (PIN). Staff sessions are bearer tokens like v1 admin sessions (hashed in DB, 12 h sliding, device label shown in "Active sessions").

### 1.2 Matrix (✔ allowed · ◐ configurable · — no)
| Capability | Guest | Table host | Waiter | Admin | Owner |
|---|:-:|:-:|:-:|:-:|:-:|
| Browse/search/add songs (within limits, token rules) | ✔ | ✔ | ✔ (no limit) | ✔ (no limit) | ✔ (no limit) |
| Upload songs (if `allow_guest_uploads`) | ◐ | ◐ | ✔ | ✔ | ✔ |
| Request song tokens | ✔ | ✔ | — | — | — |
| Approve token purchase / record cash for it | — | — | ◐ `waiters_can_approve_tokens` (default ✔) | ✔ | ✔ |
| Grant/revoke tokens manually | — | — | ◐ `waiters_can_grant_tokens` (default —) | ✔ | ✔ |
| Set token price / packs | — | — | — | ✔ | ✔ |
| Remove/skip/reorder queue, radio, outputs, library roots | — | — | ◐ `waiters_control_queue` (default —; skip only if enabled) | ✔ | ✔ |
| Approve/deny **event join** requests | — | — | ✔ | ✔ | ✔ |
| Kick user from event | — | — | ✔ | ✔ | ✔ |
| Ban user (event / venue-wide) | — | — | — | ✔ | ✔ |
| Approve/deny **table join** requests | — | ✔ own table | ✔ any | ✔ | ✔ |
| Create ad-hoc table | ◐ `guest_can_create_tables` | — | ✔ | ✔ | ✔ |
| Place orders (approved table member, or personal tab if allowed) | ✔ | ✔ | ✔ (on behalf of table) | ✔ | ✔ |
| Request bill (checkout) | own personal tab | ✔ table tab | ✔ | ✔ | ✔ |
| Accept / serve / cancel orders | — | — | ✔ | ✔ | ✔ |
| Record payment, close tab | — | — | ✔ | ✔ | ✔ |
| Discount / manual charge | — | — | ◐ `waiter_max_discount_pct` (default 0) | ✔ | ✔ |
| Void order line / charge | — | — | ✔ before order is `served`, own entries only | ✔ | ✔ |
| Void a **payment** | — | — | — | ✔ | ✔ |
| Edit products/categories; import/export | — | — | availability toggle only | ✔ | ✔ |
| Edit floor plan | — | — | view + operate | ✔ | ✔ |
| Messages: send | ✔ | ✔ | — | — | — |
| Messages: read/reply/mark handled | — | — | ✔ | ✔ | ✔ |
| Sponsors/promos manage | — | — | — | ✔ | ✔ |
| Start / end event, see reports | — | — | own cash totals only | ✔ | ✔ |
| Reopen a closed event | — | — | — | — | ✔ |
| Manage waiters | — | — | — | ✔ | ✔ |
| Manage admins, change currency/venue legal info, transfer ownership, purge data | — | — | — | — | ✔ |
| See sponsor banners | ✔ | ✔ | — | — | — |

Implementation: one `permissions.ts` map `capability → minRole` plus per-setting overrides, a Fastify `requireCapability('orders.accept')` hook (never ad-hoc role checks in route handlers), and the **auth matrix test** from v1 extended with a role dimension (anon, guest, table-host, waiter, admin, owner × every route).

---

## 2. Scope, non-goals and the fiscalization note

### In scope
Cash and tab tracking, order management, bill requests, reports. Everything runs on the host PC over the LAN.

### Not in scope (state this in the UI and README)
- **Not a payment processor.** No card processing, no online payments. Staff record that cash/card was received using *their own* card terminal.
- **Not a fiscal cash register / POS.** The app issues **no legally valid receipts**. Bill screens/printouts carry a visible "Not a fiscal receipt — Ovo nije fiskalni račun" notice.
- No stock/inventory accounting beyond an optional simple counter; no VAT calculation; no staff payroll/tips distribution.

### Croatian fiscalization (verified briefly 2026-12-05)
The Croatian Tax Administration (Porezna uprava, page "Računi u krajnjoj potrošnji", updated 7.10.2026) states that **from 1 January 2026 fiscalization of B2C receipts applies to all payment methods** (cash, card, bank transfer…). The receipt must be issued from an **adapted payment device (POS/blagajna) with software supporting fiscalization**; the software sends the fiscal message to the Tax Administration, receives the **JIR**, and the receipt carries JIR, ZKI and a QR code; the taxpayer also needs a digital certificate, registered premises in ePorezna and the prescribed notice in the venue. (Fiscalization 2.0 / e-invoicing for B2B rules were also phased in from 2026.) **Consequence for this app:** staff must still issue the fiscal receipt from their certified POS for every sale — drinks *and* song-token sales if the business is a fiscalization taxpayer. To help reconcile, each payment has an optional **`external_receipt_no`** field (POS receipt number). A purely private, non-commercial house party has different rules, but token sales for money may still have tax implications. **This is not legal or tax advice — Zeljko should confirm with his accountant (knjigovođa) / a licensed POS provider.** A later optional phase could export orders to a POS (CSV/webhook); building a certified fiscal register is explicitly out of scope.

### GDPR basics (EU)
Nicknames, messages and order history are personal data. Add a one-line privacy notice on the join screen, a retention setting (default: delete message bodies and guest nicknames from events older than 90 days, keep anonymised totals), and an owner action "erase user data". Report exports contain nicknames only.

---

## 3. Concepts & lifecycle

```mermaid
flowchart LR
  V[Venue settings\nname, currency, languages,\nproducts, floor plan, staff, sponsors] --> E
  E[Event = party\nname, mode, join token,\nsettings snapshot] --> M[Members\npending / approved / kicked / banned]
  E --> Q[Queue + token ledger]
  E --> TS[Table sessions\nhost + members]
  TS --> TAB[Tab\ncharges - payments]
  M --> PTAB[Personal tab\n(no table)]
  Q -- paid tokens --> TAB
  TAB --> R[Event report snapshot\nCSV / PDF]
```

- **Event modes** (`parties.mode`): `jukebox` (v1 behaviour), `bar` (ordering, no queue UI for guests unless enabled), `both`. Modules can be toggled per event: `module_jukebox`, `module_ordering`, `module_tokens`, `module_sponsors`.
- **Event lifecycle:** `draft` → `active` → `closing` (no new orders/joins; settling tabs) → `closed` (report snapshot written, ledgers locked). Only one `active` event at a time. Owner can reopen within 24 h (audited).
- **Tab:** the bill. Kinds: `table` (shared by the table's members) or `person` (a guest without a table). Created lazily with the first charge. Balance = Σ non-void charges − Σ non-void payments. Status `open → bill_requested → paid → closed` (+ `void`, `written_off`).
- **Charge kinds:** `order`, `tokens`, `manual`, `discount` (negative), `tip`. **Payment methods:** `cash`, `card`, `other` (informational; the app never touches money).

---

## 4. UI design system & screens

### 4.1 Principles
Easy first, modern second: one primary action per screen, big touch targets (≥ 48 px primary / 44 px minimum), plain language, instant feedback, never lose a cart on reconnect, works one-handed on a phone, works in a dark bar.

### 4.2 Stack & tokens
- **Tailwind 4** + **shadcn/ui-style components** (Radix primitives, `class-variance-authority`, `tailwind-merge`) living in `apps/web/src/ui/` — Button, Input, Select, Dialog, Sheet (bottom sheet on mobile), Drawer, Tabs, Badge, Card, Toast (`sonner`), Switch, Checkbox, RadioGroup, Skeleton, EmptyState, Stepper (+/−), Money, DataTable, Combobox. Icons: `lucide-react`.
- **Design tokens as CSS variables** (`--bg --surface --text --muted --primary --accent --success --warning --danger --ring --radius`), light + **dark** (follows `prefers-color-scheme`, manual toggle, stored per device). Venue **accent colour** setting overrides `--primary` (contrast-checked: reject colours failing WCAG AA vs. white/black text).
- Typography: Inter (self-hosted woff2, **no CDN** — LAN may have no internet), scale 14/16/18/24/32; tabular numbers for money. Radius 12–16 px; soft shadows; 8-pt spacing grid; motion ≤ 200 ms, respects `prefers-reduced-motion`.
- **Accessibility:** WCAG 2.2 AA contrast; visible focus ring; status never by colour alone (icon + text); `aria-live="polite"` region for toasts; dialogs trap focus; all controls labelled; `<html lang>` follows UI language; zoom to 200 % without breaking.
- **Money component** `<Money minor={1250}/>` → locale-correct (`12,50 €` hr/de/fr/pl-ish formats via `Intl.NumberFormat` with the venue currency). Never format money by hand.

### 4.3 Two app shells
| | **Guest app** (phone, portrait) | **Staff console** (tablet/desktop, also usable on phone) |
|---|---|---|
| Nav | Bottom tab bar: **Music · Menu · Table · Help · Me** (tabs shown by enabled modules) | Left rail (icons+labels, collapses to icons): **Floor · Orders · Bills · Inbox · Approvals · Jukebox · Products · Reports · Settings**; top bar: venue/event name, language, dark mode, 🔔 bell, staff name |
| Bottom | Sponsor banner strip (hidden for staff, hidden on checkout/bill/keyboard-open) | Status strip: output device, now playing, connection dot |
| Entry | `/` (guest) | `/staff` (login), also from `/host` on the PC |

### 4.4 Key screens (wireframe level)
```
GUEST — Menu (ordering)                       GUEST — Table
┌──────────────────────────────┐              ┌──────────────────────────────┐
│ ⭐ Featured                   │              │ Table 7 · Ana (host)         │
│ [img] Happy-hour Pivo 0,5  ➕ │              │ Members: Ana ✓  Marko ✓  Iva ⏳ │
│ [img] Špricer              ➕ │              │  (host sees: [Approve][Deny])│
│ ─ Drinks ▾  Food  Snacks     │              │ Tab: 23,40 €  (3 orders)     │
│ Pivo 0,5 l        3,50 € ➖1➕│              │ ▸ Pivo ×2 (Marko)    7,00    │
│ Coca-Cola         3,00 €  ➕  │              │ ▸ Pomfrit (Ana)      4,50    │
│ ────────────────────────────  │              │ [ Request bill ]  (primary)  │
│ 🛒 2 items · 6,50 €  [Order]  │              │ Not a fiscal receipt notice  │
│ ▭▭ Sponsor banner ▭▭ Ad       │              │ ▭▭ Sponsor banner ▭▭         │
└──────────────────────────────┘              └──────────────────────────────┘

GUEST — Music                                 GUEST — Waiting for approval
┌──────────────────────────────┐              ┌──────────────────────────────┐
│ Now playing ▮▮ …progress     │              │  ⏳ Waiting for the host…     │
│ Your songs: 1/1 free · 🪙 2   │              │  "Ana, we'll let you in as   │
│ [ Browse | Folders | Upload ]│              │   soon as staff approves."   │
│ Song row  [ + Add ] / [ 🪙 Add ]│            │  [Cancel request]            │
│ At limit → "Buy a song token" │              └──────────────────────────────┘
└──────────────────────────────┘

STAFF — Floor plan (live)                     STAFF — Orders board
┌───────────────────────────────────────────┐ ┌─────────────────────────────────────────┐
│ Zone: Terrace ▾   [Edit plan]   🔔 3      │ │ NEW (3)        ACCEPTED (2)   SERVED     │
│  ┌──T1──┐ 🔴2   ◯T2◯ 🧾   ┌─T3─┐          │ │ ┌ T7 · 12:04 ┐  ┌ T2 · 12:01 ┐         │
│  │ 23,40│ new   32,00     │free│          │ │ │ 2× Pivo    │  │ 1× Burger  │         │
│  └──────┘ orders  bill💬   └────┘          │ │ │ Ana        │  │ [Serve]    │         │
│ Legend: free · occupied · new order · bill │ │ │ [Accept]   │  └────────────┘         │
│ Tap a table → drawer: orders, tab, members,│ └─────────────────────────────────────────┘
│ messages, [Record payment] [Close tab]     │
└───────────────────────────────────────────┘
STAFF — Bills: list of tabs with status chips (Open / Bill requested / Paid), amount due, table, "Collect payment" → sheet: amount, method (Cash / Card / Other), received, external POS receipt no., tip, [Confirm]
STAFF — Inbox: left = threads (table, last message, unread dot, quick filters Unhandled/All), right = conversation + [Mark handled] + canned replies
STAFF — Approvals: tabs Event join · Table join · Token purchases; swipe/buttons Approve · Deny · Approve all
STAFF — Products: table + side editor, i18n name tabs (EN/HR/FR/DE/PL), image upload, availability switch, featured star, Import/Export buttons
STAFF — Reports: event list → event report (totals, per table, per person owes/paid, products, tokens, sponsors) + [Export CSV] [Export PDF]
STAFF — Settings: Venue (name, logo, currency, languages, accent), Event defaults, Tokens, Limits & sources, Staff accounts, Sponsors, Notifications, Backup
```
Error/empty states are designed, not default: friendly illustration/icon, one sentence, one action ("No products yet — Import a list or add one").

### 4.5 Notifications UX (staff)
Toast + soft chime + bell badge; **floor-plan bubbles** by type (🛒 new order, 🧾 bill requested, 💬 message, 🙋 join request, 🪙 token request, 🔔 call waiter); newest-first notification drawer; "acknowledge" clears the bubble; per-device sound toggle + volume; sound unlocks after the first click ("Enable alerts" banner on first open — browsers block autoplay audio).

---

## 5. Internationalisation (en · hr · fr · de · pl)

- **Files:** `apps/web/src/i18n/locales/{en,hr,fr,de,pl}/{common,jukebox,staff,bar,errors,reports}.json`. `en` is the source of truth; `hr` is reviewed by Zeljko; fr/de/pl are AI-drafted and **must be reviewed by native speakers** before public use (flag in README).
- **Rules:** keys are semantic (`bar.cart.order_button`), no concatenated sentences, **ICU-style named placeholders** (`{{count}}`, `{{table}}`), plurals via i18next plural suffixes (`_one,_few,_many,_other` — Polish needs all four, Croatian `one/few/other`, French/German `one/other`, French `many` for large numbers handled by Intl), no text in images, longer-string safe layouts (German is ~30 % longer).
- **Server returns error codes, never prose** (`LIMIT_REACHED`, `TABLE_FULL`); the client maps codes → `errors.json`. Notifications carry structured payloads; text is composed client-side in the *viewer's* language (staff may use Croatian while a guest uses Polish).
- **Per-content translations:** products, categories, promo labels, token pack names, sponsors' alt text store `*_i18n` JSON `{en,hr,fr,de,pl}`. Fallback chain: user locale → venue default → `en` → first non-empty.
- **Language selection:** guests: auto from `navigator.language` (matching one of five) else venue default; switch in **Me**; stored per device. Staff: per device. Venue default language + currency set by admin (currency list from `Intl.supportedValuesOf('currency')`, default EUR).
- **Formatting:** `Intl.NumberFormat`/`DateTimeFormat`/`RelativeTimeFormat` everywhere (money, dates, times); no manual formatting. Reports/CSV/PDF use the **venue report locale** (setting); CSV numbers always use `.` decimals and ISO dates (machine-readable) plus a human-formatted PDF.
- **PDF fonts:** embed Noto Sans (OFL) TTF so č ć š đ ž ł ą ę ś ź ż ü ö ä ß é è ê ç render correctly.
- **CI:** `pnpm i18n:check` fails on missing keys, unused keys, placeholder mismatches between locales, and plural forms missing for a locale.
- v1 already added i18n in Phase 11 (en/hr). **Phase 12 must inspect that implementation and extend it** (keep its library); Phase 20 completes fr/de/pl and QA.

---

## 6. Song tokens, the queue limit and the money rules

### 6.1 Precise token ⇄ limit semantics (replaces nothing in v1; extends §6 of PLAN.md)
Definitions (per user, per active event):
- **Free slots** `F` = `per_user_limit` (v1). `null` = unlimited → tokens are irrelevant and the purchase UI is hidden. `0` = no free adds.
- **Free usage** `U` = count of the user's items with `status='queued'`, `paid_token=0`, `added_by_admin=0` (v1 rule: the playing song doesn't count; slot returns when the song **starts**).
- **Token balance** `B` = `SUM(delta)` of the user's `token_ledger` rows in this event. Never stored.

`addToQueue` (extends v1 §6.2, still one `BEGIN IMMEDIATE` transaction):
```
if staff: add unlimited (paid_token=0, added_by_admin=1)
else:
  if source/ban/mode checks fail -> as v1
  if F is null or U < F:            add as FREE item (paid_token=0)
  elif B >= 1 and module_tokens:    insert token_ledger(delta=-1, reason='spend', ref=queue_item) ; add item with paid_token=1
  else: 409 LIMIT_REACHED {limit:F, used:U, tokenBalance:B, canBuyTokens: module_tokens && token_price>0}
  also: pending paid items per user <= max_paid_pending_per_user (default 5) else 409 PAID_PENDING_LIMIT
```
- **A paid item does not use a free slot**, and a free slot is always used first, so the user never wastes a token while a free slot is open.
- **Refunds:** admin/staff *removes a queued paid item* → `+1 refund` ledger row. Track missing/mpv error before it plays → `+1 refund`. Admin *skips the playing* paid item → **no refund** (it was played/started). Event closes with unspent tokens → `unspent_tokens_at_end`: `expire` (default; shown in report), `refund_to_tab` (credit as negative charge on the person's tab) or `carry_over` (venue-level balance, optional later).
- **Priority:** setting `paid_priority`: `none` (default, FIFO/fair as v1) or `bump` (paid items sort after earlier paid items but before free items). With `bump`, `fair` mode is applied *within* each group.
- **Price:** `token_price_minor` (venue default, snapshotted into `parties.token_price_minor` at event start so mid-event price edits don't change earlier purchases); optional **packs** (`token_packs`: e.g., 1 / 5 / 10 tokens, own price). A purchase stores `unit_price_minor` and `total_minor` snapshots.
- **Purchase flow:** guest taps *Buy tokens* → picks pack/qty → `POST /api/tokens/purchases` → status `requested`, guest sees "Pay 3,00 € to staff" + request code (e.g., `T-4821`). Staff (Approvals → Token purchases + notification) chooses:
  1. **Approve — cash received:** creates `charge(kind='tokens')` on the guest's tab + `payment(method='cash')` for the same amount + `token_ledger +N` — all in one transaction.
  2. **Approve — add to tab:** charge on the guest's table/personal tab, tokens granted now, paid later with the tab (appears in "owes").
  3. **Approve — pay later (IOU):** same as 2 on a *personal* tab for guests without a table.
  4. **Reject** (reason) — nothing granted. A guest may cancel while `requested`.
  Anti-abuse: max 3 open requests per user; request expires after 30 min (`expired`), tokens only exist after approval.
- **Manual grant** (admin): `token_ledger +N reason='grant'` (free gift) or `'adjust'` (negative) with required note; shown in audit and report as "gifted".

### 6.2 Money rules
- Minor units integer; `qty × unit_price_minor` exact; percentage discounts rounded **half-up to the minor unit** and shown as a separate negative `discount` charge (never silently altering prices).
- Currency fixed once the venue has any ledger rows (owner can change only when no money rows exist); never mix currencies.
- All prices come from the server; the client sends product ids + quantities only. Order lines **snapshot** name and price at order time (menu edits never rewrite history).
- Voids: set `voided_at, voided_by, void_reason`; ledger triggers block `UPDATE` of any other column and any `DELETE`. Payment voids are admin/owner only and create a notification + audit row.
- **Audit:** every money action (charge, discount, void, payment, token grant/adjust, token price change, write-off, event close/reopen) writes `audit_log(actor_type, actor_id, action, detail JSON before/after)`. Optional tamper evidence: `prev_hash` chain on `payments`/`charges` (sha256 of previous row hash + row JSON) with a "Verify ledger" button in Settings.
- **Idempotency:** `Idempotency-Key` header (client-generated UUID) required on `POST` order, token purchase, payment, void, bill request; server stores `(key, actor, route, response)` for 24 h and replays the response on duplicates (flaky Wi-Fi double taps).
- **Cash tracking only:** "received" means staff confirms they physically got the money; the app never initiates any payment.

---

## 7. Cross-cutting engineering rules

- **Migrations:** numbered SQL files continuing v1's runner (`0xxx_*.sql`), each phase adds its own; every migration has an upgrade test that loads a **v1 DB fixture** (with a running party, queue items, uploads, radio data) and asserts data survives. Never edit old migrations.
- **Services (host):** `StaffService`, `MembershipService`, `EventService`, `TokenService`, `LedgerService` (tabs/charges/payments), `CatalogService`, `OrderService`, `TableService`, `FloorPlanService`, `MessageService`, `NotificationService`, `SponsorService`, `ReportService`, `BackupService`. Each owns its tables; cross-service calls go through the service API; money writes only through `LedgerService`.
- **WebSocket:** extend the v1 `/ws`; role-filtered channels: `guest:<userId>`, `table:<tableSessionId>`, `staff`, `admin`. A client only receives events it may see (tested). Each domain event has a `rev` or `updatedAt` for resync; on reconnect the client re-fetches snapshots.
- **Rate limits (in-memory token buckets):** join requests 5/min/IP; orders 5/min/user; messages 6/min/user; token requests 3 open/user; staff PIN login 5 failures/5 min per staff and per IP (then 5-min lockout, audited); product import 3/min.
- **Reliability (LAN-only):** no CDN assets or Google fonts; the only internet users are radio, sponsor links and the optional update check. SQLite `PRAGMA synchronous=FULL` + WAL (money safety). **BackupService:** daily and on event close, `VACUUM INTO 'backups/hrvatko-jukebox-YYYYMMDD-HHmm.db'`, keep last 14 + all event-close backups, restore documented in README; "Backup now" button; warn if free disk < 2 GB. README recommends a UPS and the Windows "never sleep" power plan, plus a **paper fallback** if the PC dies mid-night.
- **Performance targets:** 150 concurrent guests, 20 staff; order list queries paginated; floor-plan live view uses incremental WS patches, not full reloads.
- **Testing layers (as v1):** vitest unit + integration (Fastify `inject`, in-memory SQLite, fake-mpv), Playwright E2E with multiple browser contexts (guest A, guest B, waiter, admin), role matrix test, migration upgrade tests, i18n check, accessibility smoke (`@axe-core/playwright`) on main screens, load script (k6 or node) for 100 virtual guests ordering.

---

## 8. Phase overview

| # | Phase | Delivers | Depends on |
|---|---|---|---|
| 12 | Roles, staff accounts, join approval, kick/ban, source limits (+ UI foundation) | `staff`, PIN login, matrix enforcement, approvals, kick/ban, folder allowlist, design system + app shells | v1 |
| 13 | Events & venue settings | Event lifecycle, venue name/logo/currency/language, history, start/close wizard | 12 |
| 14 | Song tokens & cash ledger | Token price/packs, purchases + approval, tabs/charges/payments core, free-vs-paid queue rule, "who owes" report v1 | 12, 13 |
| 15 | Products & import/export | Catalog, categories, images, featured/promo fields, CSV/JSON/ZIP import-export with validation, guest menu API | 13 |
| 16 | Tables, ordering & checkout | Tables, table sessions + host approval, cart/orders, order board, bill request, payment, close tab, notifications core | 14, 15 |
| 17 | Floor plan | Editor (SVG), zones, live view with badges/bubbles, table QR PDF | 16 |
| 18 | Messaging & notifications | Staff inbox, quick calls, announcements, sounds, Windows native toasts, escalation, optional staff Android service | 16, 17 |
| 19 | Sponsors & promos | Sponsor manager, rotating banner, stats, scheduled promos/happy hour | 15 |
| 20 | Languages & UI polish | fr/de/pl complete, formatting audit, a11y, dark mode, onboarding, visual tests | all |
| 21 | Reports, hardening & release | Full event report CSV/PDF, backups, retention/GDPR, upgrade tests, installer update, staff guide | all |

*In the phase sections below, references like `§12.1` mean "section 12.1 of Phase 12"; `§6` and `§1`–`§7` mean the numbered sections of this file.*

**Definition of done for every phase:** migration + upgrade test from a v1 DB fixture; role/auth matrix test updated; i18n keys added for `en` + `hr` (other languages filled in Phase 20, but keys must exist in `en` and fall back gracefully); `pnpm lint && pnpm typecheck && pnpm test` green; short `internal/phase-NN.md` note (what changed, deviations from this plan, manual test steps); README/staff-guide snippet updated.

---

## Phase 12 — Roles, staff accounts, join approval, kick/ban, source limits (+ UI foundation)

### Goal
Everyone can sign in with the right powers; admins/waiters approve who gets into the party; users can be removed; the admin can restrict where guests get music.

### 12.0 UI foundation (first step of this phase)
Create `apps/web/src/ui/` (shadcn-style components, §4.2), design tokens + dark mode, two shells (`GuestShell`, `StaffShell`) with routing (`/` guest, `/staff/*` staff), the `<Money/>` component (currency from the venue settings; default EUR until Phase 13), toast system, and Playwright smoke tests. Port existing v1 screens into the new shells without changing behaviour.

### 12.1 Data model (new migration `…_roles_membership_sources.sql`)
```sql
CREATE TABLE staff (
  id TEXT PRIMARY KEY,                      -- uuid
  display_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('owner','admin','waiter')),
  secret_hash TEXT NOT NULL,                -- owner: password; admin/waiter: PIN (scrypt$N$r$p$salt$hash, same format as v1)
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until INTEGER,
  last_login_at INTEGER, created_by TEXT, created_at INTEGER NOT NULL);
-- exactly one active owner (partial unique index: CREATE UNIQUE INDEX one_owner ON staff(role) WHERE role='owner' AND active=1)

CREATE TABLE staff_sessions (                -- replaces admin_sessions
  token_hash TEXT PRIMARY KEY, staff_id TEXT NOT NULL REFERENCES staff(id),
  device_label TEXT, user_agent TEXT, last_ip TEXT,
  created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);

CREATE TABLE party_members (                 -- membership of a user in an event
  party_id TEXT NOT NULL REFERENCES parties(id), user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','kicked','banned')),
  requested_at INTEGER NOT NULL, decided_at INTEGER, decided_by TEXT REFERENCES staff(id), reason TEXT,
  deny_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (party_id, user_id));
ALTER TABLE users ADD COLUMN banned_until INTEGER;      -- venue-wide ban (NULL = none; 9999999999999 = permanent)
ALTER TABLE users ADD COLUMN ban_reason TEXT;
ALTER TABLE users ADD COLUMN messaging_blocked INTEGER NOT NULL DEFAULT 0;

CREATE TABLE library_allowlist (             -- folders guests may browse/queue from when source_mode='allowlist'
  id INTEGER PRIMARY KEY, root_id INTEGER NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
  rel_dir TEXT NOT NULL DEFAULT '',          -- '' = whole root; otherwise folder path relative to root (prefix match on path boundaries)
  created_at INTEGER NOT NULL, UNIQUE(root_id, rel_dir));
```
Data migration: (1) create the **owner** staff row from `settings.admin_password_hash` (display name "Owner"), delete that setting, drop old admin sessions (everyone re-logs in once); (2) existing users with `banned=1` → `banned_until=permanent`; (3) existing users of the active party → `party_members(status='approved')`.
New settings: `join_approval` (`off`|`on`, default `off`), `auto_approve_returning_minutes` (default 0 = off; e.g. 240: a user approved in this event and reconnecting with the same token is not re-asked), `source_mode` (`all`|`allowlist`), `allow_guest_uploads` (existing), `waiters_can_approve_tokens` (true), `waiters_can_grant_tokens` (false), `waiters_control_queue` (false), `waiter_max_discount_pct` (0), `kick_removes_queue` (true).

### 12.2 Behaviour
- **Staff login:** `POST /api/staff/login {staffId, secret}` → `{token, staff:{id,name,role}}`. PIN rules: 4–8 digits (UI recommends 6; blocks `0000`, `1234`, repeated digits); owner password min 8 (v1 rule). Lockout: 5 failures → 5 min (per staff **and** per IP), audited. The v1 `POST /api/admin/login {password}` remains as a deprecated alias that logs in the **owner** (so v1 clients/APK keep working until updated).
- **Capability hooks:** replace `requireAdmin` with `requireCapability(cap)` (§1.2) on every `/api/admin/*` and `/api/staff/*` route. `/api/admin/*` = admin+owner; `/api/staff/*` = waiter+. Owner-only: staff admin management, currency, purge.
- **Event join approval:** if `join_approval='on'`, `POST /api/join` returns `{userToken, status:'pending'}`. A pending/denied/kicked/banned user may only call `GET /api/join-status`, `GET /api/me`, `POST /api/join/cancel` and connect to `/ws` (which only delivers `membership.updated`); everything else → `403 NOT_APPROVED`. Denied users may re-request after 2 min, max 3 times (`deny_count`), then staff must explicitly approve. Pending queue is capped (default 50; oldest auto-denied with `reason='queue_full'`), and staff can **pause join requests** (`join_locked` from v1).
- **Kick:** membership → `kicked`; WS `membership.updated` ejects the client to a "You were removed from the party" screen; their `queued` items are removed if `kick_removes_queue` (slots irrelevant since they are gone); *they can ask to join again* (status goes `pending`). Guard added in Phase 16: kicking someone with an open unpaid tab requires confirmation.
- **Ban:** membership → `banned` for this event, plus optional **venue-wide** `banned_until` (duration picker: 1 h / tonight / 7 d / permanent) with reason. Banned users get `403 BANNED` at join. Honest limitation (document): identity is a device token, so a banned person can rejoin with a new browser profile; mitigations are approval mode + staff vigilance + nickname display.
- **Source limits:**
  - `allow_guest_uploads` (v1) is now surfaced as a clear toggle in **Settings → Limits & sources**; when off, the Upload tab disappears and `POST /api/uploads` → `403 UPLOADS_DISABLED` (staff can always upload).
  - `source_mode='allowlist'`: guests can only **browse, search and add** tracks inside allowlisted folders. Match: `track.root_id = entry.root_id AND (entry.rel_dir = '' OR track.rel_dir = entry.rel_dir OR track.rel_dir LIKE entry.rel_dir || '\%' ESCAPE '\')` (path-boundary safe). Uploaded tracks are always allowed for their own uploader; for others they follow the allowlist (add the Uploads root/folders to share them).
  - Enforced **server-side** in: `/api/library/search|tracks|folders|artists|albums`, `POST /api/queue` (`403 SOURCE_NOT_ALLOWED`), and the stream route (guests may only stream the currently playing/queued track). The guest folder tree shows only allowed folders (plus their ancestors as non-selectable breadcrumbs). Staff are never filtered.
  - Admin UI: folder tree with tri-state checkboxes, "Allow all" / "Allow only selected" switch, live preview "Guests can see N tracks".

### 12.3 API
| Method & path | Role | Purpose |
|---|---|---|
| `POST /api/staff/login` · `POST /api/staff/logout` · `GET /api/staff/me` | public / staff | sign in/out, profile |
| `GET|POST /api/admin/staff` · `PATCH /api/admin/staff/:id {displayName, role, active}` · `POST /api/admin/staff/:id/reset-secret` | admin+ (admins manageable by owner only) | staff accounts |
| `GET /api/admin/staff/sessions` · `DELETE /api/admin/staff/sessions/:id` | admin+ | active sessions |
| `GET /api/join-status` · `POST /api/join/cancel` | pending guest | waiting screen |
| `GET /api/staff/members?status=&q=` | waiter+ | list members (nickname, status, last seen, queued songs; later tab balance) |
| `POST /api/staff/members/:userId/approve|deny|kick` `{reason?}` · `POST /api/staff/members/approve-all` | waiter+ | decisions |
| `POST /api/admin/members/:userId/ban|unban` `{reason, until?, venueWide?}` | admin+ | bans |
| `PUT /api/admin/users/:userId/message-block` | admin+ | (used in Phase 18) |
| `GET|PUT /api/admin/sources {mode, allowGuestUploads, allowlist:[{rootId, relDir}]}` | admin+ | source limits |
| `PATCH /api/admin/settings` | admin+ | `join_approval`, `auto_approve_returning_minutes`, waiter flags |
WS: `membership.updated {status, reason?}` (to that user) · `approvals.updated {eventJoinPending}` (staff) · `members.updated` (staff) · `settings.updated` carries `sourceMode`, `allowGuestUploads`, `joinApproval`.

### 12.4 UI
Staff login screen (name picker + PIN pad, owner password); Staff shell with Approvals (Event join: cards with nickname, time waiting, [Approve][Deny], bulk approve) and Members (search, status chips, row menu Kick/Ban/Message later); Settings → Staff accounts (create waiter/admin, reset PIN, deactivate, session list); Settings → Limits & sources (folder tree, uploads toggle, join approval toggle); Guest: waiting screen, denied/removed/banned screens.

### 12.5 Tests
Role matrix across **all existing + new routes** (anon/guest/pending/kicked/waiter/admin/owner); PIN lockout; owner migration keeps the old password working; pending user blocked everywhere except allowed routes; deny retry limits; kick removes queue + ejects WS; ban at join; allowlist: boundary cases (`Rock` vs `Rock2`, root-level `''`, uploads), search/browse/add/stream all filtered, staff unaffected; uploads toggle; v1-DB upgrade test.

### 12.6 Acceptance
Owner creates a waiter with a PIN; with approval on, a phone joins and waits, the waiter approves from the staff console and the phone enters instantly; the admin kicks and bans it; with allowlist set to one folder, a guest sees and can queue only that folder.

### Cursor prompt — Phase 12
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
First inspect the repo (apps/host, apps/web, packages/shared, internal/phases-10-11.md) and list differences from PLAN.md in internal/phase-12.md; the repo wins where they differ.
Implement PHASE 12 of PLAN-v2.md exactly as §12 describes:
0) UI foundation: apps/web/src/ui (shadcn-style components on Tailwind 4 + Radix + lucide-react + sonner), design tokens with dark mode, GuestShell and StaffShell with routes (/ and /staff/*), Money component, Inter self-hosted, move existing screens into the shells without behaviour changes. Extend (don't replace) the existing i18n from Phase 11.
1) Migration + data migration from §12.1 (owner from the old admin password, party_members for existing users, ban migration).
2) StaffService/MembershipService, capability map (permissions.ts) and requireCapability hook replacing requireAdmin everywhere; keep POST /api/admin/login as a deprecated owner-login alias.
3) Join approval, kick, ban, deny-retry rules, pending-user route restrictions, WS membership.updated, approvals.updated.
4) Source limits: allowlist table + server-side enforcement in search/browse/queue/stream and the uploads toggle, with the path-boundary matching rule.
5) Staff UI: login, approvals, members, staff accounts, limits & sources tree; guest waiting/removed/banned screens.
6) Tests per §12.5 including the role matrix over every route and a v1-DB upgrade fixture. Update AGENTS.md with the rules from the appendix 'A. AGENTS.md additions' of PLAN-v2.md.
Do not implement anything from Phase 13+. Finish with lint/typecheck/test green and manual test steps.
```

---

## Phase 13 — Events & venue settings

### Goal
A party becomes an **event** with its own name, modules, settings snapshot and history; the venue has a name, logo, currency and language.

### 13.1 Data model
```sql
ALTER TABLE parties ADD COLUMN name TEXT;                          -- event/party name shown to guests
ALTER TABLE parties ADD COLUMN mode TEXT NOT NULL DEFAULT 'jukebox' CHECK(mode IN ('jukebox','bar','both'));
ALTER TABLE parties ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'active' CHECK(lifecycle IN ('draft','active','closing','closed'));
ALTER TABLE parties ADD COLUMN modules TEXT NOT NULL DEFAULT '{"jukebox":true,"ordering":false,"tokens":false,"sponsors":false}'; -- JSON
ALTER TABLE parties ADD COLUMN settings_snapshot TEXT;             -- JSON copy of event-scoped settings at start (limit, token price, approval, currency…)
ALTER TABLE parties ADD COLUMN started_at INTEGER; ALTER TABLE parties ADD COLUMN closed_at INTEGER;
ALTER TABLE parties ADD COLUMN notes TEXT;
```
(`parties.status` from v1 is migrated: `active`→`lifecycle='active'`, `ended`→`closed`; keep the column until v3.) Venue settings (k/v): `venue_name`, `venue_logo_file`, `currency` (ISO 4217, default `EUR`), `default_locale` (default `hr`), `report_locale`, `accent_color`, `timezone` (default from OS), `base_url_override` (used for printed QRs), `languages_enabled` (subset of the five).
Data migration: the running v1 party becomes an `active` event named from `venue_name || 'Party'`, `mode='jukebox'`.

### 13.2 Behaviour
- Exactly **one** non-closed event at a time. **Start event** wizard: name, mode (Jukebox party / Bar service / Both → pre-ticks modules and defaults: bar mode turns on `join_approval`, `orders_require_accept`, `table_open_requires_staff`), optionally *copy settings from a previous event*; creates a new `join_token` (old QR dies) and snapshots event settings so later venue-default edits don't alter a running event.
- **Closing:** `begin-closing` (no new joins/orders/token requests; settle tabs) → `close`. A **close-check registry** lets each module register blockers: open tabs with balance (Phase 14/16), pending token purchases, bill requests. Admin can force-close with a reason (audited); remaining balances are recorded as `written_off`/`unpaid` in the report. Closing writes the report snapshot (Phase 14 onwards), backs up the DB, ends the queue (v1 "end party" behaviour), and locks ledgers. **Reopen** (owner, within 24 h): lifecycle back to `active`, audited.
- Guests always see the **current** event; past events are admin-only (history list with totals).
- Currency is editable by the owner only while the venue has **no ledger rows** (guard function `hasMoneyRows()`).

### 13.3 API
`GET /api/venue` (public: name, logo url, currency, locale defaults, accent, enabled languages) · `GET /api/events/current` (public: event name, mode, modules, lifecycle) · `GET|PUT /api/admin/venue` · `POST /api/admin/venue/logo` (image ≤ 1 MB; sharp → 512 px webp) · `GET /api/admin/events?limit=` · `POST /api/admin/events {name, mode, modules?, copyFromEventId?}` · `POST /api/admin/events/:id/start|begin-closing|close {force?, reason?}` · `POST /api/owner/events/:id/reopen` · `PATCH /api/admin/events/:id {name, notes, modules}`.
WS: `event.updated {id, name, mode, modules, lifecycle}` to everyone; `venue.updated`.

### 13.4 UI
First-run wizard gains Venue step (name, logo, currency, languages, accent). Staff → **Events**: current event card (name, mode, modules, started, guests, [Begin closing][Close event]) and history table (date, name, mode, revenue later). Start-event wizard (3 steps). Close dialog with checklist and force-close. Guest header shows venue logo + event name. Guest bottom tabs depend on modules.

### 13.5 Tests
Lifecycle state machine (invalid transitions rejected), only one open event, snapshot isolation (changing venue default after start doesn't change event), new join token invalidates the old, close-check registry blocks and force path audited, currency lock, v1 upgrade (running party → active event), module-driven tab visibility (E2E).

### Cursor prompt — Phase 13
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first and note differences in internal/phase-13.md. Implement PHASE 13 of PLAN-v2.md (§13): the parties→event extension migration and data migration, venue settings (name, logo, currency, default/report locale, accent colour, timezone, base_url_override, enabled languages), EventService with lifecycle draft→active→closing→closed, a close-check registry that later modules can plug into, settings snapshot, new join token per event, force-close with audit, owner-only reopen within 24 h, currency lock via hasMoneyRows(). API and WS events per §13.3. UI: venue step in the first-run wizard, Staff → Events page (current event card, history), start-event wizard, close dialog with checklist, guest header with logo + event name, module-driven guest tabs. Tests per §13.5. Don't implement tokens, ledger or products yet.
```

---

## Phase 14 — Song tokens & the cash ledger

### Goal
Guests can buy extra song tokens; staff approve and mark cash received (or put it on a tab); the admin sees who paid and who owes at the end. This phase also builds the **ledger core** (tabs/charges/payments) that ordering reuses in Phase 16.

### 14.1 Data model
```sql
CREATE TABLE tabs (
  id INTEGER PRIMARY KEY, party_id TEXT NOT NULL REFERENCES parties(id),
  kind TEXT NOT NULL CHECK(kind IN ('person','table')),
  user_id TEXT REFERENCES users(id),               -- kind='person'
  table_session_id INTEGER,                        -- kind='table' (FK added in Phase 16)
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','bill_requested','paid','closed','written_off')),
  bill_requested_at INTEGER, bill_requested_by TEXT, closed_at INTEGER, closed_by TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(party_id, user_id) );                     -- one person tab per user per event

CREATE TABLE charges (
  id INTEGER PRIMARY KEY, tab_id INTEGER NOT NULL REFERENCES tabs(id),
  kind TEXT NOT NULL CHECK(kind IN ('order','tokens','manual','discount','tip')),
  user_id TEXT REFERENCES users(id),               -- who it belongs to (attribution inside a table tab)
  ref_type TEXT, ref_id TEXT,                      -- 'order'/'token_purchase'
  description TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 1,
  amount_minor INTEGER NOT NULL,                   -- total for the line; negative only for 'discount'
  created_by_type TEXT NOT NULL, created_by TEXT, created_at INTEGER NOT NULL,
  voided_at INTEGER, voided_by TEXT, void_reason TEXT,
  idempotency_key TEXT );

CREATE TABLE payments (
  id INTEGER PRIMARY KEY, tab_id INTEGER NOT NULL REFERENCES tabs(id),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  method TEXT NOT NULL CHECK(method IN ('cash','card','other')),
  for_user_id TEXT REFERENCES users(id),           -- optional attribution (who this payment covers)
  external_receipt_no TEXT,                        -- POS fiscal receipt number (staff-entered, informational)
  received_by TEXT NOT NULL REFERENCES staff(id), created_at INTEGER NOT NULL, note TEXT,
  voided_at INTEGER, voided_by TEXT, void_reason TEXT, idempotency_key TEXT );

-- append-only guards
CREATE TRIGGER charges_no_delete BEFORE DELETE ON charges BEGIN SELECT RAISE(ABORT,'ledger is append-only'); END;
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments BEGIN SELECT RAISE(ABORT,'ledger is append-only'); END;
-- (and BEFORE UPDATE triggers that abort when any column other than voided_*/void_reason changes; same for token_ledger)

CREATE TABLE token_packs (id INTEGER PRIMARY KEY, name_i18n TEXT NOT NULL, tokens INTEGER NOT NULL CHECK(tokens>0),
  price_minor INTEGER NOT NULL CHECK(price_minor>=0), active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);

CREATE TABLE token_ledger (
  id INTEGER PRIMARY KEY, party_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  delta INTEGER NOT NULL,                          -- +purchase/+grant/+refund, -spend/-adjust/-expire
  reason TEXT NOT NULL CHECK(reason IN ('purchase','grant','spend','refund','adjust','expire')),
  ref_type TEXT, ref_id TEXT, note TEXT, actor_type TEXT, actor_id TEXT, created_at INTEGER NOT NULL);

CREATE TABLE token_purchases (
  id INTEGER PRIMARY KEY, party_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  pack_id INTEGER REFERENCES token_packs(id), tokens INTEGER NOT NULL,
  unit_price_minor INTEGER NOT NULL, total_minor INTEGER NOT NULL,         -- price snapshots
  code TEXT NOT NULL,                                                       -- short code shown to guest, e.g. T-4821
  status TEXT NOT NULL CHECK(status IN ('requested','approved','rejected','cancelled','expired')),
  settlement TEXT CHECK(settlement IN ('cash','tab','iou')),
  tab_id INTEGER REFERENCES tabs(id), decided_by TEXT REFERENCES staff(id), decided_at INTEGER, reject_reason TEXT,
  requested_at INTEGER NOT NULL );

ALTER TABLE queue_items ADD COLUMN paid_token INTEGER NOT NULL DEFAULT 0;
ALTER TABLE parties ADD COLUMN token_price_minor INTEGER;                   -- snapshot at event start
CREATE TABLE idempotency_keys (key TEXT NOT NULL, actor TEXT NOT NULL, route TEXT NOT NULL,
  status INTEGER NOT NULL, response TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(key, actor, route));
CREATE TABLE event_reports (id INTEGER PRIMARY KEY, party_id TEXT NOT NULL, version INTEGER NOT NULL,
  generated_at INTEGER NOT NULL, generated_by TEXT, json TEXT NOT NULL, UNIQUE(party_id, version));
```
Derived values (no stored counters): `tabBalance = Σ charges(not void) − Σ payments(not void)`; `tokenBalance = Σ token_ledger.delta`; `tab.status` transitions are explicit but `paid` is only allowed when balance ≤ 0.
New settings: `token_price_minor`, `module_tokens` (event module), `paid_priority` (`none`|`bump`), `max_paid_pending_per_user` (5), `unspent_tokens_at_end` (`expire`|`refund_to_tab`), `token_request_ttl_min` (30).

### 14.2 Behaviour
Follow **§6.1 and §6.2** exactly (free-slot-first rule, refunds, snapshots, approval options, idempotency, audit). Additional details:
- `QueueService.addToQueue` is extended inside the same transaction; add tests for every row of the table in §6.1 plus races (two simultaneous adds with 1 free slot + 1 token → one free, one paid, never two paid; never a negative balance).
- `LedgerService` is the **only** writer of `charges/payments/token_ledger`; it validates (non-negative, tab not `closed`/`written_off`, event not `closed`) and writes `audit_log`.
- **Person tab** is created lazily for the first token purchase/charge of a guest without a table; in Phase 16 table members' charges go to the table tab.
- **Approve flow** options (§6.1) implemented as one transactional method `approveTokenPurchase(id, settlement, actor)`; rejecting/cancelling/expiring writes no ledger rows. Expiry job runs every minute.
- **Unspent tokens at close:** policy applied during `close` and listed in the report.
- **Who owes (report v1):** per person (and later per table): tokens bought (count/amount), charges, payments, **balance owed**, status; totals: cash/card/other received, token revenue (cash vs tab vs IOU), gifted tokens, unspent tokens, outstanding receivables. Invariant tested: `Σ charges − Σ payments = Σ owed`.

### 14.3 API
| Method & path | Role | Purpose |
|---|---|---|
| `GET /api/tokens/config` | guest | `{enabled, priceMinor, packs[], currency, maxPaidPending}` |
| `GET /api/me/account` | guest | `{tokenBalance, freeSlots:{limit,used}, charges[], payments[], balanceMinor, openPurchases[]}` |
| `POST /api/tokens/purchases {packId?|qty}` (+Idempotency-Key) · `POST /api/tokens/purchases/:id/cancel` | guest | request / cancel |
| `GET /api/staff/token-purchases?status=` · `POST /api/staff/token-purchases/:id/approve {settlement:'cash'|'tab'|'iou'}` · `…/reject {reason}` | waiter+ (per flag) | approvals |
| `POST /api/admin/users/:id/tokens {delta, reason:'grant'|'adjust', note}` | admin+ (waiter per flag) | manual grant/adjust |
| `GET|PUT /api/admin/tokens/config {priceMinor, packs[], paidPriority, …}` | admin+ | token price & packs |
| `GET /api/staff/tabs?status=&q=` · `GET /api/staff/tabs/:id` | waiter+ | tab list/detail |
| `POST /api/staff/tabs/:id/payments {amountMinor, method, forUserId?, externalReceiptNo?, note?}` (+Idempotency-Key) | waiter+ | record payment |
| `POST /api/admin/tabs/:id/payments/:pid/void {reason}` | admin+ | void payment |
| `POST /api/staff/tabs/:id/charges {kind:'manual'|'discount'|'tip', description, amountMinor}` | waiter (discount ≤ `waiter_max_discount_pct`) / admin+ | manual charge/discount |
| `POST /api/staff/tabs/:id/charges/:cid/void {reason}` | per matrix | void charge |
| `POST /api/admin/tabs/:id/write-off {reason}` | admin+ | write off remaining balance |
| `GET /api/admin/events/:id/report` · `…/report.csv.zip` · `…/report.pdf` | admin+ | report (live for active event, snapshot for closed) |
WS: `tokens.updated {balance, freeSlots}` (user) · `token.purchase.updated` (user + staff) · `tab.updated {tabId, balanceMinor, status}` (staff) · `approvals.updated {tokenPending}` (staff).

### 14.4 UI
**Guest → Music:** header chip "Free 0/1 · 🪙 2"; at the limit, the Add button turns into "Use 🪙 token" (if balance) or "Buy a token · 1,00 €" (sheet with packs, quantity stepper, Money, big confirm). After requesting: card "Pay **3,00 €** to staff — code **T-4821**" with live status (waiting → approved ✓ / rejected). **Staff → Approvals → Token purchases:** card per request (nickname, table, tokens, amount, code) with 3 buttons: *Cash received* · *Add to tab* · *Reject*. **Staff → Bills:** tabs list + detail sheet (charges, payments, balance) + "Record payment" sheet (amount defaults to balance, method chips, POS receipt no., note). **Settings → Tokens:** price, packs editor, priority, unspent policy, caps. **Event close dialog:** owing list. **Report page v1.**

### 14.5 Tests
Token⇄limit matrix (free first; paid only when free used; refunds on remove/error; no refund on admin skip of playing item); snapshot price change mid-event; purchase approval variants produce exactly the expected charge/payment/token rows in one transaction; reject/cancel/expire write nothing; ledger triggers block UPDATE/DELETE (except void columns); void math; idempotent replay returns the same response and no duplicate rows; report invariant; role flags (`waiters_can_approve_tokens`); concurrency; v1-DB upgrade.

### Cursor prompt — Phase 14
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first (note differences in internal/phase-14.md). Implement PHASE 14 of PLAN-v2.md: migration from §14.1 (tabs, charges, payments, token_packs, token_ledger, token_purchases, idempotency_keys, event_reports, queue_items.paid_token, append-only triggers), LedgerService as the only money writer with audit_log entries, TokenService, the extended addToQueue per PLAN-v2 §6.1 (free slot first, then token; refunds; paid priority 'bump' option) inside the existing BEGIN IMMEDIATE transaction, purchase approval options (cash / tab / iou) in one transaction, expiry job, idempotency middleware, close-check registration for open tabs/pending purchases (from Phase 13's registry), unspent-token policy at close, report v1 (live + snapshot) with JSON/CSV-zip/PDF export (pdfkit with embedded Noto Sans; CSV numbers use '.' decimals and neutralise formula injection). API/WS per §14.3. UI per §14.4 using the Phase 12 design system and the Money component. Tests per §14.5 including the concurrency cases and the report invariant. This app tracks cash only — add the 'Not a fiscal receipt' notice component and the external_receipt_no field, nothing that processes payments. Don't implement products or tables.
```

---

## Phase 15 — Products, categories & import/export

### Goal
The admin builds the bar menu (with images, promos, featured items) and can import/export it safely.

### 15.1 Data model
```sql
CREATE TABLE product_categories (id INTEGER PRIMARY KEY, name_i18n TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE products (
  id INTEGER PRIMARY KEY, sku TEXT UNIQUE,                          -- stable key for import/export (auto 'P0001' if empty)
  category_id INTEGER REFERENCES product_categories(id),
  name_i18n TEXT NOT NULL, description_i18n TEXT,                   -- JSON {"en":"..","hr":"..","fr":"..","de":"..","pl":".."}
  price_minor INTEGER NOT NULL CHECK(price_minor >= 0),
  image_file TEXT,                                                  -- data/product-images/<id>-<hash>.webp (+ _thumb)
  available INTEGER NOT NULL DEFAULT 1,
  stock_mode TEXT NOT NULL DEFAULT 'none' CHECK(stock_mode IN ('none','count')), stock_count INTEGER,
  featured INTEGER NOT NULL DEFAULT 0, featured_rank INTEGER NOT NULL DEFAULT 0,
  promo_price_minor INTEGER, promo_label_i18n TEXT, promo_starts_at INTEGER, promo_ends_at INTEGER,  -- schedule extended in Phase 19
  sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE import_plans (id TEXT PRIMARY KEY, created_by TEXT, payload TEXT NOT NULL, summary TEXT NOT NULL, created_at INTEGER NOT NULL);  -- dry-run results, TTL 15 min
```
Archiving instead of deleting keeps order history intact (orders snapshot name/price anyway). Images: accept jpg/png/webp ≤ 5 MB, verify magic bytes, strip EXIF, resize to 800 px (cover) webp + 200 px thumb (`sharp`), store under `data/product-images/`.

### 15.2 Behaviour
- **Effective price** `effectivePrice(product, now)` (pure function, venue timezone) = `promo_price_minor` if the promo window is active else `price_minor`; the menu API returns `{priceMinor, promoPriceMinor?, promoLabel?}`. **Featured** products (`featured=1`, ordered by `featured_rank`) are returned in a separate `featured[]` list that the guest Menu shows first ("⭐ Featured"/localized); a product can be both featured and in its category.
- **Availability** toggle is allowed for waiters (86'ing an item) and broadcast instantly; `stock_mode='count'` decrements on order (Phase 16) and auto-sets `available=0` at zero.
- **Guest menu:** `GET /api/menu` → `{rev, currency, featured[], categories:[{id,name_i18n,products[]}]}` including all language variants (client picks; one fetch serves language switches). Unavailable products are listed greyed "Sold out" (configurable: hide).

### 15.3 CSV spec (Excel-friendly)
- UTF-8 **with BOM** on export; import accepts UTF-8 (BOM or not) and auto-detects delimiter `,` or `;` (Croatian/German Excel saves `;`). Decimal separator in `price*` columns: `.` or `,` accepted on import; export always `.`.
- Header (exact names, case-insensitive; unknown columns → warning, ignored):
```
sku,category_en,category_hr,category_fr,category_de,category_pl,
name_en,name_hr,name_fr,name_de,name_pl,
description_en,description_hr,description_fr,description_de,description_pl,
price,available,featured,featured_rank,
promo_price,promo_label_en,promo_label_hr,promo_label_fr,promo_label_de,promo_label_pl,promo_starts,promo_ends,
stock_mode,stock_count,sort,image_file
```
- Rules: `price` required, ≥ 0, max 2 decimals (per the currency's minor unit); `available/featured` accept `1/0/true/false/yes/no/da/ne`; `promo_starts/ends` ISO 8601 (`2026-12-31T18:00`) in venue timezone; at least `name_en` **or** the venue default language name required (others optional → fallback chain); `category_*` creates the category if new (matched by `en` name, case-insensitive); `stock_mode=count` requires `stock_count`; `image_file` must exist in the ZIP when importing a ZIP, else warning; max 5 000 rows, 5 MB (ZIP 50 MB).
- **Matching:** by `sku` if present; else by (`category_en`,`name_en`) case-insensitive; else create.
- **Formula-injection safety on export:** cell values starting with `= + - @ \t \r` are prefixed with `'`; on import, a leading `'` is stripped only for those characters.
- **JSON format:** `{ "format":"hrvatko-jukebox-products", "version":1, "currency":"EUR", "categories":[{"name":{"en":"Drinks","hr":"Pića"},"sort":1}], "products":[{ "sku":"P0001","category":"Drinks","name":{…},"description":{…},"priceMinor":350,"available":true,"featured":false,"promo":{"priceMinor":300,"label":{…},"starts":"…","ends":"…"},"stock":{"mode":"none"},"image":"images/P0001.webp"}] }` — prices in **minor units** in JSON (unambiguous), decimals in CSV (spreadsheet-friendly). Import checks `version` and `currency` (mismatch → blocking error with an explicit "convert/ignore" choice for the owner).
- **ZIP export** = `products.json` + `products.csv` + `images/`; ZIP import reads `products.json` (preferred) or `products.csv`.
- **Template downloads:** `template.csv` (header + 3 example rows incl. a promo and a featured item, in all 5 languages) and `template.json`.
- **Import workflow:** upload → **dry run** returns `{planId, summary:{create, update, unchanged, archive?, errors, warnings}, rows:[{row, action, errors:[{column, code, message}], warnings:[]}]}` → UI shows a preview table with filters (errors only) → **Apply** with `mode`: `merge` (default; upsert, never archive) or `replace` (also archives products absent from the file; requires typing the word `REPLACE`). Apply is one transaction; any blocking error in the plan prevents apply (admin may choose "skip invalid rows"). Audited with file name, counts and actor.

### 15.4 API
| Method & path | Role | Purpose |
|---|---|---|
| `GET /api/menu` | guest/staff | localized menu (see above) |
| `GET /api/product-image/:id/:size` | any | cached image (`immutable`) |
| `GET|POST /api/admin/product-categories` · `PATCH|DELETE …/:id` · `POST …/reorder {ids[]}` | admin+ | categories |
| `GET /api/admin/products?q=&categoryId=&archived=` · `POST` · `PATCH /:id` · `POST /:id/archive|restore` · `POST /:id/image` · `POST /reorder` | admin+ | catalog |
| `PATCH /api/staff/products/:id/availability {available}` | waiter+ | 86 an item |
| `POST /api/admin/products/featured {ids[]}` | admin+ | featured order |
| `GET /api/admin/products/template.csv|template.json` · `GET /api/admin/products/export?format=csv|json|zip` | admin+ | export/template |
| `POST /api/admin/products/import?dryRun=1` (multipart csv/json/zip) · `POST /api/admin/products/import/:planId/apply {mode, skipInvalid?}` | admin+ | import |
WS: `menu.updated {rev}` (everyone; clients refetch `/api/menu`).

### 15.5 UI
Staff → **Products**: category sidebar (drag to reorder, `@dnd-kit`), product table (thumb, name, price, availability switch, featured star, promo chip), side editor with language tabs (EN HR FR DE PL; "copy from EN"), image dropzone with crop preview, promo section, stock section; **Import/Export** menu (Download template · Export CSV/JSON/ZIP · Import…) → import wizard (1 Upload → 2 Preview with colour-coded rows → 3 Apply). "View as guest" preview. Guest menu components are built in Phase 16; Phase 15 ships a read-only preview.

### 15.6 Tests
Parser/validator unit tests (delimiters, BOM, decimal commas, booleans, ISO dates, diacritics, 5 languages), formula-injection round trip, dry-run vs apply parity, merge vs replace, SKU/name matching, currency/version mismatch, size limits, image validation (fake extension, huge pixels), effectivePrice with timezone/DST, featured ordering, availability broadcast, role matrix.

### Cursor prompt — Phase 15
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first (internal/phase-15.md for differences). Implement PHASE 15 of PLAN-v2.md: migration §15.1, CatalogService, images via sharp (magic-byte check, EXIF strip, 800px webp + 200px thumb), effectivePrice(), GET /api/menu with all language variants and featured[] first, availability toggle for waiters + menu.updated WS, CSV/JSON/ZIP export, template downloads, and the import pipeline exactly per §15.3 (delimiter autodetect, BOM, decimal comma, validation with row/column error codes, dry-run plan stored in import_plans, apply in one transaction, merge|replace with typed REPLACE confirmation, formula-injection protection, audit). Staff UI per §15.5 (categories with dnd-kit, editor with EN/HR/FR/DE/PL tabs, import wizard with preview). Tests per §15.6. Don't build ordering yet.
```

---

## Phase 16 — Tables, ordering & checkout

### Goal
Guests join a table (host approves), order from the menu, request the bill; staff get notified, serve, collect money and close the tab. Song-token purchases can sit on the table tab.

### 16.1 Data model
```sql
CREATE TABLE tables (
  id INTEGER PRIMARY KEY, label TEXT NOT NULL, seats INTEGER NOT NULL DEFAULT 4,
  kind TEXT NOT NULL DEFAULT 'floor' CHECK(kind IN ('floor','adhoc')),
  party_id TEXT REFERENCES parties(id),             -- set for 'adhoc' tables (they exist for one event)
  qr_token TEXT NOT NULL UNIQUE,                    -- stable token printed on table QR
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
  -- layout columns (floor_plan_id, zone_id, x, y, w, h, rotation, shape) are added in Phase 17 (nullable)
);
CREATE UNIQUE INDEX tables_label_floor ON tables(label) WHERE kind='floor' AND active=1;

CREATE TABLE table_sessions (
  id INTEGER PRIMARY KEY, party_id TEXT NOT NULL, table_id INTEGER NOT NULL REFERENCES tables(id),
  host_user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending_open' CHECK(status IN ('pending_open','open','closed')),   -- pending_open: waiting for staff when table_open_requires_staff
  join_mode TEXT NOT NULL DEFAULT 'approve_by_host' CHECK(join_mode IN ('approve_by_host','open','staff_only')),
  opened_at INTEGER NOT NULL, closed_at INTEGER, closed_by TEXT,
  UNIQUE(party_id, table_id, opened_at));
CREATE UNIQUE INDEX one_open_session_per_table ON table_sessions(party_id, table_id) WHERE status IN ('pending_open','open');

CREATE TABLE table_members (
  table_session_id INTEGER NOT NULL REFERENCES table_sessions(id), user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK(role IN ('host','member')),
  status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','removed','left')),
  requested_at INTEGER NOT NULL, decided_at INTEGER, decided_by_user TEXT, decided_by_staff TEXT,
  PRIMARY KEY (table_session_id, user_id));
CREATE UNIQUE INDEX one_active_table_per_user ON table_members(user_id) WHERE status IN ('pending','approved');  -- enforced per event via cleanup on close

CREATE TABLE orders (
  id INTEGER PRIMARY KEY, party_id TEXT NOT NULL, tab_id INTEGER NOT NULL REFERENCES tabs(id),
  table_session_id INTEGER REFERENCES table_sessions(id), user_id TEXT REFERENCES users(id),
  placed_by_staff TEXT REFERENCES staff(id),
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','accepted','served','cancelled')),
  note TEXT, total_minor INTEGER NOT NULL, created_at INTEGER NOT NULL,
  accepted_at INTEGER, accepted_by TEXT, served_at INTEGER, served_by TEXT,
  cancelled_at INTEGER, cancelled_by TEXT, cancel_reason TEXT, idempotency_key TEXT);
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id),
  name_snapshot TEXT NOT NULL,               -- i18n JSON snapshot
  unit_price_minor INTEGER NOT NULL, promo_applied INTEGER NOT NULL DEFAULT 0, qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 20),
  line_total_minor INTEGER NOT NULL, note TEXT);
CREATE TABLE notifications (   -- core table now; UI polish, sounds, native toasts and escalation come in Phase 18
  id INTEGER PRIMARY KEY, party_id TEXT NOT NULL,
  type TEXT NOT NULL,          -- 'order.new','bill.requested','message.new','join.event','join.table','token.request','call.waiter','order.unattended'…
  severity TEXT NOT NULL DEFAULT 'info' CHECK(severity IN ('info','attention','urgent')),
  table_session_id INTEGER, user_id TEXT, ref_type TEXT, ref_id TEXT, payload TEXT NOT NULL,   -- structured JSON, no prose
  created_at INTEGER NOT NULL, resolved_at INTEGER, resolved_by TEXT);
CREATE INDEX notif_open ON notifications(party_id, resolved_at, table_session_id);
```
`tabs.table_session_id` gets its FK now. New settings: `module_ordering`, `table_open_requires_staff` (bar mode default true), `guest_can_create_tables` (party default true, bar default false), `orders_require_accept` (bar default true), `allow_ordering_without_table` (default false → personal tab, pickup at bar), `table_tab_visibility` (`all`|`own_only`, default `all`), `enforce_seats` (false), `hide_sold_out` (false), `tab_credit_limit_minor` (null = none: refuses new orders when the open balance would exceed it).

### 16.2 Behaviour
- **Opening/joining a table:**
  - Guest scans a **table QR** (`/t/<qr_token>`; URL uses `base_url_override` if set) or picks from **Choose table** (free tables first). Table with no open session → guest becomes **host**: session `open` (or `pending_open` + staff notification when `table_open_requires_staff`; staff approve in Approvals/Floor). Table with an open session → `table_members(status='pending')`, host + staff get a `join.table` notification; host approves/denies from the Table tab (push in-app), staff can too. Unattended > 5 min → staff notified (`join.table.unattended`).
  - **Ad-hoc table** (`guest_can_create_tables`): guest taps *Create a table* (name defaults to "<Nickname>'s table", seats optional) → `tables(kind='adhoc')` + session, creator is host. Staff can later drag it onto the floor plan (Phase 17).
  - A user belongs to **one** table session at a time (switching requires leaving; leaving keeps their past charges on the table tab with attribution and shows a warning). Host can promote another approved member to host, remove members, switch `join_mode` (`approve_by_host` | `open` | `staff_only`). If the host leaves, the longest-standing member becomes host (staff notified).
  - Seats: soft warning to host/staff when members > seats (`enforce_seats` makes it hard).
- **Ordering:** `POST /api/orders {tableSessionId?, items:[{productId, qty, note?}], note?}` + `Idempotency-Key`. Server validates: event `active` & module on, approved table member (or personal-tab allowed), tab not `closed/written_off`, each product `available` & not archived, stock, qty 1–20, ≤ 30 lines, `tab_credit_limit_minor`, rate limit. Prices are computed server-side with `effectivePrice` and **snapshotted**. One transaction: insert order + lines → `LedgerService.charge(kind='order')` on the table/person tab → decrement stock → notification `order.new` (urgent if table has had no staff visit…, keep `attention`). If the tab was `bill_requested`, it returns to `open` and staff are told ("bill request updated").
  - Status: `new → accepted → served`, or `cancelled`. If `orders_require_accept=false`, orders are auto-`accepted`. Guests may cancel their own order while `new`; staff may cancel any non-served order (reason required) → charge voided, stock restored. Waiters can void only their own entries before `served`.
  - Staff can **order on behalf** of a table/person (`placedByStaff`).
- **Checkout:** `POST /api/tabs/:id/request-bill` (table host for table tabs; the person for personal tabs; staff any) → tab `bill_requested`, notification `bill.requested` (urgent) with table label + amount due; guest sees "Bill requested — staff are on their way"; cancellable until a payment is recorded. Staff collect: payment sheet (Phase 14), partial/multiple payments allowed (`forUserId` to attribute), optional `tip` charge; when balance ≤ 0 → `paid`; **Close tab** closes the table session (members get `table.closed` with a read-only summary; table becomes free; ordering requires opening a new session). Closing with balance > 0 requires admin `write-off` or keeping it open. Kick/leave guards: kicking a member with an unpaid personal tab asks for confirmation.
- **Bill view** (guest/staff): items grouped by person, per-person subtotal, payments, balance, big **"Not a fiscal receipt — Ovo nije fiskalni račun"** banner; print-friendly CSS. Token purchases on a table tab appear as "Song tokens ×5".
- **Visibility:** table members see the table tab itemised (`table_tab_visibility='all'`) or only their own lines (`own_only`); staff see all.
- **Close-check registry (Phase 13):** open table sessions with balance and `bill_requested` tabs block event close unless forced.

### 16.3 API
Guest: `GET /api/tables?free=1` · `GET /api/t/:qrToken` (resolve → state: free/open/pending) · `POST /api/tables/open {tableId|qrToken}` · `POST /api/tables/adhoc {name, seats?}` · `POST /api/tables/:sessionId/join` · `GET /api/me/table` · `POST /api/tables/:sessionId/members/:userId/approve|deny|remove|promote` (host/staff) · `POST /api/tables/:sessionId/leave` · `PATCH /api/tables/:sessionId {joinMode}` (host/staff) · `POST /api/orders` · `GET /api/orders/mine` · `POST /api/orders/:id/cancel` (own, status new) · `GET /api/tabs/:id` (member of that tab) · `POST /api/tabs/:id/request-bill` · `POST /api/tabs/:id/cancel-bill`.
Staff: `GET /api/staff/orders?status=&tableId=` · `POST /api/staff/orders/:id/accept|serve|cancel {reason}` · `POST /api/staff/orders` (on behalf) · `GET /api/staff/table-sessions` · `POST /api/staff/table-sessions/:id/approve-open|close|assign-host {userId}` · `POST /api/staff/tabs/:id/close` · notifications: `GET /api/staff/notifications?open=1` · `POST /api/staff/notifications/:id/resolve`. Admin: `GET|POST|PATCH|DELETE /api/admin/tables` (floor tables CRUD; layout in Phase 17).
WS: `table.updated`, `table.members.updated` (table channel + staff), `order.created|updated` (staff + owning table channel/user), `tab.updated`, `notification.created|resolved` (staff), `menu.updated`.

### 16.4 UI
Guest **Table** tab (join/create/choose, members with host controls, tab, request bill), **Menu** tab (featured first, categories chips, product cards with image/name/price/promo badge, stepper, sticky cart bar → cart sheet with notes → Order; after sending: status chips New → Accepted → Served), "Table pending approval" waiting state. Staff **Orders** board (columns New/Accepted/Served, table label, age timers colouring when > 3 min, one-tap Accept/Serve), **Bills** (open/bill-requested/paid), **Tables** list (until the floor plan arrives), notification bell list.

### 16.5 Tests
Table state machine incl. race (two guests scanning a free table simultaneously → one host, one pending), host approval, staff override, one-table-per-user rule, ad-hoc tables; order validation matrix (unavailable, stock, qty, limits, event state, closed tab); price snapshot & promo window; ledger consistency (`order total = charge`, cancel voids, restock); idempotent double-submit; bill request → pay (partial/multiple) → paid → close; ordering after bill request reopens tab; token purchase on a table tab; kick/leave guards; WS visibility (guest of table A never receives table B events); role matrix; E2E with 3 browser contexts (host, member, waiter).

### Cursor prompt — Phase 16
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first (internal/phase-16.md for differences). Implement PHASE 16 of PLAN-v2.md: migration §16.1 (tables, table_sessions with the one-open-session partial index, table_members, orders, order_items, notifications core table), TableService (open/join/approve/deny/remove/promote/leave, ad-hoc tables, staff-approved opening, host succession, unattended join escalation), OrderService (server-side prices with effectivePrice, snapshots, stock, validation matrix, idempotency, accept/serve/cancel, on-behalf ordering, charge via LedgerService in the same transaction), checkout (request/cancel bill, payments via Phase 14 endpoints, close tab → close table session, write-off guard), NotificationService.emit() writing notifications + WS, close-check registrations, role-filtered WS channels (table:<id>, staff). API/WS per §16.3. UI per §16.4 (guest Table + Menu + cart + bill view with the 'Not a fiscal receipt' banner; staff Orders board, Bills, Tables list, bell list). Tests per §16.5. Don't build the floor-plan editor or messaging yet.
```

---

## Phase 17 — Floor plan (editor + live view)

### Goal
Admins draw the venue; everyone on staff sees a live map with per-table order counts, tab value and notification bubbles.

### 17.1 Data model
```sql
CREATE TABLE floor_plans (id INTEGER PRIMARY KEY, name TEXT NOT NULL, width INTEGER NOT NULL DEFAULT 1200, height INTEGER NOT NULL DEFAULT 800,
  background_file TEXT, background_opacity REAL DEFAULT 0.3, sort INTEGER NOT NULL DEFAULT 0, layout_rev INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0);
CREATE TABLE zones (id INTEGER PRIMARY KEY, floor_plan_id INTEGER NOT NULL REFERENCES floor_plans(id), name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#3b82f6',
  x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL);
CREATE TABLE floor_items (id INTEGER PRIMARY KEY, floor_plan_id INTEGER NOT NULL REFERENCES floor_plans(id),
  kind TEXT NOT NULL CHECK(kind IN ('bar','stage','dj','entrance','wc','wall','label','plant')), label TEXT,
  x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, rotation REAL NOT NULL DEFAULT 0, color TEXT);   -- decor, non-interactive
ALTER TABLE tables ADD COLUMN floor_plan_id INTEGER REFERENCES floor_plans(id);
ALTER TABLE tables ADD COLUMN zone_id INTEGER REFERENCES zones(id);
ALTER TABLE tables ADD COLUMN shape TEXT NOT NULL DEFAULT 'rect' CHECK(shape IN ('rect','round'));
ALTER TABLE tables ADD COLUMN x REAL; ALTER TABLE tables ADD COLUMN y REAL; ALTER TABLE tables ADD COLUMN w REAL DEFAULT 90; ALTER TABLE tables ADD COLUMN h REAL DEFAULT 90; ALTER TABLE tables ADD COLUMN rotation REAL DEFAULT 0;
```
Units are logical (1 unit ≈ 1 cm × 0.5; just consistent), rendered in an SVG `viewBox`. Zone membership is derived from geometry (table centre inside zone) and cached in `zone_id`.

### 17.2 Behaviour
- **Editor** (admin+; SVG + pointer events, `@use-gesture/react` for pinch/pan): palette (round 2/4/6, rect 2/4/6/8, long bench, custom), zones (rectangles with name + colour), decor items (bar counter, stage, DJ, entrance, WC, walls, label), select/move/resize/rotate with handles, multi-select (shift/drag-box), duplicate, delete (tables with history are **deactivated**, blocked while a session is open), snap-to-grid 10 units (toggle), alignment guides, **undo/redo** (client command stack), zoom/pan, keyboard control (arrows move 10 / shift = 1; delete; ctrl-d), grid generator ("12 tables, 3 rows × 4 columns"), auto-numbering, rename inline, optional background sketch (upload photo/PDF page as image), multiple floor plans (tabs: Indoor / Terrace / Upstairs), **draft → Publish** (`layout_rev++`, live views update). Validation: inside bounds, unique labels, overlap warnings.
- **Live view** (waiter+): same SVG read-only, table state derived by a pure function `deriveTableState(session, tab, orders, notifications)`:
  - colour/state: **free** (grey), **occupied** (blue), **has new orders** (amber pulse), **bill requested** (red), **needs attention** (message/call/join) (purple ring);
  - on each table: label, **open order count** (new+accepted), **tab value** (`balance`, Money, compact), host nickname (on hover/zoom), seats occupied `3/4`;
  - **notification bubbles** around the table (max 3 visible + `+n`): 🛒 new order, 🧾 bill, 💬 message, 🙋 join request, 🪙 token request, 🔔 call; bubbles come from unresolved `notifications` for that table; tapping a bubble opens the relevant item; acknowledging clears it for all staff;
  - zone summary chips on top ("Terrace: 4 open · 87,40 €"), a legend, and a filter ("only tables needing action");
  - Tap a table → **drawer**: members, orders (Accept / Serve / Cancel), tab with charges/payments, messages thread, actions *Record payment*, *Close tab*, *Order for table*, *Assign host*, *Move table* (reassign session to another free table: updates label only, history preserved).
  - Incremental updates over WS `floor.table.patch {tableId, state, openOrders, newOrders, tabValueMinor, bubbles}`; full snapshot on connect via `GET /api/staff/floor/live?planId=`.
- **Table QR tents:** admin selects tables → `GET /api/admin/tables/qr.pdf?ids=` produces an A4 PDF (pdfkit + Noto Sans): large QR to `<base>/t/<qr_token>` + table label + venue name + "Scan to join & order" in the venue default language. README warns QR codes contain the host address → use a static IP/DHCP reservation or `base_url_override`.
- **Ad-hoc tables** appear in an "Unplaced" tray; staff can drag them onto the plan (becoming `floor`-positioned for the event).

### 17.3 API
`GET /api/staff/floor-plans` · `GET /api/staff/floor/live?planId=` · `GET|POST|PATCH|DELETE /api/admin/floor-plans[/:id]` · `PUT /api/admin/floor-plans/:id/layout {tables[], zones[], items[], baseRev}` (atomic layout save; `409` on stale `baseRev`) · `POST /api/admin/floor-plans/:id/publish` · `POST /api/admin/floor-plans/:id/background` · `GET /api/admin/tables/qr.pdf` · `POST /api/staff/table-sessions/:id/move {toTableId}`.
WS: `floor.layout.updated {planId, rev}` · `floor.table.patch`.

### 17.4 UI
Staff → **Floor**: live map (default view) with plan tabs and edit mode toggle (admin+), toolbar as above, drawer; mobile: map pans/zooms with pinch, drawer becomes a bottom sheet; also a **List view** toggle (accessibility + small screens) showing the same states as cards.

### 17.5 Tests
`deriveTableState` unit tests (every state/priority, bubble overflow, balance values), layout save validation + optimistic `baseRev`, deactivate-vs-delete rules, QR PDF generation (decodes to the expected URL with `jsqr`/`zxing`), WS patch minimality, E2E: guest orders → amber pulse + 🛒 bubble within 1 s on a waiter's floor view → accept clears it; bill request turns the table red; admin drags a table, publishes, other staff see it move; keyboard-only layout editing; visual snapshot tests.

### Cursor prompt — Phase 17
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first (internal/phase-17.md for differences). Implement PHASE 17 of PLAN-v2.md: migration §17.1, FloorPlanService (atomic layout save with baseRev, publish/layout_rev, deactivate-not-delete rules, zone derivation), the pure deriveTableState() with tests, GET /api/staff/floor/live + incremental WS floor.table.patch, and an SVG-based editor and live view in the Staff console exactly per §17.2 (no canvas library; @use-gesture for pan/zoom; undo/redo; snap; grid generator; multi-select; keyboard control; draft→publish; multiple plans; unplaced ad-hoc tray; table drawer with orders/tab/members/actions; bubbles with +n overflow; list-view toggle for accessibility). Add the table QR tents PDF (pdfkit + embedded Noto Sans, QR to base_url_override or detected LAN URL). API/WS per §17.3, tests per §17.5 including the 1-second bubble E2E.
```

---

## Phase 18 — Messaging & notifications

### Goal
Guests can reach staff (messages and one-tap calls); all staff see one shared inbox; alerts reliably reach people on the PC (and optionally on staff phones).

### 18.1 Data model
```sql
CREATE TABLE threads (id INTEGER PRIMARY KEY, party_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  table_session_id INTEGER REFERENCES table_sessions(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','handled')), last_message_at INTEGER NOT NULL,
  handled_by TEXT, handled_at INTEGER, UNIQUE(party_id, user_id));
CREATE TABLE messages (id INTEGER PRIMARY KEY, thread_id INTEGER NOT NULL REFERENCES threads(id),
  sender_type TEXT NOT NULL CHECK(sender_type IN ('guest','staff','system')), sender_user_id TEXT, sender_staff_id TEXT,
  kind TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','call_waiter','request_bill','water','music_problem','other')),
  body TEXT NOT NULL, created_at INTEGER NOT NULL, staff_seen_at INTEGER, staff_seen_by TEXT, guest_seen_at INTEGER);
CREATE TABLE announcements (id INTEGER PRIMARY KEY, party_id TEXT NOT NULL, text_i18n TEXT NOT NULL, created_by TEXT, created_at INTEGER NOT NULL, expires_at INTEGER);
CREATE TABLE canned_replies (id INTEGER PRIMARY KEY, text_i18n TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE staff_notification_prefs (staff_id TEXT PRIMARY KEY REFERENCES staff(id), sound INTEGER NOT NULL DEFAULT 1, volume REAL NOT NULL DEFAULT 0.7,
  native INTEGER NOT NULL DEFAULT 1, muted_types TEXT NOT NULL DEFAULT '[]');
ALTER TABLE notifications ADD COLUMN ack_count INTEGER NOT NULL DEFAULT 0;  -- escalation bookkeeping
```
Settings: `escalate_order_after_min` (3), `escalate_join_after_min` (5), `escalate_bill_after_min` (2), `message_max_len` (500).

### 18.2 Behaviour
- **Guest → staff:** Help tab: quick actions (*Call waiter*, *Request bill* (→ same as Phase 16), *Water please*, *Problem with music*, *Other message*) + free-text thread (≤ 500 chars, 6 msgs/min, blocked users cannot send). Messages carry table context. Guests see replies in the thread (WS) and a badge.
- **Shared inbox:** **all** waiters/admins/owner see every thread (unread dot until any staff opens it: `staff_seen_*`), filters *Unhandled / Mine-last-replied / By table*, reply with text or **canned replies** (localised, editable), **Mark handled** (shared; reopens automatically on a new guest message). Staff can message a *user*, a *table* (all members), or **announce to everyone** ("Last call in 15 min" banner on all guest apps until `expires_at`). Staff can block a user from messaging (Phase 12 flag).
- **Notification pipeline:** one `NotificationService.emit(type, payload, tableSessionId?, severity)` → DB row → WS `notification.created` (staff channel) → clients: toast (`sonner`), sound (Web Audio, per-type tones; unlock with the "Enable alerts" banner), bell badge, floor bubble. **Acknowledge/resolve** is shared: first staff to act resolves for all; the others see it vanish.
- **Windows native notifications:** the host process uses `node-notifier` (Windows toast) for `urgent`/`attention` types when no staff console window is focused, with the staff-console URL on click; tray menu gets *Mute alerts*, *Alert test*. Also the staff console on the PC uses the Web Notifications API (works on `http://localhost` because localhost is a secure context) and shows a persistent "Enable desktop alerts" prompt.
- **Staff phones:** browsers on a plain-HTTP LAN IP cannot use the Notifications API → in-page toast + vibration + sound only while the page is open. **18b (optional, Android APK):** "Staff mode" — a Kotlin foreground service (same pattern as the Phase 8 `BridgePlayer`: `FOREGROUND_SERVICE_*` type, persistent low-priority notification) keeps the `/ws` connection (staff token) and posts **heads-up local notifications** (`@capacitor/local-notifications` or native) per type/channel with vibration; battery-optimisation exemption link; works with the screen off. Mark clearly as best-effort on Android battery policies.
- **Escalation:** unresolved `order.new` older than N min, `join.*` older than N min, `bill.requested` older than N min → re-emit as `urgent` (`order.unattended` etc.), floor bubble turns pulsing red; admin gets a daily/event summary of average response times (report).
- **Retention:** message bodies purged by the GDPR retention job (Phase 21).

### 18.3 API
Guest: `GET /api/me/thread` · `POST /api/me/thread/messages {kind, body}` · `POST /api/me/thread/seen`. Staff: `GET /api/staff/threads?status=&tableId=` · `GET /api/staff/threads/:id` · `POST /api/staff/threads/:id/messages` · `POST /api/staff/threads/:id/handled|reopen` · `POST /api/staff/tables/:sessionId/message {body}` · `POST /api/staff/announcements {text_i18n, expiresAt?}` · `DELETE /api/staff/announcements/:id` · `GET|POST|PATCH|DELETE /api/admin/canned-replies` · `GET|PUT /api/staff/notification-prefs` · `POST /api/staff/notifications/:id/resolve` · `POST /api/staff/notifications/resolve-all?tableId=`.
WS: `thread.updated`, `message.created` (guest + staff), `announcement.updated` (all), `notification.created|resolved|escalated` (staff).

### 18.4 UI
Guest **Help** tab (quick-action grid with big icons, thread). Staff **Inbox** (list + conversation + canned replies + Mark handled), bell drawer with grouped notifications, floor bubbles (Phase 17) fed live, settings (sound, volume, types muted, desktop alerts), announcement composer.

### 18.5 Tests
Message rate limit/length/blocked user; shared-inbox semantics (seen/handled/reopen); resolve-by-one clears-for-all (two staff E2E); escalation timers (fake clock) and idempotency (no duplicate escalations); WS visibility (guest never sees other threads); native-notification adapter behind an interface with a fake in tests; sound/permission UI states; accessibility of live regions.

### Cursor prompt — Phase 18
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first (internal/phase-18.md for differences). Implement PHASE 18 of PLAN-v2.md: migration §18.1; MessageService (guest threads, shared staff inbox with seen/handled/reopen, canned replies, table messages, announcements, rate limits, blocked users); extend NotificationService with resolve-for-all semantics, escalation timers (configurable minutes) and per-staff prefs; Web Audio tones + sonner toasts + bell drawer + 'Enable alerts' unlock banner; Web Notifications on localhost; Windows native toasts via node-notifier behind an interface (focus-aware, tray 'Mute alerts'/'Alert test'); Guest Help tab and Staff Inbox UI; API/WS per §18.3. Then, as a separate commit, 18b: Android 'Staff mode' foreground service plugin (Kotlin) holding the WS and posting heads-up local notifications per channel with vibration + battery-optimisation shortcut. Tests per §18.5. Don't build sponsors.
```

---

## Phase 19 — Sponsors & promos

### Goal
Sponsor banners rotate at the bottom of the guests' screens (never staff), with impressions/clicks reported; promotions (happy hour, featured items) are schedulable.

### 19.1 Data model
```sql
CREATE TABLE sponsors (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, link_url TEXT,                     -- http(s) only
  image_file TEXT NOT NULL, image_file_wide TEXT, alt_i18n TEXT,
  weight INTEGER NOT NULL DEFAULT 5 CHECK(weight BETWEEN 1 AND 10),
  active INTEGER NOT NULL DEFAULT 1, starts_at INTEGER, ends_at INTEGER,
  days_mask INTEGER NOT NULL DEFAULT 127, time_from TEXT, time_to TEXT,            -- optional schedule (venue timezone)
  max_impressions INTEGER, note TEXT, created_at INTEGER NOT NULL);
CREATE TABLE sponsor_stats (sponsor_id INTEGER NOT NULL REFERENCES sponsors(id), party_id TEXT NOT NULL, day TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sponsor_id, party_id, day));
ALTER TABLE products ADD COLUMN promo_days_mask INTEGER NOT NULL DEFAULT 127;   -- Mon..Sun bits
ALTER TABLE products ADD COLUMN promo_time_from TEXT; ALTER TABLE products ADD COLUMN promo_time_to TEXT;   -- happy hour e.g. 17:00–19:00
ALTER TABLE products ADD COLUMN featured_until INTEGER;
```
Settings: `sponsors_enabled` (event module), `sponsor_rotation_seconds` (8), `sponsor_label` (`Ad` localized; **sponsored label cannot be disabled**), `sponsors_hide_for_staff` (always true).

### 19.2 Behaviour
- **Admin manager:** add sponsor (name, banner image, optional wide image, link, alt text per language, weight 1–10, active, date range, days/hours, impression cap), reorder preview, "preview as guest", duplicate, archive. Image rules: jpg/png/webp ≤ 2 MB upload → server resizes to ≤ 1280×200 (cover) webp ≤ 300 KB; magic-byte check; no animation/video/scripts; the same safe upload pipeline as products.
- **Delivery:** `GET /api/sponsors/active` returns the currently eligible list (schedule, dates, cap) with weights; **empty for staff tokens**. The guest `<SponsorBanner/>` shows one at a time, weighted-random without immediate repeats, every `sponsor_rotation_seconds`, pauses when the tab is hidden, and is **hidden** on bill/checkout/payment screens, while a text field is focused (keyboard open) and in the waiting/removed screens. Label "Ad" (localised) always visible; a tap opens the link externally (`rel="noopener noreferrer"`, new browser tab / `Browser.open` in the APK) after the click is recorded. Banner assets are local files → always display even if the venue has no internet (links need internet).
- **Stats:** the client batches `POST /api/sponsors/stats {impressions:[{id,n}], clicks:[id]}` every 30 s (and on `visibilitychange`); an **impression** = banner ≥ 50 % visible for ≥ 1 s (IntersectionObserver), deduped per user per sponsor per 5 min server-side; clicks deduped per 10 s. Aggregates per day/event feed the report (impressions, clicks, CTR, active time) with CSV export — useful for selling sponsorship.
- **Promotions:** extend Phase 15 promo fields with weekday/time-of-day windows (**happy hour**) and `featured_until`; `effectivePrice` handles DST via the venue timezone; featured list auto-updates; menu shows strike-through price + "Happy hour" badge; staff Products page shows "active now" chips and a "Featured & promos" board (drag to rank).
- Safety: URLs validated (`http/https`, no `javascript:`), no third-party scripts/pixels, sponsor content is the admin's responsibility (note in UI).

### 19.3 API
`GET|POST /api/admin/sponsors` · `PATCH|DELETE /api/admin/sponsors/:id` · `POST /api/admin/sponsors/:id/image` · `GET /api/sponsors/active` (guests) · `GET /api/sponsor-image/:id` · `POST /api/sponsors/stats` (guests) · `GET /api/admin/sponsors/stats?eventId=` · `GET /api/admin/sponsors/stats.csv?eventId=`.
WS: `sponsors.updated {rev}` (guests refetch).

### 19.4 UI
Staff → Sponsors (cards with thumbnail, status chip "Live / Scheduled / Ended / Capped", weight slider, stats mini-chart), editor with image crop preview, guest preview frame; Products → Featured & promos board; guest banner component with safe-area insets.

### 19.5 Tests
Eligibility (dates/days/time/cap/timezone/DST), weighted rotation distribution (seeded), no immediate repeats, staff gets empty list (and UI hides), impression/click dedupe and aggregation, image pipeline rejects bad files, banner hidden on checkout/keyboard (E2E), happy-hour price windows, role matrix, stats CSV.

### Cursor prompt — Phase 19
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first (internal/phase-19.md for differences). Implement PHASE 19 of PLAN-v2.md: migration §19.1; SponsorService (eligibility with schedule/cap/timezone, safe image pipeline via sharp, stats aggregation with server-side dedupe); GET /api/sponsors/active (empty for staff), POST /api/sponsors/stats, admin CRUD + stats + CSV; guest SponsorBanner (weighted rotation w/o repeats, IntersectionObserver impressions, visibilitychange pause, hidden on bill/checkout/keyboard/waiting screens, always-visible 'Ad' label, external link opening incl. Capacitor Browser); extend effectivePrice with weekday/time-of-day happy-hour windows and featured_until; Staff Sponsors page and 'Featured & promos' board. Tests per §19.5.
```

---

## Phase 20 — Languages & UI polish

### Goal
All five languages complete and correct; the UI feels modern, fast and accessible on a Pixel 6, a tablet and a desktop.

### 20.1 Work items
- **Languages:** complete `fr`, `de`, `pl` for every namespace (`common, jukebox, staff, bar, errors, reports`); proper plurals (Polish `one/few/many/other`), gendered/formal register decisions documented (`docs/i18n-style.md`: informal "ti"/"du"/"tu"/"ty" for guests, polite for staff screens where it matters), glossary (Tab/račun, Table/stol, Token/žeton, Floor plan/tlocrt, Waiter/konobar…) so the five languages stay consistent; `pnpm i18n:check` in CI; **pseudo-locale** `en-XA` (accented, +30 % length) dev-only to find overflow; a TRANSLATION_REVIEW.md listing strings needing native review.
- **Formatting audit:** grep for manual number/date formatting; every money value via `<Money/>`; dates/times via Intl with the venue timezone; reports/CSV/PDF in the report locale; PDF font coverage test (render sample strings in all languages and assert glyphs exist).
- **Language UX:** auto-detect + picker in Me/Settings; venue default; enabled-languages subset (hide unused ones); `html lang` and `dir` handled; guest language persists per device; staff per device.
- **Modern UI polish:** consistent spacing/typography, skeleton loaders instead of spinners, optimistic updates with rollback on cart/order actions, micro-interactions ≤ 200 ms (reduced-motion safe), bottom sheets on mobile, haptics on APK (`@capacitor/haptics`), safe-area insets, pull-to-refresh, empty/error states designed for every list, undo toasts for destructive actions where possible, confirm dialogs only for money/irreversible actions, consistent iconography (Lucide) and illustration style.
- **Accessibility:** axe checks on all main screens, focus management in dialogs/sheets, keyboard-navigable floor plan list view, contrast checks for venue accent colours, 200 % zoom, screen-reader labels on bubbles and stepper controls, `aria-live` for order status.
- **Performance:** route-level code splitting (staff console and editor lazy-loaded; guest first load ≤ ~250 KB gzip), image lazy-loading with blurhash/solid placeholders, list virtualisation for the library and orders, WS message coalescing.
- **Onboarding:** first-run staff checklist (Venue → Staff → Products → Floor plan → Token price → Start event) with progress, and a demo-data button ("Load sample bar menu & 8 tables") for testing; guest first-time hint cards (dismissible).
- **Visual regression:** Playwright screenshots of 12 key screens × 5 languages × 3 viewports (412×915 Pixel-6-class phone, 1024×768 tablet, 1440×900 desktop) in light + dark.

### 20.2 Acceptance
Switching language changes every visible string with no English leftovers (checked by the pseudo-locale and the key checker); no layout overflow in German/Polish; Lighthouse accessibility ≥ 95 on guest Menu/Table/Music; guest app cold load acceptable on mid-range Wi-Fi.

### Cursor prompt — Phase 20
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first (internal/phase-20.md for differences). Implement PHASE 20 of PLAN-v2.md: complete fr/de/pl translations for all namespaces using the glossary and style guide you write in docs/i18n-style.md (flag uncertain strings in TRANSLATION_REVIEW.md for native review), proper plural forms, pnpm i18n:check (missing/unused keys, placeholder mismatch, plural coverage) wired into CI, dev-only pseudo-locale en-XA, a formatting audit (all money via <Money/>, dates via Intl + venue timezone, report locale for CSV/PDF with a glyph-coverage test), language auto-detect/picker/enabled-languages, the UI polish list in §20.1 (skeletons, optimistic updates, sheets, haptics, safe areas, empty/error states, code splitting, virtualisation), accessibility fixes from axe runs, the first-run onboarding checklist + sample-data loader, and Playwright visual tests for 12 screens × 5 languages × 3 viewports × light/dark. No new features.
```

---

## Phase 21 — Reports, hardening & release

### Goal
A trustworthy end-of-event report and an upgrade-safe release.

### 21.1 Final event report (all modules)
Immutable snapshot written at close (`event_reports.json`, `version` increments if reopened and re-closed). Contents:
- **Summary:** event/venue name, dates, duration, guests (joined/approved/kicked/banned), peak concurrent.
- **Money:** total charges by kind (orders, tokens, manual, discounts, tips), payments by method (cash/card/other), **outstanding (owed)**, written-off, voided counts/values, average tab, tips.
- **Who owes / paid:** per **person** (nickname, table, charges, payments, balance) and per **table** (tab total, paid, balance, closed by, `external_receipt_no`s), sorted by balance owed.
- **Staff:** cash/card collected **per staff member** (reconciliation: expected cash in hand), orders accepted/served, average response times; waiters can view only their own totals.
- **Products:** quantity and value per product/category, promo vs normal, cancelled; **tokens:** sold (count, revenue by settlement), spent, refunded, gifted, expired/unspent, paid songs played; **music:** top songs, songs played, uploads; **sponsors:** impressions/clicks/CTR per sponsor; **messages:** count, handled rate, average first-response time.
- **Exports:** `GET …/report.csv.zip` → `summary.csv, people.csv, tables.csv, tabs.csv, charges.csv, payments.csv, products.csv, tokens.csv, staff.csv, sponsors.csv, songs.csv` (UTF-8 BOM, `.` decimals, ISO timestamps, formula-injection-safe); `GET …/report.pdf` (A4, venue logo, localized in the report locale, Noto Sans embedded, "Not a fiscal document" footer, page numbers). Both generated from the snapshot, so they are reproducible.
- **Dashboards (owner/admin):** revenue per hour, top products, average tab, order response time; event comparison list.

### 21.2 Hardening & release checklist
- **BackupService:** daily + on event close (`VACUUM INTO`), retention 14 + event-close backups, "Backup now"/"Restore from backup" documented, free-disk warning; ledger **Verify** button (hash chain if enabled).
- **GDPR/retention job:** purge message bodies and anonymise guest nicknames in events older than N days (default 90, configurable; anonymised totals kept), owner "Erase user data" action, privacy notice on join screen (en/hr/fr/de/pl).
- **Security review:** full role matrix over all routes, rate-limit tests, PIN lockout, upload/import fuzzing, CSRF n/a (bearer tokens), CSP update for images/fonts, dependency audit (`pnpm audit`), no secrets in logs.
- **Reliability:** idempotency coverage test over every money/order route, crash-recovery test (kill host mid-order → consistent after restart), load test (150 guests, 20 staff, 5 orders/s) with p95 < 300 ms on a mid-range PC, WS reconnect storm test.
- **Upgrade safety:** migrate a **v1 DB fixture** and a **v2-phase-N** fixture to latest; installer bumps version, preserves `%APPDATA%\HrvatkoJukebox`, bundles fonts (Inter, Noto Sans) and new assets; firewall rules unchanged; rollback = restore backup.
- **Docs:** `docs/STAFF_GUIDE.md` (en + hr): *how to run a night* (setup checklist, opening/closing, handling bill requests, voiding, end-of-night cash reconciliation, what to do if the PC dies — paper fallback), `docs/FISCALIZATION.md` (what this app is not; keep issuing POS receipts), README feature list, screenshots.

### 21.3 Acceptance
Run a simulated night (script + manual): 40 guests, 8 tables, 120 orders, 30 token purchases, mixed payments, a void and a write-off → report totals reconcile to the cent (`Σ charges − Σ payments = Σ owed`; per-staff cash totals equal Σ cash payments), CSV/PDF export open correctly in Excel/Acrobat with all diacritics, backup/restore round-trip works, upgrade from a v1 DB preserves queue/users/uploads/radio.

### Cursor prompt — Phase 21
```
@docs/PLAN.md @docs/PLAN-v2.md @AGENTS.md
Inspect the repo first (internal/phase-21.md for differences). Implement PHASE 21 of PLAN-v2.md: the full event report snapshot (§21.1) with CSV-zip and PDF exports and owner dashboards; BackupService (VACUUM INTO, retention, restore doc, free-disk warning) and optional ledger hash-chain verify; GDPR retention/anonymisation job + owner erase action + privacy notice; the security/reliability test suite in §21.2 (role matrix over all routes, idempotency coverage, crash recovery, load test script, WS reconnect storm); upgrade tests from a v1 fixture and a mid-v2 fixture; installer update (version bump, fonts, assets); docs: STAFF_GUIDE.md (en+hr), FISCALIZATION.md, README. Write the 'simulated night' script that seeds a night and asserts the reconciliation invariants in §21.3.
```

---

## Appendix A — AGENTS.md additions for v2 (append to the repo's `AGENTS.md`)
```md
## v2 — Party & Bar Management rules
- Read docs/PLAN-v2.md. Phases 12–21 in order; only the phase I name. The repo wins over the plan where they differ — record differences in internal/phase-NN.md.
- MONEY: integers in minor units only (never floats); one venue currency; prices are tax-inclusive; never compute VAT. Format with <Money/> / Intl, never by hand.
- LEDGER: charges, payments and token_ledger are append-only (void, never edit/delete; DB triggers enforce). Only LedgerService/TokenService write them, inside transactions, with an audit_log row. Balances are always derived sums, never stored counters.
- Clients never send prices or totals — only product ids + quantities. Order lines snapshot name and price.
- Every money/order mutation accepts an Idempotency-Key and replays the stored response on duplicates.
- Permissions: use requireCapability('<capability>') from permissions.ts; never ad-hoc role checks. Every new route is added to the role-matrix test (anon, guest, table-host, waiter, admin, owner).
- WS: role-filtered channels; a client must never receive another table's/user's private events. Server sends error CODES and structured payloads, never localized prose.
- i18n: no hard-coded UI strings; add keys to en (and hr); plurals via suffixes; run pnpm i18n:check.
- UI: use components from apps/web/src/ui; 48px primary touch targets; dark mode; status never by colour alone; skeletons not spinners; no CDN assets (LAN-only).
- This app is cash/tab tracking ONLY: no payment processing, no fiscal receipts. Keep the 'Not a fiscal receipt' notice on bill views.
- Uploaded images (products, sponsors, venue logo, floor background): magic-byte check, EXIF strip, resize with sharp, size limits.
- CSV/JSON import and export: validate with row/column error codes, dry-run before apply, neutralise formula injection.
- Each phase: migration + v1-DB upgrade test, lint/typecheck/test green, short internal/phase-NN.md.
```

## Appendix B — Open questions for Zeljko (v2)

1. **Fiscalization:** is this for a real bar/pub (a fiscalization taxpayer with its own certified POS) or private parties? It decides whether the app stays strictly "tab tracking next to the POS" (the plan) or whether a **POS export** (CSV/webhook of orders to the POS) should be a later phase. Please confirm with your accountant how selling song tokens must be receipted.
2. **Who are the waiters' devices?** Their own phones (browser/APK) or tablets provided by the venue? This decides if the Android **Staff mode foreground service** (18b) is needed and whether staff devices should require owner approval at first login.
3. **Table opening rules:** in a bar, should a guest be able to open a free table by scanning its QR on their own, or should staff always confirm the first person (the plan defaults to staff-confirm in *bar* mode and automatic in *party* mode)?
4. **Token tax/pricing:** one token price or packs (1/5/10) with discounts? Should unspent tokens simply expire at the end (plan default) or be credited back to the guest's tab?
5. **Languages:** who can review French, German and Polish translations? (The plan drafts them with AI and flags them for native review.)
6. **Ordering without a table** (e.g., at a standing party/bar counter): allowed with pickup (personal tab), or tables only?

*(Defaults chosen in this plan are listed in the settings tables so they can be changed without code.)*
