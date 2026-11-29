import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import type { DraftItem, OrderDraft } from '@mcrs/core-client';

/** One line of a draft: an item with the name and price it had when it was added. */
export interface DraftLine {
  itemId: string;
  name: string;
  priceCents: number;
  qty: number;
  note?: string;
}

type Drafts = Record<string, DraftLine[]>;

/** Where the drafts of this browser are kept, so they survive a page refresh. */
export const DRAFTS_KEY = 'mcrs.orders.drafts';

const isLine = (value: unknown): value is DraftLine => {
  const line = value as DraftLine;
  return (
    typeof line === 'object' &&
    line !== null &&
    typeof line.itemId === 'string' &&
    typeof line.name === 'string' &&
    Number.isInteger(line.priceCents) &&
    Number.isInteger(line.qty) &&
    line.qty > 0 &&
    (line.note === undefined || typeof line.note === 'string')
  );
};

/** The stored drafts; anything damaged is left out instead of breaking the page. */
function read(text: string | null): Drafts {
  try {
    const value = JSON.parse(text ?? '{}') as unknown;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    const drafts: Drafts = {};
    for (const [tableId, lines] of Object.entries(value)) {
      const good = Array.isArray(lines) ? lines.filter(isLine) : [];
      if (good.length > 0) drafts[tableId] = good;
    }
    return drafts;
  } catch {
    return {};
  }
}

function load(): Drafts {
  try {
    return read(localStorage.getItem(DRAFTS_KEY));
  } catch {
    return {}; // storage not allowed: the draft lives as long as the page
  }
}

/**
 * The draft bills of all tables (spec 13.3): signals in memory, mirrored to local storage on every
 * change and restored on load. Nothing goes to the server until the order is sent. Other tabs of the
 * same browser follow through the `storage` event.
 */
@Injectable()
export class DraftService implements OrderDraft {
  private readonly drafts = signal<Drafts>(load());

  constructor() {
    if (typeof window === 'undefined') return;
    const follow = (event: StorageEvent) => {
      if (event.key === DRAFTS_KEY) this.drafts.set(read(event.newValue));
    };
    window.addEventListener('storage', follow);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('storage', follow));
  }

  /** The lines of a table's draft, in the order they were first added. */
  lines(tableId: string): DraftLine[] {
    return this.drafts()[tableId] ?? [];
  }

  add(tableId: string, item: DraftItem): void {
    const lines = this.lines(tableId);
    const existing = lines.find((line) => line.itemId === item.id);
    this.save(
      tableId,
      existing
        ? lines.map((line) => (line === existing ? { ...line, qty: line.qty + 1 } : line))
        : [...lines, { itemId: item.id, name: item.name, priceCents: item.priceCents, qty: 1 }],
    );
  }

  /** Changes the quantity of a line by `delta` (+1 or -1); at 0 the line is removed. */
  change(tableId: string, itemId: string, delta: number): void {
    const lines = this.lines(tableId);
    this.save(
      tableId,
      lines
        .map((line) => (line.itemId === itemId ? { ...line, qty: line.qty + delta } : line))
        .filter((line) => line.qty > 0),
    );
  }

  quantity(tableId: string, itemId: string): number {
    return this.lines(tableId).find((line) => line.itemId === itemId)?.qty ?? 0;
  }

  /** How many pieces the table's draft has. */
  count(tableId: string): number {
    return this.lines(tableId).reduce((sum, line) => sum + line.qty, 0);
  }

  /** The sum of the table's draft in cents. */
  totalCents(tableId: string): number {
    return this.lines(tableId).reduce((sum, line) => sum + line.qty * line.priceCents, 0);
  }

  /** Forgets the table's draft (after it was sent). */
  clear(tableId: string): void {
    this.save(tableId, []);
  }

  private save(tableId: string, lines: DraftLine[]): void {
    const next = { ...this.drafts() };
    if (lines.length > 0) next[tableId] = lines;
    else delete next[tableId];
    this.drafts.set(next);
    try {
      if (Object.keys(next).length > 0) localStorage.setItem(DRAFTS_KEY, JSON.stringify(next));
      else localStorage.removeItem(DRAFTS_KEY);
    } catch {
      // storage full or not allowed: the draft still works until the page is closed
    }
  }
}
