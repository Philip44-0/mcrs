import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { REQUEST_QUEUE, type QueueResult } from '@mcrs/core-client';
import type { SendOrderRequest } from '@mcrs/shared';
import { BillStore } from './bill.store';
import { DraftService } from './draft.service';

const ORDERS_URL = /^\/api\/orders\/bills\/([^/]+)\/orders$/;

/** Where an order of a table is sent. */
export const ordersUrl = (tableId: string) =>
  `/api/orders/bills/${encodeURIComponent(tableId)}/orders`;

/**
 * Orders and the offline queue (spec 13.3, 13.8). With the `pwa` module (`REQUEST_QUEUE`), an order
 * that got no answer is handed to the queue, which sends it again (same id) when the connection is
 * back. Its answer comes back here, also after the app was closed and opened again: accepted takes
 * the lines off the draft, refused keeps them and remembers why for the bill view. Without the queue
 * nothing changes: the waiter taps "Send again".
 */
@Injectable()
export class OrderQueue {
  private readonly queue = inject(REQUEST_QUEUE, { optional: true });
  private readonly draft = inject(DraftService);
  private readonly store = inject(BillStore);
  private readonly refusals = signal<Record<string, unknown>>({});

  /** Whether an order without an answer is now sent again by itself. */
  get available(): boolean {
    return this.queue !== null && (this.queue.enabled?.() ?? true);
  }

  constructor() {
    this.queue?.results
      .pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((result) => this.answer(result));
  }

  /** Hands the table's pending order to the queue. */
  async enqueue(tableId: string, label: string, order: SendOrderRequest): Promise<void> {
    await this.queue?.enqueue({ id: order.id, url: ordersUrl(tableId), body: order, label });
  }

  /** Whether the table's pending order is in the queue. */
  queued(tableId: string): boolean {
    const id = this.draft.pending(tableId)?.id;
    return id !== undefined && (this.queue?.requests().some((r) => r.id === id) ?? false);
  }

  /** Why the queue's order for this table was refused (the server's error body), or null. */
  refusal(tableId: string): unknown {
    return this.refusals()[tableId] ?? null;
  }

  clearRefusal(tableId: string): void {
    if (!(tableId in this.refusals())) return;
    const { [tableId]: _gone, ...rest } = this.refusals();
    this.refusals.set(rest);
  }

  private answer(result: QueueResult): void {
    const match = ORDERS_URL.exec(result.url);
    if (match === null) return;
    const tableId = decodeURIComponent(match[1]!);
    // Only the order the draft still waits for: an older answer must not touch newer lines.
    if (this.draft.pending(tableId)?.id !== result.id) return;
    if (result.ok) {
      this.draft.confirmSend(tableId);
      this.clearRefusal(tableId);
    } else {
      this.draft.dropPending(tableId);
      this.refusals.update((all) => ({ ...all, [tableId]: result.body }));
    }
    void this.store.load(tableId);
  }
}
