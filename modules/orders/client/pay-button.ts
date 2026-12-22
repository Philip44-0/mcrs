import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BILL_CONTEXT, FeatureFlags, TranslatePipe } from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';
import { formatCents } from './bill.store';
import { DraftService } from './draft.service';
import {
  MAX_NOTE_NAME,
  MAX_TIP_CENTS,
  isRowDiscount,
  mergeLines,
  partTotalCents,
  type PayPart,
} from '@mcrs/shared';

/** Notes a guest often hands over, in whole units of the currency. */
const QUICK = [20, 50, 100];

/** "30", "30,5" or "30.50" in cents; null when empty, NaN when it is no amount. */
function parseAmount(text: string): number | null {
  const value = text.trim().replace(',', '.');
  if (value === '') return null;
  return /^\d{1,7}(\.\d{0,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN;
}

/**
 * "Pay" in the slot `bill.footer.actions` (spec 13.3, step 6): opens a panel with the total, two
 * optional amounts (what the guest pays with tip, and what was received) and the tip and change that
 * follow from them. "Paid" closes the bill (`POST /api/orders/bills/:billId/pay`); when there is
 * change it stays on screen until "Finished". Then back to the table selection, where the table is free
 * again. The two amounts, "Note" and the choice of items are switches (spec 11.7). Shown only when the table has an open bill; not while an order is still unconfirmed. New
 * lines that were not sent are named in the panel and discarded.
 *
 * Next to it, "Note" (step 7): a text field says who will pay, and the bill is closed under that name
 * without being paid (`POST …/note`).
 */
@Component({
  selector: 'mcrs-orders-pay-button',
  imports: [TranslatePipe, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #chooser>
      @if (partOn()) {
        <button
          type="button"
          class="mcrs-orders-pay-some"
          [attr.aria-pressed]="choosing()"
          (click)="toggleChoosing()"
        >
          {{
            (asking()
              ? choosing()
                ? 'orders.pay.all'
                : 'orders.pay.some'
              : choosing()
                ? 'orders.noteBill.all'
                : 'orders.noteBill.some'
            ) | t
          }}
        </button>
      }
      @if (choosing() && partOn()) {
        <ul class="mcrs-orders-parts">
          @for (row of rows(); track row.key; let index = $index) {
            <li class="mcrs-orders-part">
              <span class="mcrs-orders-part-name">
                {{
                  row.kind === 'discount'
                    ? ('orders.discountLine' | t: { reason: row.name })
                    : row.name
                }}
                <small>{{ money(row.priceCents) }}</small>
              </span>
              <button
                type="button"
                class="mcrs-orders-part-less"
                [attr.aria-label]="'orders.pay.less' | t: { name: row.name }"
                [disabled]="(chosen()[index] ?? 0) === 0"
                (click)="step(index, -1)"
              >
                −
              </button>
              <span class="mcrs-orders-part-qty">{{ chosen()[index] ?? 0 }} / {{ row.qty }}</span>
              <button
                type="button"
                class="mcrs-orders-part-more"
                [attr.aria-label]="'orders.pay.more' | t: { name: row.name }"
                [disabled]="(chosen()[index] ?? 0) >= row.qty"
                (click)="step(index, 1)"
              >
                +
              </button>
            </li>
          }
        </ul>
      }
    </ng-template>
    @if (error(); as key) {
      <p class="mcrs-orders-pay-error" role="alert">{{ key | t }}</p>
    }
    @if (partDone(); as part) {
      <p class="mcrs-orders-pay-part-done" role="status">
        @if (part.notedFor !== null) {
          {{ 'orders.pay.partNoted' | t: { amount: money(part.totalCents), name: part.notedFor } }}
        } @else {
          {{ 'orders.pay.partDone' | t: { amount: money(part.totalCents) } }}
        }
      </p>
    }
    @if (done(); as done) {
      <div class="mcrs-orders-note-panel mcrs-orders-pay-done" role="status">
        <p class="mcrs-orders-pay-big">
          <span>{{ 'orders.pay.change' | t }}</span>
          <strong>{{ money(done.changeCents) }}</strong>
        </p>
        <div class="mcrs-orders-close">
          <button type="button" class="mcrs-orders-pay-finish" (click)="leave()">
            {{ 'orders.pay.done' | t }}
          </button>
        </div>
      </div>
    } @else if (bill.billId()) {
      <div class="mcrs-orders-close">
        <button
          type="button"
          class="mcrs-orders-pay"
          [attr.aria-expanded]="asking()"
          [disabled]="bill.pending() || paying()"
          (click)="open('pay')"
        >
          {{ (paying() ? 'orders.paying' : 'orders.pay') | t }}
        </button>
        @if (flags.on('orders.note')) {
          <button
            type="button"
            class="mcrs-orders-note-open"
            [attr.aria-expanded]="noting()"
            [disabled]="bill.pending() || paying()"
            (click)="open('note')"
          >
            {{ 'orders.noteBill' | t }}
          </button>
        }
      </div>
      @if (asking()) {
        <form
          class="mcrs-orders-note-panel mcrs-orders-pay-panel"
          (submit)="$event.preventDefault(); pay()"
        >
          <p class="mcrs-orders-pay-big mcrs-orders-pay-total">
            <span>{{ 'orders.pay.total' | t }}</span>
            <strong>{{ money(total()) }}</strong>
          </p>
          <ng-container *ngTemplateOutlet="chooser" />
          @if (flags.on('orders.payAmounts')) {
            <label>
              <span>{{ 'orders.pay.agreed' | t }}</span>
              <input
                class="mcrs-orders-pay-agreed"
                inputmode="decimal"
                autocomplete="off"
                [value]="agreed()"
                (input)="agreed.set($any($event.target).value)"
              />
            </label>
            <label>
              <span>{{ 'orders.pay.received' | t }}</span>
              <input
                class="mcrs-orders-pay-received"
                inputmode="decimal"
                autocomplete="off"
                [value]="received()"
                (input)="received.set($any($event.target).value)"
              />
            </label>
            <div class="mcrs-orders-quick">
              <button type="button" (click)="received.set(money(amounts().dueCents))">
                {{ 'orders.pay.exact' | t }}
              </button>
              @for (value of quick; track value) {
                <button type="button" (click)="received.set('' + value)">{{ value }}</button>
              }
            </div>
            @if (amounts().error; as key) {
              <p class="mcrs-orders-pay-error" role="alert">{{ key | t }}</p>
            } @else {
              @if (amounts().tipCents > 0) {
                <p class="mcrs-orders-pay-big mcrs-orders-pay-tip">
                  <span>{{ 'orders.pay.tip' | t }}</span>
                  <strong>{{ money(amounts().tipCents) }}</strong>
                </p>
              }
              @if (amounts().changeCents !== null) {
                <p class="mcrs-orders-pay-big mcrs-orders-pay-change">
                  <span>{{ 'orders.pay.change' | t }}</span>
                  <strong>{{ money(amounts().changeCents!) }}</strong>
                </p>
              }
            }
          }
          @if (bill.newCount() > 0) {
            <p class="mcrs-orders-pay-error">
              {{ 'orders.payUnsent' | t: { count: bill.newCount() } }}
            </p>
          }
          <div class="mcrs-orders-close">
            <button
              type="button"
              class="mcrs-orders-pay-confirm"
              (click)="pay()"
              [disabled]="
                amounts().error !== null ||
                bill.pending() ||
                paying() ||
                (choosing() && chosenCount() === 0)
              "
            >
              {{ 'orders.payConfirm' | t }}
            </button>
            <button type="button" class="mcrs-orders-pay-cancel" (click)="asking.set(false)">
              {{ 'orders.payCancel' | t }}
            </button>
          </div>
        </form>
      }
      @if (noting() && flags.on('orders.note')) {
        <form class="mcrs-orders-note-panel" (submit)="$event.preventDefault(); note()">
          @if (choosing()) {
            <p class="mcrs-orders-pay-big mcrs-orders-pay-total">
              <span>{{ 'orders.pay.total' | t }}</span>
              <strong>{{ money(total()) }}</strong>
            </p>
          }
          <ng-container *ngTemplateOutlet="chooser" />
          <label>
            <span>{{ 'orders.noteBill.who' | t }}</span>
            <input
              class="mcrs-orders-note-name"
              autocomplete="off"
              [maxLength]="maxName"
              [value]="payer()"
              (input)="payer.set($any($event.target).value)"
            />
          </label>
          <p>{{ (choosing() ? 'orders.noteBill.hintPart' : 'orders.noteBill.hint') | t }}</p>
          @if (bill.newCount() > 0) {
            <p class="mcrs-orders-pay-error">
              {{ 'orders.payUnsent' | t: { count: bill.newCount() } }}
            </p>
          }
          <div class="mcrs-orders-close">
            <button
              type="button"
              class="mcrs-orders-note-confirm"
              [disabled]="
                payer().trim() === '' ||
                bill.pending() ||
                paying() ||
                (choosing() && chosenCount() === 0)
              "
              (click)="note()"
            >
              {{ 'orders.noteBill.confirm' | t }}
            </button>
            <button type="button" class="mcrs-orders-note-cancel" (click)="noting.set(false)">
              {{ 'orders.payCancel' | t }}
            </button>
          </div>
        </form>
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-close {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-close button {
      min-height: calc(var(--mcrs-tap-target) + var(--mcrs-space-2));
      border: 2px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-accent);
      font: inherit;
      font-size: 1.125rem;
      font-weight: 700;
    }
    .mcrs-orders-close .mcrs-orders-pay:only-child {
      grid-column: 1 / -1;
    }
    .mcrs-orders-close button:disabled {
      opacity: 0.5;
    }
    .mcrs-orders-note-panel {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-note-panel label {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 600;
    }
    .mcrs-orders-note-panel input {
      box-sizing: border-box;
      width: 100%;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: max(16px, var(--mcrs-font-size-base));
    }
    .mcrs-orders-note-panel p {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-note-panel p.mcrs-orders-pay-error,
    .mcrs-orders-note-panel p.mcrs-orders-pay-big {
      display: flex;
      justify-content: space-between;
      color: var(--mcrs-color-text);
      font-size: 1.25rem;
    }
    .mcrs-orders-quick {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-quick button {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-orders-pay-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-orders-pay-some {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-orders-parts {
      display: grid;
      gap: var(--mcrs-space-1);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-orders-part {
      display: grid;
      grid-template-columns: 1fr auto auto auto;
      align-items: center;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-part-name small {
      display: block;
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-part button {
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: 1.25rem;
    }
    .mcrs-orders-part button:disabled {
      opacity: 0.4;
    }
    .mcrs-orders-part-qty {
      min-width: 3.5rem;
      text-align: center;
    }
    .mcrs-orders-pay-part-done {
      margin: 0;
      color: var(--mcrs-color-text);
      font-weight: 600;
    }
  `,
})
export class PayButton {
  protected readonly bill = inject(BILL_CONTEXT);
  protected readonly flags = inject(FeatureFlags);
  private readonly draft = inject(DraftService);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  protected readonly paying = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Whether the field for who will pay is open. */
  protected readonly noting = signal(false);
  protected readonly payer = signal('');
  protected readonly maxName = MAX_NOTE_NAME;
  /** Whether the panel for paying is open. */
  protected readonly asking = signal(false);
  protected readonly agreed = signal('');
  protected readonly received = signal('');
  /** After paying with change: what to give back (and whether only a part was paid). */
  protected readonly done = signal<{ changeCents: number; part: boolean } | null>(null);
  /** Whether the pieces to pay are chosen (a part of the bill), instead of everything. */
  protected readonly choosing = signal(false);
  /** How many pieces of each row are chosen, by the row's place. */
  protected readonly chosen = signal<number[]>([]);
  /** After a part was paid: what was paid, until the next action. */
  protected readonly partDone = signal<{ totalCents: number; notedFor: string | null } | null>(
    null,
  );

  /** The sent lines as rows (the same item from several orders is one row, as on the bill). */
  protected readonly rows = computed(() =>
    // A discount on a row goes along with its pieces and cannot be chosen; one on the whole bill can.
    mergeLines(
      this.bill
        .sentLines()
        .filter((line) => !isRowDiscount(line))
        .map((line) => ({ ...line, lineIds: [line.id] })),
    ).map((row) => ({ ...row, key: row.lineIds.join(',') })),
  );
  protected readonly chosenCount = computed(() => this.chosen().reduce((sum, qty) => sum + qty, 0));
  /** What is paid now: the chosen pieces, or the whole bill. */
  protected readonly total = computed(() =>
    this.choosing()
      ? partTotalCents(this.bill.sentLines(), this.chosenPieces())
      : this.bill.sentCents(),
  );
  protected readonly quick = QUICK;
  protected readonly money = formatCents;

  /** Tip and change that follow from the two fields, or why they do not fit. */
  protected readonly amounts = computed(() => {
    const total = this.total();
    // Switched off (#240): the fields are not there, so nothing typed before counts.
    const on = this.flags.on('orders.payAmounts');
    const agreed = on ? parseAmount(this.agreed()) : null;
    const received = on ? parseAmount(this.received()) : null;
    const due = agreed ?? total;
    const error =
      Number.isNaN(agreed) || Number.isNaN(received) || due - total > MAX_TIP_CENTS
        ? 'orders.pay.badAmount'
        : due < total
          ? 'orders.pay.agreedLow'
          : received !== null && received < due
            ? 'orders.pay.receivedLow'
            : null;
    return {
      error,
      dueCents: Number.isNaN(due) ? total : due,
      tipCents: error === null ? due - total : 0,
      changeCents: error === null && received !== null ? received - due : null,
    };
  });

  /** Opens or closes one of the two panels; the other one closes. */
  protected open(panel: 'pay' | 'note'): void {
    const [it, other] = panel === 'pay' ? [this.asking, this.noting] : [this.noting, this.asking];
    it.set(!it());
    other.set(false);
    this.agreed.set('');
    this.received.set('');
    this.choosing.set(false);
    this.chosen.set([]);
    this.partDone.set(null);
  }

  /** Whether choosing items is offered here: paying and noting a part are two switches (#233). */
  protected partOn(): boolean {
    return this.flags.on(this.asking() ? 'orders.payPart' : 'orders.notePart');
  }

  protected toggleChoosing(): void {
    this.choosing.set(!this.choosing());
    this.chosen.set([]);
    this.agreed.set('');
    this.received.set('');
  }

  protected step(index: number, by: 1 | -1): void {
    const row = this.rows()[index];
    if (row === undefined) return;
    const next = [...this.chosen()];
    next[index] = Math.max(0, Math.min(row.qty, (next[index] ?? 0) + by));
    this.chosen.set(next);
  }

  /** How many pieces of each stored line are chosen: a row's pieces come from its lines one after the other. */
  private chosenPieces(): Map<string, number> {
    const pieces = new Map<string, number>();
    const stored = new Map(this.bill.sentLines().map((line) => [line.id, line.qty]));
    this.rows().forEach((row, index) => {
      let left = this.chosen()[index] ?? 0;
      for (const lineId of row.lineIds) {
        if (left === 0) break;
        const take = Math.min(left, stored.get(lineId) ?? 0);
        if (take > 0) pieces.set(lineId, take);
        left -= take;
      }
    });
    return pieces;
  }

  /**
   * The chosen pieces as parts of stored lines. Null when nothing is chosen or everything is (then
   * the whole bill is paid).
   */
  private parts(): PayPart[] | null {
    const parts = [...this.chosenPieces()].map(([lineId, qty]) => ({ lineId, qty }));
    const all = this.rows().every((row, index) => (this.chosen()[index] ?? 0) >= row.qty);
    return parts.length === 0 || all ? null : parts;
  }

  async pay(): Promise<void> {
    const billId = this.bill.billId();
    const { error, tipCents, changeCents } = this.amounts();
    if (billId === null || error !== null || this.bill.pending() || this.paying()) return;
    const parts = this.choosing() ? this.parts() : null;
    const body = {
      ...(tipCents > 0 ? { tipCents } : {}),
      ...(parts === null ? {} : { lines: parts }),
    };
    await this.closeBill(
      this.bill.tableId(),
      billId,
      'pay',
      body,
      changeCents ?? 0,
      parts === null ? null : this.total(),
    );
  }

  protected async leave(): Promise<void> {
    // After a part the bill is still open: stay on it.
    if (this.done()?.part) this.done.set(null);
    else await this.router.navigate(['/waiter/tables']);
  }

  async note(): Promise<void> {
    const billId = this.bill.billId();
    const name = this.payer().trim();
    if (billId === null || name === '' || this.bill.pending() || this.paying()) return;
    const parts = this.choosing() ? this.parts() : null;
    await this.closeBill(
      this.bill.tableId(),
      billId,
      'note',
      { name, ...(parts === null ? {} : { lines: parts }) },
      0,
      parts === null ? null : this.total(),
      name,
    );
  }

  /** Closes the bill on the server, forgets the draft and goes back, after showing any change. */
  private async closeBill(
    tableId: string,
    billId: string,
    how: 'pay' | 'note',
    body: object,
    changeCents = 0,
    partCents: number | null = null,
    notedFor: string | null = null,
  ): Promise<void> {
    this.paying.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(
        this.http.post(`/api/orders/bills/${encodeURIComponent(billId)}/${how}`, body),
      );
      if (partCents !== null) {
        // A part: the bill stays open with the rest, and so does what was ordered but not sent.
        this.asking.set(false);
        this.noting.set(false);
        this.payer.set('');
        this.choosing.set(false);
        this.chosen.set([]);
        await this.bill.reload();
        if (changeCents > 0) this.done.set({ changeCents, part: true });
        this.partDone.set({ totalCents: partCents, notedFor });
        return;
      }
      this.draft.clear(tableId);
      if (changeCents > 0) this.done.set({ changeCents, part: false });
      else await this.leave();
    } catch (error) {
      const code = error instanceof HttpErrorResponse ? error.error?.error?.code : undefined;
      this.error.set(code === 'orders.billPaid' ? 'orders.billPaidAlready' : 'orders.payFailed');
      this.noting.set(false);
      this.asking.set(false);
      await this.bill.reload();
    } finally {
      this.paying.set(false);
    }
  }
}
