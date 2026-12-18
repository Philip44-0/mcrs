import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import type { DraftItem, OrderDraft } from '@mcrs/core-client';
import { createId, type SendOrderRequest } from '@mcrs/shared';

/** One line of a draft: an item with the name and price it had when it was added. */
export interface DraftLine {
  itemId: string;
  name: string;
  priceCents: number;
  qty: number;
  note?: string;
  /** The top-level category it was picked in (quick notes are offered per category). */
  categoryId?: string;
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

/** Where the orders on their way to the server are kept (one per table, until it is confirmed). */
export const PENDING_KEY = 'mcrs.orders.pending';

type Pending = Record<string, SendOrderRequest>;

function readPending(text: string | null): Pending {
  try {
    const value = JSON.parse(text ?? '{}') as unknown;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    const pending: Pending = {};
    for (const [tableId, order] of Object.entries(value as Record<string, SendOrderRequest>)) {
      const good =
        typeof order?.id === 'string' &&
        Array.isArray(order.lines) &&
        order.lines.length > 0 &&
        order.lines.every(
          (line) =>
            typeof line?.itemId === 'string' &&
            Number.isInteger(line.qty) &&
            line.qty > 0 &&
            (line.note === undefined || typeof line.note === 'string'),
        );
      if (good) pending[tableId] = order;
    }
    return pending;
  } catch {
    return {};
  }
}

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

function loadPending(): Pending {
  try {
    return readPending(localStorage.getItem(PENDING_KEY));
  } catch {
    return {};
  }
}

function store(key: string, value: object): void {
  try {
    if (Object.keys(value).length > 0) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // storage full or not allowed: it still works until the page is closed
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
  private readonly pendingOrders = signal<Pending>(loadPending());

  constructor() {
    if (typeof window === 'undefined') return;
    const follow = (event: StorageEvent) => {
      if (event.key === DRAFTS_KEY) this.drafts.set(read(event.newValue));
      if (event.key === PENDING_KEY) this.pendingOrders.set(readPending(event.newValue));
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
      ...(item.categoryId === undefined ? {} : { categoryId: item.categoryId }),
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

  /**
   * Puts the draft of one table on another one (its bill moved there): the lines come after the ones
   * the other table has, and lines with the same item and note join. The first table's draft is gone.
   */
  moveTo(fromId: string, toId: string): void {
    const lines = this.lines(fromId);
    if (fromId === toId || lines.length === 0) return;
    this.save(toId, merged([...this.lines(toId), ...lines]));
    this.save(fromId, []);
  }

  /**
   * Puts only some pieces of the draft of one table on another (a part of the bill moved there):
   * `parts` names lines (`lineKey`) and how many pieces of each, at most what the line has. The rest
   * stays; the pieces join the target's lines like in `moveTo`.
   */
  moveParts(fromId: string, toId: string, parts: Array<{ key: string; qty: number }>): void {
    if (fromId === toId) return;
    const taking = new Map(parts.map((part) => [part.key, part.qty]));
    const taken: DraftLine[] = [];
    const left: DraftLine[] = [];
    for (const line of this.lines(fromId)) {
      const qty = Math.min(line.qty, taking.get(lineKey(line)) ?? 0);
      if (qty > 0) taken.push({ ...line, qty });
      if (line.qty - qty > 0) left.push({ ...line, qty: line.qty - qty });
    }
    if (taken.length === 0) return;
    this.save(toId, merged([...this.lines(toId), ...taken]));
    this.save(fromId, left);
  }

  /** Forgets the table's draft. */
  clear(tableId: string): void {
    this.save(tableId, []);
  }

  // ------------------------------------------------------------- sending (spec 13.3, step 5)

  /** The order of the table that was sent but not confirmed by the server yet, or null. */
  pending(tableId: string): SendOrderRequest | null {
    return this.pendingOrders()[tableId] ?? null;
  }

  /**
   * The order to send now. An order that is still unconfirmed is sent again exactly as before, with
   * the same id, so the server can recognise it. Otherwise a new order with a new id (UUIDv7) is made
   * from the draft and kept as pending before it leaves the phone. Null when there is nothing to send.
   */
  beginSend(tableId: string): SendOrderRequest | null {
    const pending = this.pending(tableId);
    if (pending !== null) return pending;
    const lines = this.lines(tableId);
    if (lines.length === 0) return null;
    const order: SendOrderRequest = {
      id: createId(),
      lines: lines.map((line) => ({
        itemId: line.itemId,
        qty: line.qty,
        ...(line.note === undefined ? {} : { note: line.note }),
      })),
    };
    this.setPending(tableId, order);
    return order;
  }

  /**
   * The server confirmed the pending order: its lines leave the draft. Lines added while it was on its
   * way stay (only the sent quantities are taken off).
   */
  confirmSend(tableId: string): void {
    const pending = this.pending(tableId);
    if (pending === null) return;
    const sent = new Map<string, number>();
    for (const line of pending.lines)
      sent.set(lineKey(line), (sent.get(lineKey(line)) ?? 0) + line.qty);
    this.save(
      tableId,
      this.lines(tableId)
        .map((line) => {
          const taken = Math.min(line.qty, sent.get(lineKey(line)) ?? 0);
          sent.set(lineKey(line), (sent.get(lineKey(line)) ?? 0) - taken);
          return { ...line, qty: line.qty - taken };
        })
        .filter((line) => line.qty > 0),
    );
    this.setPending(tableId, null);
  }

  /** The server refused the pending order, so nothing was stored: the next sending starts afresh. */
  dropPending(tableId: string): void {
    this.setPending(tableId, null);
  }

  private setPending(tableId: string, order: SendOrderRequest | null): void {
    const next = { ...this.pendingOrders() };
    if (order === null) delete next[tableId];
    else next[tableId] = order;
    this.pendingOrders.set(next);
    store(PENDING_KEY, next);
  }

  private save(tableId: string, lines: DraftLine[]): void {
    const next = { ...this.drafts() };
    if (lines.length > 0) next[tableId] = lines;
    else delete next[tableId];
    this.drafts.set(next);
    store(DRAFTS_KEY, next);
  }
}
