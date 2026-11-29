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

/** The longest note, in characters. */
export const MAX_NOTE = 200;

/**
 * What makes a line a line: the item and its note. Lines of the same item with different notes are kept
 * apart ("Cola" and "Cola, no ice").
 */
export function lineKey(line: Pick<DraftLine, 'itemId' | 'note'>): string {
  return `${line.itemId}\u0000${line.note ?? ''}`;
}

/** A note as it is kept: trimmed, at most MAX_NOTE characters; empty means no note. */
export function cleanNote(note: string | undefined | null): string | undefined {
  const text = [...(note ?? '').trim()].slice(0, MAX_NOTE).join('');
  return text === '' ? undefined : text;
}

/** Lines with the same item and note become one, at the place of the first. */
function merged(lines: DraftLine[]): DraftLine[] {
  const byKey = new Map<string, DraftLine>();
  for (const line of lines) {
    const key = lineKey(line);
    const first = byKey.get(key);
    byKey.set(key, first ? { ...first, qty: first.qty + line.qty } : line);
  }
  return [...byKey.values()];
}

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

function withNote(line: DraftLine, note: string | undefined): DraftLine {
  const { note: _old, ...rest } = line;
  return note === undefined ? rest : { ...rest, note };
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

  /** Adds one of the item to its line without a note (a tap in the menu). */
  add(tableId: string, item: DraftItem): void {
    const line: DraftLine = {
      itemId: item.id,
      name: item.name,
      priceCents: item.priceCents,
      qty: 1,
    };
    this.save(tableId, merged([...this.lines(tableId), line]));
  }

  /** Changes the quantity of a line (see `lineKey`) by `delta`; at 0 the line is removed. */
  change(tableId: string, key: string, delta: number): void {
    const lines = this.lines(tableId);
    this.save(
      tableId,
      lines
        .map((line) => (lineKey(line) === key ? { ...line, qty: line.qty + delta } : line))
        .filter((line) => line.qty > 0),
    );
  }

  /**
   * Gives a line a note (empty removes it). With `single`, only one piece of the line gets it and
   * becomes a line of its own. A line that ends up like another one is joined with it.
   */
  setNote(tableId: string, key: string, note: string | undefined, single = false): void {
    const text = cleanNote(note);
    const next: DraftLine[] = [];
    for (const line of this.lines(tableId)) {
      if (lineKey(line) !== key) next.push(line);
      else if (single && line.qty > 1)
        next.push({ ...line, qty: line.qty - 1 }, withNote({ ...line, qty: 1 }, text));
      else next.push(withNote(line, text));
    }
    this.save(tableId, merged(next));
  }

  /** How many of the item are in the table's draft, whatever their notes. */
  quantity(tableId: string, itemId: string): number {
    return this.lines(tableId)
      .filter((line) => line.itemId === itemId)
      .reduce((sum, line) => sum + line.qty, 0);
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
