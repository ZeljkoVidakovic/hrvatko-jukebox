import type { SettingsService } from './settings.js';

export type StaffRole = 'waiter' | 'admin' | 'owner';
export type ActorRole = 'guest' | StaffRole;

/** Capabilities checked by requireCapability. Waiter flags widen a few of them. */
export type Capability =
  | 'queue.control'
  | 'tokens.approve'
  | 'tokens.grant'
  | 'tokens.config'
  | 'members.decide'
  | 'members.ban'
  | 'tables.staff'
  | 'orders.manage'
  | 'payments.record'
  | 'payments.void'
  | 'products.edit'
  | 'products.availability'
  | 'floor.edit'
  | 'floor.view'
  | 'messages.staff'
  | 'sponsors.manage'
  | 'events.manage'
  | 'events.reopen'
  | 'staff.manage'
  | 'staff.admins'
  | 'reports.view'
  | 'reports.own'
  | 'sources.manage'
  | 'venue.edit'
  | 'venue.currency'
  | 'data.purge'
  | 'backup.run';

const RANK: Record<ActorRole, number> = { guest: 0, waiter: 1, admin: 2, owner: 3 };

const MIN_ROLE: Record<Capability, ActorRole> = {
  'queue.control': 'admin',
  'tokens.approve': 'admin',
  'tokens.grant': 'admin',
  'tokens.config': 'admin',
  'members.decide': 'waiter',
  'members.ban': 'admin',
  'tables.staff': 'waiter',
  'orders.manage': 'waiter',
  'payments.record': 'waiter',
  'payments.void': 'admin',
  'products.edit': 'admin',
  'products.availability': 'waiter',
  'floor.edit': 'admin',
  'floor.view': 'waiter',
  'messages.staff': 'waiter',
  'sponsors.manage': 'admin',
  'events.manage': 'admin',
  'events.reopen': 'owner',
  'staff.manage': 'admin',
  'staff.admins': 'owner',
  'reports.view': 'admin',
  'reports.own': 'waiter',
  'sources.manage': 'admin',
  'venue.edit': 'admin',
  'venue.currency': 'owner',
  'data.purge': 'owner',
  'backup.run': 'admin',
};

const WAITER_FLAG: Partial<Record<Capability, 'waiters_can_approve_tokens' | 'waiters_can_grant_tokens' | 'waiters_control_queue'>> = {
  'tokens.approve': 'waiters_can_approve_tokens',
  'tokens.grant': 'waiters_can_grant_tokens',
  'queue.control': 'waiters_control_queue',
};

export interface Actor {
  userId: string | null;
  staffId: string | null;
  role: ActorRole;
}

export function allows(role: ActorRole, capability: Capability, settings: SettingsService): boolean {
  if (RANK[role] >= RANK[MIN_ROLE[capability]]) return true;
  const flag = WAITER_FLAG[capability];
  return role === 'waiter' && flag != null && settings.get(flag) === true;
}

/** Table-host is a relationship, not a global role. Staff override via tables.staff. */
export function canManageTable(actor: Actor, hostUserId: string | null, settings: SettingsService): boolean {
  if (actor.staffId && allows(actor.role, 'tables.staff', settings)) return true;
  return actor.userId != null && actor.userId === hostUserId;
}
