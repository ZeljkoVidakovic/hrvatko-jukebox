export interface Bubble {
  type: string;
  id: number;
}

export interface TableFacts {
  open: boolean;
  billRequested: boolean;
  newOrders: number;
  acceptedOrders: number;
  balanceMinor: number;
  notifications: Bubble[];
}

export type TableVisual = 'free' | 'occupied' | 'new_orders' | 'bill' | 'attention';

export function deriveTableState(facts: TableFacts): {
  state: TableVisual;
  openOrders: number;
  newOrders: number;
  tabValueMinor: number;
  bubbles: Bubble[];
  overflow: number;
} {
  const bubbles = facts.notifications.slice(0, 3);
  const overflow = Math.max(0, facts.notifications.length - bubbles.length);
  let state: TableVisual = 'free';
  if (facts.open) state = 'occupied';
  if (facts.notifications.some((item) => item.type.startsWith('message') || item.type.startsWith('join') || item.type.startsWith('call'))) {
    state = 'attention';
  }
  if (facts.newOrders > 0) state = 'new_orders';
  if (facts.billRequested) state = 'bill';
  return {
    state,
    openOrders: facts.newOrders + facts.acceptedOrders,
    newOrders: facts.newOrders,
    tabValueMinor: facts.balanceMinor,
    bubbles,
    overflow,
  };
}
