import { neutraliseFormula } from './catalog-csv.js';
import type { DB } from '../db/index.js';
import { partyById } from './party.js';
import type { SettingsService } from './settings.js';

export interface EventReport {
  version: number;
  venue: string;
  event: { id: string; name: string | null; mode: string; startedAt: number | null; closedAt: number | null };
  guests: { approved: number; kicked: number; banned: number };
  money: {
    chargesByKind: Record<string, number>;
    paymentsByMethod: Record<string, number>;
    outstanding: number;
    writtenOff: number;
    tips: number;
    skips: number;
  };
  people: { userId: string; nickname: string; charges: number; payments: number; balance: number }[];
  tables: { label: string; charges: number; payments: number; balance: number; receiptNos: string[] }[];
  products: { name: string; qty: number; value: number }[];
  tokens: { purchased: number; spent: number; gifted: number; expired: number };
  invariant: { charges: number; payments: number; owed: number };
}

export function buildReport(db: DB, settings: SettingsService, partyId: string): EventReport {
  const party = partyById(db, partyId);
  const charges = db
    .prepare(
      `SELECT c.kind, c.ref_type, c.amount_minor, c.voided_at, c.user_id, t.kind AS tab_kind, t.table_session_id, t.status AS tab_status, t.id AS tab_id
       FROM charges c JOIN tabs t ON t.id = c.tab_id WHERE t.party_id = ?`,
    )
    .all(partyId) as {
    kind: string;
    ref_type: string | null;
    amount_minor: number;
    voided_at: number | null;
    user_id: string | null;
    tab_kind: string;
    table_session_id: number | null;
    tab_status: string;
    tab_id: number;
  }[];
  const payments = db
    .prepare(
      `SELECT p.method, p.amount_minor, p.voided_at, p.for_user_id, p.external_receipt_no, p.tab_id, t.table_session_id, t.user_id
       FROM payments p JOIN tabs t ON t.id = p.tab_id WHERE t.party_id = ?`,
    )
    .all(partyId) as {
    method: string;
    amount_minor: number;
    voided_at: number | null;
    for_user_id: string | null;
    external_receipt_no: string | null;
    tab_id: number;
    table_session_id: number | null;
    user_id: string | null;
  }[];
  const liveCharges = charges.filter((row) => !row.voided_at);
  const livePayments = payments.filter((row) => !row.voided_at);
  const chargesByKind: Record<string, number> = {};
  for (const row of liveCharges) chargesByKind[row.kind] = (chargesByKind[row.kind] ?? 0) + row.amount_minor;
  const skips = liveCharges
    .filter((row) => row.ref_type === 'queue_skip')
    .reduce((sum, row) => sum + row.amount_minor, 0);
  const paymentsByMethod: Record<string, number> = {};
  for (const row of livePayments) paymentsByMethod[row.method] = (paymentsByMethod[row.method] ?? 0) + row.amount_minor;
  const peopleMap = new Map<string, { charges: number; payments: number }>();
  for (const row of liveCharges) {
    if (!row.user_id) continue;
    const slot = peopleMap.get(row.user_id) ?? { charges: 0, payments: 0 };
    slot.charges += row.amount_minor;
    peopleMap.set(row.user_id, slot);
  }
  for (const row of livePayments) {
    const userId = row.for_user_id || row.user_id;
    if (!userId) continue;
    const slot = peopleMap.get(userId) ?? { charges: 0, payments: 0 };
    slot.payments += row.amount_minor;
    peopleMap.set(userId, slot);
  }
  const people = [...peopleMap.entries()].map(([userId, slot]) => {
    const user = db.prepare('SELECT nickname FROM users WHERE id = ?').get(userId) as { nickname: string } | undefined;
    return { userId, nickname: user?.nickname ?? 'Guest', charges: slot.charges, payments: slot.payments, balance: slot.charges - slot.payments };
  });
  const chargeSum = liveCharges.reduce((sum, row) => sum + row.amount_minor, 0);
  const paymentSum = livePayments.reduce((sum, row) => sum + row.amount_minor, 0);
  const writtenOffTabs = new Set(charges.filter((row) => row.tab_status === 'written_off').map((row) => row.tab_id));
  const writtenOff = [...writtenOffTabs].reduce((sum, tabId) => {
    const c = liveCharges.filter((row) => row.tab_id === tabId).reduce((inner, row) => inner + row.amount_minor, 0);
    const p = livePayments.filter((row) => row.tab_id === tabId).reduce((inner, row) => inner + row.amount_minor, 0);
    return sum + Math.max(0, c - p);
  }, 0);
  const members = db
    .prepare(`SELECT status, count(*) AS n FROM party_members WHERE party_id = ? GROUP BY status`)
    .all(partyId) as { status: string; n: number }[];
  const count = (status: string) => members.find((row) => row.status === status)?.n ?? 0;
  const tokens = db
    .prepare(`SELECT reason, coalesce(sum(delta), 0) AS n FROM token_ledger WHERE party_id = ? GROUP BY reason`)
    .all(partyId) as { reason: string; n: number }[];
  const token = (reason: string) => tokens.find((row) => row.reason === reason)?.n ?? 0;
  const tableMap = new Map<number, { charges: number; payments: number; receiptNos: string[] }>();
  for (const row of liveCharges) {
    if (row.table_session_id == null) continue;
    const slot = tableMap.get(row.table_session_id) ?? { charges: 0, payments: 0, receiptNos: [] };
    slot.charges += row.amount_minor;
    tableMap.set(row.table_session_id, slot);
  }
  for (const row of livePayments) {
    if (row.table_session_id == null) continue;
    const slot = tableMap.get(row.table_session_id) ?? { charges: 0, payments: 0, receiptNos: [] };
    slot.payments += row.amount_minor;
    if (row.external_receipt_no) slot.receiptNos.push(row.external_receipt_no);
    tableMap.set(row.table_session_id, slot);
  }
  const tables = [...tableMap.entries()].map(([sessionId, slot]) => {
    const label = db
      .prepare(
        `SELECT t.label FROM table_sessions s JOIN tables t ON t.id = s.table_id WHERE s.id = ?`,
      )
      .get(sessionId) as { label: string } | undefined;
    return {
      label: label?.label ?? `Table ${sessionId}`,
      charges: slot.charges,
      payments: slot.payments,
      balance: slot.charges - slot.payments,
      receiptNos: slot.receiptNos,
    };
  });
  const productRows = db
    .prepare(
      `SELECT oi.name_snapshot, sum(oi.qty) AS qty, sum(oi.line_total_minor) AS value
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.party_id = ? AND o.status != 'cancelled' GROUP BY oi.product_id`,
    )
    .all(partyId) as { name_snapshot: string; qty: number; value: number }[];
  return {
    version: 1,
    venue: settings.get('venue_name'),
    event: {
      id: partyId,
      name: party?.name ?? null,
      mode: party?.mode ?? 'jukebox',
      startedAt: party?.started_at ?? null,
      closedAt: party?.closed_at ?? null,
    },
    guests: { approved: count('approved'), kicked: count('kicked'), banned: count('banned') },
    money: {
      chargesByKind,
      paymentsByMethod,
      outstanding: people.filter((person) => person.balance > 0).reduce((sum, person) => sum + person.balance, 0),
      writtenOff,
      tips: chargesByKind.tip ?? 0,
      skips,
    },
    people: people.sort((a, b) => b.balance - a.balance),
    tables,
    products: productRows.map((row) => {
      let name = row.name_snapshot;
      try {
        const parsed = JSON.parse(row.name_snapshot) as { en?: string };
        name = parsed.en || name;
      } catch {
        /* snapshot may already be plain text */
      }
      return { name, qty: row.qty, value: row.value };
    }),
    tokens: {
      purchased: token('purchase'),
      spent: Math.abs(token('spend')),
      gifted: token('grant'),
      expired: Math.abs(token('expire')),
    },
    invariant: { charges: chargeSum, payments: paymentSum, owed: chargeSum - paymentSum },
  };
}

export function reportCsv(report: EventReport): { name: string; body: string }[] {
  const cell = (value: string | number) => neutraliseFormula(String(value));
  const summary = [
    'field,value',
    `charges,${report.invariant.charges}`,
    `payments,${report.invariant.payments}`,
    `owed,${report.invariant.owed}`,
    `written_off,${report.money.writtenOff}`,
  ].join('\n');
  const people = ['nickname,charges,payments,balance', ...report.people.map((person) => [cell(person.nickname), person.charges, person.payments, person.balance].join(','))].join('\n');
  const products = ['name,qty,value', ...report.products.map((product) => [cell(product.name), product.qty, product.value].join(','))].join('\n');
  const tables = [
    'label,charges,payments,balance,receipts',
    ...report.tables.map((table) =>
      [cell(table.label), table.charges, table.payments, table.balance, cell(table.receiptNos.join(' '))].join(','),
    ),
  ].join('\n');
  return [
    { name: 'summary.csv', body: `\uFEFF${summary}\n` },
    { name: 'people.csv', body: `\uFEFF${people}\n` },
    { name: 'tables.csv', body: `\uFEFF${tables}\n` },
    { name: 'products.csv', body: `\uFEFF${products}\n` },
  ];
}
