import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  BILL_CONTEXT,
  DIALOG_SERVICE,
  FeatureFlags,
  TranslatePipe,
  TranslateService,
} from '@mcrs/core-client';
import { isRowDiscount, mergeLines, type MoveResult, type TableBill } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { formatCents } from './bill.store';
import { DraftService, lineKey } from './draft.service';
import { MoveSheet, type MoveRow, type MovePick, type MoveSheetData } from './move-sheet';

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
    @if (flags.on('orders.move') && (bill.billId() !== null || bill.newCount() > 0)) {
      <button
        type="button"
        class="mcrs-orders-move"
        [disabled]="bill.pending() || busy()"
        (click)="start()"
      >
        {{ 'orders.move' | t }}
      </button>
      @if (done(); as text) {
        <p class="mcrs-orders-move-done" role="status">{{ text }}</p>
      }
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
    .mcrs-orders-move-done {
      margin: var(--mcrs-space-2) 0 0;
      font-weight: 600;
    }
    .mcrs-orders-move-error {
      margin: var(--mcrs-space-2) 0 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class MoveButton {
  protected readonly bill = inject(BILL_CONTEXT);
  protected readonly flags = inject(FeatureFlags);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly draft = inject(DraftService);
  private readonly translate = inject(TranslateService);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** After a part moved: what moved where, until the next action. */
  protected readonly done = signal<string | null>(null);

  protected async start(): Promise<void> {
    const billId = this.bill.billId();
    if (this.busy() || (billId === null && this.bill.newCount() === 0)) return;
    const t = (key: string, params?: Record<string, string>) => this.translate.t(key, params);
    const fromId = this.bill.tableId();
    const from = this.bill.tableLabel() || fromId;
    this.error.set(null);
    this.done.set(null);
    this.busy.set(true);
    try {
      const picked = await this.dialogs.open<MovePick, MoveSheetData>(MoveSheet, {
        title: t('orders.move.title'),
        size: 'small',
        data: {
          fromTableId: fromId,
          sent: this.sentRows(),
          lines: [...this.bill.sentLines()],
          unsent: this.unsentRows(fromId),
        },
      }).closed;
      if (picked === undefined) return;
      const { table: to, sent, unsent } = picked;
      // Without an open bill only unsent items can move (nothing is on the server).
      const wholeBill = billId !== null && sent === null;
      const partBill = billId !== null && sent !== null && sent.length > 0;
      const everything = !partBill && unsent === null;
      const money = formatCents(picked.totalCents);
      const join = billId !== null && to.openBillId !== null;
      const ok = await this.dialogs.confirm(
        partBill
          ? {
              title: t('orders.move.part.title', { from, to: to.label }),
              message: t(
                to.openBillId !== null
                  ? 'orders.move.part.joinMessage'
                  : 'orders.move.part.message',
                { count: String(picked.count), total: money, from, to: to.label },
              ),
              confirmLabel: t('orders.move.confirm'),
            }
          : wholeBill && join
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
                title: wholeBill
                  ? t('orders.move.title.free', { from, to: to.label })
                  : unsent === null
                    ? t('orders.move.unsent.title', { from, to: to.label })
                    : t('orders.move.unsentSome.title', { from, to: to.label }),
                confirmLabel: t('orders.move.confirm'),
              },
      );
      if (!ok) return;
      if (wholeBill || partBill) {
        try {
          await firstValueFrom(
            this.http.post<MoveResult>(`/api/orders/bills/${billId}/move`, {
              tableId: to.id,
              ...(partBill ? { lines: sent } : {}),
            }),
          );
        } catch (failure) {
          const code =
            failure instanceof HttpErrorResponse
              ? (failure.error as { error?: { code?: string } } | null)?.error?.code
              : undefined;
          this.error.set((code && REFUSALS[code]) || 'orders.move.failed');
          if (
            code === 'orders.billPaid' ||
            code === 'orders.partTooMany' ||
            code === 'orders.lineNotFound'
          )
            await this.bill.reload();
          return;
        }
      }
      if (unsent === null) this.draft.moveTo(fromId, to.id);
      else if (unsent.length > 0) this.draft.moveParts(fromId, to.id, unsent);
      if (everything) {
        // The old table's bill leaves the history: the menu of the new table takes its place, and the
        // bill comes on top, so Back leads to the new table and not to the one the bill left.
        await this.router.navigate(['/waiter/t', to.id], { replaceUrl: true });
        await this.router.navigate(['/waiter/t', to.id, 'bill']);
      } else {
        // The rest is still here: stay, and say what moved where.
        if (partBill) await this.bill.reload();
        this.done.set(t('orders.move.done', { count: String(picked.count), to: to.label }));
      }
    } catch {
      this.error.set('orders.move.failed');
    } finally {
      this.busy.set(false);
    }
  }

  /** The sent lines as rows (the same item from several orders is one row, as on the bill). */
  private sentRows(): MoveRow[] {
    const stored = new Map(this.bill.sentLines().map((line) => [line.id, line.qty]));
    // A discount on a row goes along with its pieces; one on the whole bill can be chosen (spec 13.11).
    const lines = this.bill.sentLines().filter((line) => !isRowDiscount(line));
    return mergeLines(lines.map((line) => ({ ...line, lineIds: [line.id] }))).map((row) => ({
      key: row.lineIds.join(','),
      name:
        row.kind === 'discount'
          ? this.translate.t('orders.discountLine', { reason: row.name })
          : row.name,
      ...(row.kind === 'discount' ? { discount: true } : {}),
      priceCents: row.priceCents,
      qty: row.qty,
      lines: row.lineIds.map((id) => ({ id, qty: stored.get(id) ?? 0 })),
    }));
  }

  private unsentRows(tableId: string): MoveRow[] {
    return this.draft.lines(tableId).map((line) => ({
      key: lineKey(line),
      name: line.note ? `${line.name} (${line.note})` : line.name,
      priceCents: line.priceCents,
      qty: line.qty,
      lines: [],
    }));
  }

  /** What the bill of the other table adds up to now (for the question before joining). */
  private async totalOf(tableId: string): Promise<number> {
    const answer = await firstValueFrom(this.http.get<TableBill>(`/api/orders/bills/${tableId}`));
    return (answer.bill?.lines ?? []).reduce((sum, line) => sum + line.qty * line.priceCents, 0);
  }
}
