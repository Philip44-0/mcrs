import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal, type Signal } from '@angular/core';
import type { TableBill } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** "3.50" for 350 cents. Without a currency sign; the currency comes from the installation's config. */
export function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** What the client knows of a table's bill on the server: loading, loaded, or failed. */
export type BillState =
  { status: 'loading' } | { status: 'loaded'; value: TableBill } | { status: 'failed' };

/**
 * The open bills of the tables as the server has them (`GET /api/orders/bills/:tableId`): the sent
 * lines. Shared by the bill bar and the bill view, so a table is loaded once and both show the same.
 */
@Injectable()
export class BillStore {
  private readonly http = inject(HttpClient);
  private readonly states = new Map<string, ReturnType<typeof signal<BillState>>>();

  /** The state of a table's bill; loads it the first time it is asked for. */
  bill(tableId: string): Signal<BillState> {
    let state = this.states.get(tableId);
    if (state === undefined) {
      state = signal<BillState>({ status: 'loading' });
      this.states.set(tableId, state);
      void this.load(tableId);
    }
    return state.asReadonly();
  }

  /** Loads a table's bill again (for example after sending). */
  async load(tableId: string): Promise<void> {
    let state = this.states.get(tableId);
    if (state === undefined) {
      state = signal<BillState>({ status: 'loading' });
      this.states.set(tableId, state);
    }
    try {
      const value = await firstValueFrom(
        this.http.get<TableBill>(`/api/orders/bills/${encodeURIComponent(tableId)}`),
      );
      state.set({ status: 'loaded', value });
    } catch {
      state.set({ status: 'failed' });
    }
  }

  /** The sum of the sent lines in cents (0 while loading or without a bill). */
  sentCents(tableId: string): number {
    const state = this.bill(tableId)();
    if (state.status !== 'loaded' || state.value.bill === null) return 0;
    return state.value.bill.lines.reduce((sum, line) => sum + line.qty * line.priceCents, 0);
  }
}
