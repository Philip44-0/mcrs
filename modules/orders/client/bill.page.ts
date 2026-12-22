import { Location } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  BILL_CONTEXT,
  DIALOG_SERVICE,
  FeatureFlags,
  billLineInjector,
  SlotOutlet,
  TranslatePipe,
  TranslateService,
  type BillContext,
} from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';
import { mergeLines } from '@mcrs/shared';
import { BillStore, formatCents } from './bill.store';
import { DraftService, lineKey, type DraftLine } from './draft.service';
import { OrderQueue, ordersUrl } from './order-queue';
import { NoteDialog, type NoteDialogData, type NoteDialogResult } from './note-dialog';

/**
 * Whether the server answered and refused (4xx): then nothing was stored. No answer, a timeout or a
 * server error mean the order may or may not be stored, so it has to be sent again as it was.
 */
function refused(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse)) return false;
  return error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
}

/**
 * `/waiter/t/:tableId/bill` (spec 11.3, 13.3): the new lines of the table (the draft) with `-` and
 * `+`, and below them the lines sent already, which cannot be changed. A line at 0 disappears.
 * "Back to the menu" goes back in the history, so the waiter lands on the sub-category they came from.
 */
@Component({
  selector: 'mcrs-orders-bill',
  imports: [SlotOutlet, TranslatePipe],
  // The bill on screen for the slot bill.footer.actions (Pay, and what other modules add).
  providers: [{ provide: BILL_CONTEXT, useExisting: forwardRef(() => BillPage) }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-orders-bill" data-mcrs-module="orders">
      <h1>{{ heading() }}</h1>

      <section class="mcrs-orders-section" aria-labelledby="mcrs-orders-new">
        <h2 id="mcrs-orders-new">{{ 'orders.newLines' | t }}</h2>
        @if (lines().length === 0) {
          <p class="mcrs-orders-empty">{{ 'orders.nothingNew' | t }}</p>
        } @else {
          <ul class="mcrs-orders-lines">
            @for (line of lines(); track key(line)) {
              <li class="mcrs-orders-line mcrs-orders-draft-line">
                <span class="mcrs-orders-line-name">{{ line.name }}</span>
                <span class="mcrs-orders-line-unit">{{ price(line.priceCents) }}</span>
                @if (line.note) {
                  <span class="mcrs-orders-line-note">{{ line.note }}</span>
                }
                @if (flags.on('orders.lineNotes')) {
                  <button
                    type="button"
                    class="mcrs-orders-note"
                    [attr.aria-label]="'orders.noteFor' | t: { name: line.name }"
                    (click)="editNote(line)"
                  >
                    ✎ {{ (line.note ? 'orders.editNote' : 'orders.addNote') | t }}
                  </button>
                }
                <span class="mcrs-orders-stepper">
                  <button
                    type="button"
                    class="mcrs-orders-minus"
                    [attr.aria-label]="'orders.less' | t: { name: line.name }"
                    (click)="change(line, -1)"
                  >
                    −
                  </button>
                  <span class="mcrs-orders-qty" aria-live="polite">{{ line.qty }}</span>
                  <button
                    type="button"
                    class="mcrs-orders-plus"
                    [attr.aria-label]="'orders.more' | t: { name: line.name }"
                    (click)="change(line, 1)"
                  >
                    +
                  </button>
                </span>
                <span class="mcrs-orders-line-sum">{{ price(line.qty * line.priceCents) }}</span>
              </li>
            }
          </ul>
          @if (flags.on('orders.clearAll')) {
            <button
              type="button"
              class="mcrs-orders-clear-all"
              [disabled]="sending()"
              (click)="clearAll()"
            >
              {{ 'orders.clearAll' | t }}
            </button>
          }
        }
      </section>

      @if (sent().length > 0) {
        <section class="mcrs-orders-section" aria-labelledby="mcrs-orders-sent">
          <h2 id="mcrs-orders-sent">{{ 'orders.sentLines' | t }}</h2>
          <ul class="mcrs-orders-lines">
            @for (line of sent(); track line.id) {
              <li class="mcrs-orders-line mcrs-orders-sent-line">
                @if (line.kind === 'discount') {
                  <span class="mcrs-orders-line-name mcrs-orders-discount">{{
                    'orders.discountLine' | t: { reason: line.name }
                  }}</span>
                } @else {
                  <span class="mcrs-orders-line-name">{{ line.qty }} × {{ line.name }}</span>
                }
                @if (line.note) {
                  <span class="mcrs-orders-line-note">{{ line.note }}</span>
                }
                <span class="mcrs-orders-line-sum">{{ price(line.qty * line.priceCents) }}</span>
                <mcrs-slot
                  class="mcrs-orders-line-actions"
                  name="bill.line.actions"
                  [injector]="line.injector"
                />
              </li>
            }
          </ul>
        </section>
      }
      @if (failed()) {
        <p class="mcrs-orders-error" role="alert">{{ 'orders.billFailed' | t }}</p>
      }

      <p class="mcrs-orders-total">
        <span>{{ 'orders.total' | t }}</span>
        <span class="mcrs-orders-total-sum">{{ total() }}</span>
      </p>
      @if (sendError() ?? refusal(); as error) {
        <p class="mcrs-orders-error mcrs-orders-send-error" role="alert">
          {{ error.key | t: error.params }}
        </p>
      }
      @if (justSent()) {
        <p class="mcrs-orders-sent-notice" role="status">{{ 'orders.sentNotice' | t }}</p>
      }
      @if (pending() && !sending() && !sendError()) {
        <p class="mcrs-orders-pending" role="status">
          {{ (queued() ? 'orders.pendingQueued' : 'orders.pendingHint') | t }}
        </p>
      }
      <button
        type="button"
        class="mcrs-orders-send"
        [disabled]="(lines().length === 0 && !pending()) || sending()"
        (click)="send()"
      >
        {{ (sending() ? 'orders.sending' : pending() ? 'orders.sendAgain' : 'orders.send') | t }}
      </button>
      <mcrs-slot class="mcrs-orders-footer" name="bill.footer.actions" />
      <button type="button" class="mcrs-orders-back" (click)="back()">
        {{ 'orders.backToMenu' | t }}
      </button>
    </div>
  `,
  styles: `
    .mcrs-orders-bill {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    h1 {
      margin: 0;
      font-size: 1.5rem;
    }
    h2 {
      margin: 0 0 var(--mcrs-space-2);
      font-size: 1rem;
      color: var(--mcrs-color-muted);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .mcrs-orders-lines {
      display: grid;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-orders-line {
      display: grid;
      grid-template-columns: 1fr auto;
      align-items: center;
      gap: var(--mcrs-space-1) var(--mcrs-space-2);
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-orders-line-name {
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .mcrs-orders-line-unit,
    .mcrs-orders-line-note {
      grid-column: 1;
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
    }
    .mcrs-orders-draft-line .mcrs-orders-line-name {
      grid-column: 1;
    }
    .mcrs-orders-note {
      grid-column: 1;
      justify-self: start;
      min-height: var(--mcrs-tap-target);
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--mcrs-color-accent);
      font: inherit;
    }
    .mcrs-orders-line-actions {
      display: flex;
      grid-column: 2;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-line-actions:empty {
      display: none;
    }
    .mcrs-orders-draft-line .mcrs-orders-line-note {
      font-style: italic;
    }
    .mcrs-orders-stepper {
      grid-column: 2;
      grid-row: 1 / span 2;
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-1);
    }
    .mcrs-orders-stepper button {
      width: var(--mcrs-tap-target);
      height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-bg);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: 1.25rem;
    }
    .mcrs-orders-qty {
      min-width: 1.5rem;
      text-align: center;
      font-weight: 700;
    }
    .mcrs-orders-line-sum {
      grid-column: 2;
      justify-self: end;
    }
    .mcrs-orders-sent-line {
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-sent-line .mcrs-orders-line-sum {
      grid-row: 1;
    }
    .mcrs-orders-clear-all {
      justify-self: start;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-danger);
      border-radius: var(--mcrs-radius);
      background: transparent;
      color: var(--mcrs-color-danger);
      font: inherit;
    }
    .mcrs-orders-clear-all:disabled {
      opacity: 0.5;
    }
    .mcrs-orders-empty {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-orders-total {
      display: flex;
      justify-content: space-between;
      margin: 0;
      padding-top: var(--mcrs-space-2);
      border-top: 2px solid var(--mcrs-color-border);
      font-size: 1.25rem;
      font-weight: 700;
    }
    .mcrs-orders-send {
      min-height: calc(var(--mcrs-tap-target) + var(--mcrs-space-2));
      border: 1px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-size: 1.125rem;
      font-weight: 700;
    }
    .mcrs-orders-send:disabled {
      opacity: 0.5;
    }
    .mcrs-orders-pending {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-sent-notice {
      margin: 0;
      color: var(--mcrs-color-accent);
      font-weight: 600;
    }
    .mcrs-orders-footer {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-footer:empty {
      display: none;
    }
    .mcrs-orders-back {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
  `,
})
export class BillPage implements BillContext {
  protected readonly flags = inject(FeatureFlags);
  private readonly draft = inject(DraftService);
  private readonly store = inject(BillStore);
  private readonly orderQueue = inject(OrderQueue);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly http = inject(HttpClient);
  protected readonly sending = signal(false);
  protected readonly justSent = signal(false);
  /** Why the last sending failed (translation key and its values). */
  protected readonly sendError = signal<{ key: string; params: Record<string, string> } | null>(
    null,
  );
  private readonly translate = inject(TranslateService);
  /** Whether this page was reached from another page of the app (then back stays in the app). */
  private readonly cameFromApp = this.router.lastSuccessfulNavigation() !== null;
  /** The table of the address. */
  private readonly injector = inject(Injector);
  private readonly id = signal('');
  private readonly state = computed(() => this.store.bill(this.id())());

  protected readonly lines = computed(() => this.draft.lines(this.id()));
  /** Whether an order of this table is on its way and not confirmed yet. */
  readonly pending = computed(() => this.draft.pending(this.id()) !== null);
  /** Whether the pending order waits in the offline queue (pwa), which sends it by itself. */
  protected readonly queued = computed(() => this.orderQueue.queued(this.id()));
  /** Why the queue's order for this table was refused, for example sold out. */
  protected readonly refusal = computed(() => {
    const body = this.orderQueue.refusal(this.id());
    return body === null ? null : this.reason(body, this.lines());
  });
  protected readonly sent = computed(() => {
    const state = this.state();
    // The same item from several orders is one line (spec 13.3); the server keeps them apart. Each
    // row gets an injector for its slot bill.line.actions (cancellations), naming all its lines.
    const lines = state.status === 'loaded' ? (state.value.bill?.lines ?? []) : [];
    return mergeLines(lines.map((line) => ({ ...line, lineIds: [line.id] }))).map((line) => ({
      ...line,
      injector: billLineInjector(
        {
          lineIds: line.lineIds,
          itemId: line.itemId,
          name: line.name,
          qty: line.qty,
          priceCents: line.priceCents,
          note: line.note,
          ...(line.kind === 'discount' ? { kind: 'discount' as const, discountId: line.id } : {}),
        },
        this.injector,
      ),
    }));
  });
  protected readonly failed = computed(() => this.state().status === 'failed');
  protected readonly heading = computed(() => {
    const state = this.state();
    return state.status === 'loaded' ? state.value.table.label : '';
  });
  // BillContext (spec 11.2): what the components in bill.footer.actions see of this bill.
  readonly tableId = computed(() => this.id());
  readonly tableLabel = computed(() => this.heading());
  readonly billId = computed(() => {
    const state = this.state();
    return state.status === 'loaded' ? (state.value.bill?.id ?? null) : null;
  });
  readonly sentCents = computed(() => this.store.sentCents(this.id()));
  readonly sentLines = computed(() => {
    const state = this.state();
    return state.status === 'loaded' ? (state.value.bill?.lines ?? []) : [];
  });
  readonly newCount = computed(() => this.draft.count(this.id()));
  reload(): Promise<void> {
    return this.store.load(this.id());
  }

  protected readonly total = computed(() =>
    formatCents(this.store.sentCents(this.id()) + this.draft.totalCents(this.id())),
  );

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe((params) => {
        this.id.set(params.get('tableId') ?? '');
        void this.store.load(this.id()); // always fresh when the bill is opened
      });
  }

  protected price(cents: number): string {
    return formatCents(cents);
  }

  protected key(line: DraftLine): string {
    return lineKey(line);
  }

  /** Forgets every new line of this table, after a warning. Sent lines are never touched. */
  protected async clearAll(): Promise<void> {
    const tableId = this.id();
    const ok = await this.dialogs.confirm({
      title: this.translate.t('orders.clearAll.title', { table: this.heading() || tableId }),
      message: this.translate.t('orders.clearAll.message'),
      confirmLabel: this.translate.t('orders.clearAll'),
      danger: true,
    });
    if (ok) this.draft.clear(tableId);
  }

  protected change(line: DraftLine, delta: number): void {
    this.draft.change(this.id(), lineKey(line), delta);
  }

  /** Asks for the note of a line; with more than one piece it can go to one of them only. */
  /**
   * Sends the new lines as one order (`POST /api/orders/bills/:tableId/orders`, spec 13.3). The order
   * gets its id on the phone and is kept as pending until the server answers. When no answer comes
   * (connection lost, server error), the pending order stays: the next tap sends exactly it again, with
   * the same id, and the server answers with the stored order instead of storing it twice. Only a
   * confirmation takes the lines off the draft; a refusal keeps them and says why.
   */
  protected async send(): Promise<void> {
    const tableId = this.id();
    if (this.sending()) return;
    const lines = this.draft.lines(tableId);
    const order = this.draft.beginSend(tableId);
    if (order === null) return;
    this.sending.set(true);
    this.sendError.set(null);
    this.orderQueue.clearRefusal(tableId);
    this.justSent.set(false);
    try {
      await firstValueFrom(this.http.post(ordersUrl(tableId), order));
      this.draft.confirmSend(tableId);
      this.justSent.set(true);
    } catch (error) {
      if (refused(error)) {
        this.draft.dropPending(tableId);
        this.sendError.set(this.reason((error as HttpErrorResponse).error, lines));
      } else if (this.orderQueue.available) {
        // No answer: the offline queue sends it again by itself (same id) once the connection is back.
        await this.orderQueue.enqueue(tableId, this.heading() || tableId, order);
      } else {
        this.sendError.set({ key: 'orders.noAnswer', params: {} });
      }
    } finally {
      this.sending.set(false);
      void this.store.load(tableId);
    }
  }

  /** The message for a refused order (the server's error body), naming the item when it names one. */
  private reason(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any,
    lines: DraftLine[],
  ): { key: string; params: Record<string, string> } {
    const code: unknown = body?.error?.code;
    const itemId: unknown = body?.error?.details?.itemId;
    // `details.name`: what the refusal is about, when that is not the line itself (shared stock).
    const named: unknown = body?.error?.details?.name;
    const name =
      typeof named === 'string'
        ? named
        : (lines.find((line) => line.itemId === itemId)?.name ?? '');
    const remaining: unknown = body?.error?.details?.remaining;
    if (code === 'stock.soldOut' && typeof remaining === 'number' && remaining > 0)
      return { key: 'orders.notEnough', params: { name, remaining: String(remaining) } };
    if (code === 'stock.soldOut') return { key: 'orders.soldOut', params: { name } };
    if (code === 'orders.itemUnavailable')
      return { key: 'orders.itemUnavailable', params: { name } };
    if (code === 'orders.tableInactive') return { key: 'orders.tableInactive', params: {} };
    return { key: 'orders.sendFailed', params: {} };
  }

  protected async editNote(line: DraftLine): Promise<void> {
    const result = await this.dialogs.open<NoteDialogResult, NoteDialogData>(NoteDialog, {
      title: this.translate.t('orders.note'),
      size: 'small',
      data: { name: line.name, note: line.note, qty: line.qty, categoryId: line.categoryId },
    }).closed;
    if (result === undefined) return;
    this.draft.setNote(this.id(), lineKey(line), result.note, result.single);
  }

  /** Back to where the waiter came from, or to the table's menu when the bill was opened directly. */
  protected back(): void {
    if (this.cameFromApp) this.location.back();
    else void this.router.navigate(['/waiter/t', this.id()]);
  }
}
