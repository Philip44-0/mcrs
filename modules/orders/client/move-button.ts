import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BILL_CONTEXT, DIALOG_SERVICE, TranslatePipe, TranslateService } from '@mcrs/core-client';
import type { MoveResult, TableBill, WaiterTable } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { formatCents } from './bill.store';
import { DraftService } from './draft.service';
import { MoveSheet, type MoveSheetData } from './move-sheet';

/** Server error codes of moving a bill and the translation key that says it. */
const REFUSALS: Record<string, string> = {
  'orders.billPaid': 'orders.move.billPaid',
  'orders.tableNotFound': 'orders.move.unavailable',
  'orders.tableUnavailable': 'orders.move.unavailable',
};

/**
 * **Move** in `bill.footer.actions` (spec 13.3, step 8): the open bill goes to another table, or is
 * joined into the bill that table has. A sheet picks the table, a question confirms (a join names both
 * totals), the server moves the bill, and the waiter lands on the bill of the new table. The unsent
 * items of this phone go along (`DraftService.moveTo`). Not while an order is on its way.
 */
@Component({
  selector: 'mcrs-orders-move-button',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bill.billId() !== null || bill.newCount() > 0) {
      <button
        type="button"
        class="mcrs-orders-move"
        [disabled]="bill.pending() || busy()"
        (click)="start()"
      >
        {{ 'orders.move' | t }}
      </button>
      @if (error(); as key) {
        <p class="mcrs-orders-move-error" role="alert">{{ key | t }}</p>
      }
    }
  `,
  styles: `
    .mcrs-orders-move {
      width: 100%;
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-orders-move:disabled {
      opacity: 0.5;
    }
    .mcrs-orders-move-error {
      margin: var(--mcrs-space-2) 0 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class MoveButton {
  protected readonly bill = inject(BILL_CONTEXT);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly draft = inject(DraftService);
  private readonly translate = inject(TranslateService);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async start(): Promise<void> {
    // Without an open bill only the unsent items of this phone move (nothing is on the server).
    const billId = this.bill.billId();
    if (this.busy() || (billId === null && this.bill.newCount() === 0)) return;
    const t = (key: string, params?: Record<string, string>) => this.translate.t(key, params);
    const fromId = this.bill.tableId();
    const from = this.bill.tableLabel() || fromId;
    this.error.set(null);
    this.busy.set(true);
    try {
      const to = await this.dialogs.open<WaiterTable, MoveSheetData>(MoveSheet, {
        title: t('orders.move.title'),
        size: 'small',
        data: { fromTableId: fromId },
      }).closed;
      if (to === undefined) return;
      const join = billId !== null && to.openBillId !== null;
      const ok = await this.dialogs.confirm(
        join
          ? {
              title: t('orders.move.join.title', { from, to: to.label }),
              message: t('orders.move.join.message', {
                from,
                fromTotal: formatCents(this.bill.sentCents()),
                to: to.label,
                toTotal: formatCents(await this.totalOf(to.id)),
              }),
              confirmLabel: t('orders.move.join.confirm'),
            }
          : {
              title:
                billId === null
                  ? t('orders.move.unsent.title', { from, to: to.label })
                  : t('orders.move.title.free', { from, to: to.label }),
              confirmLabel: t('orders.move.confirm'),
            },
      );
      if (!ok) return;
      try {
        if (billId !== null)
          await firstValueFrom(
            this.http.post<MoveResult>(`/api/orders/bills/${billId}/move`, { tableId: to.id }),
          );
      } catch (failure) {
        const code =
          failure instanceof HttpErrorResponse
            ? (failure.error as { error?: { code?: string } } | null)?.error?.code
            : undefined;
        this.error.set((code && REFUSALS[code]) || 'orders.move.failed');
        if (code === 'orders.billPaid') await this.bill.reload();
        return;
      }
      this.draft.moveTo(fromId, to.id);
      // The old table's bill leaves the history: the menu of the new table takes its place, and the
      // bill comes on top, so Back leads to the new table and not to the one the bill left.
      await this.router.navigate(['/waiter/t', to.id], { replaceUrl: true });
      await this.router.navigate(['/waiter/t', to.id, 'bill']);
    } catch {
      this.error.set('orders.move.failed');
    } finally {
      this.busy.set(false);
    }
  }

  /** What the bill of the other table adds up to now (for the question before joining). */
  private async totalOf(tableId: string): Promise<number> {
    const answer = await firstValueFrom(this.http.get<TableBill>(`/api/orders/bills/${tableId}`));
    return (answer.bill?.lines ?? []).reduce((sum, line) => sum + line.qty * line.priceCents, 0);
  }
}
