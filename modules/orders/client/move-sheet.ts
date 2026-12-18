import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import {
  partTotalCents,
  type BillLine,
  type DialogRef,
  type PayPart,
  type WaiterTable,
} from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { formatCents } from './bill.store';

/** One row to choose from: an item with its quantity, and for sent rows the stored lines behind it. */
export interface MoveRow {
  key: string;
  name: string;
  priceCents: number;
  qty: number;
  /** The stored lines of a sent row (id and pieces each), in the order the pieces are taken. */
  lines: Array<{ id: string; qty: number }>;
  /** A discount on the whole bill (spec 13.11): it can be chosen, but it is no piece. */
  discount?: boolean;
}

export interface MoveSheetData {
  /** The table the bill is on now: it is not offered. */
  fromTableId: string;
  /** The sent rows of the bill (none without a bill). */
  sent: MoveRow[];
  /** All sent lines of the bill, to count what the chosen pieces cost with their discounts. */
  lines: BillLine[];
  /** The unsent lines of this phone's draft for the table. */
  unsent: MoveRow[];
}

/**
 * What the sheet answers: the table, and what moves. `sent` is null for all sent pieces and a list of
 * pieces otherwise (empty: none); `unsent` likewise, by line key. Nothing chosen item by item is the
 * whole move.
 */
export interface MovePick {
  table: WaiterTable;
  sent: PayPart[] | null;
  unsent: Array<{ key: string; qty: number }> | null;
  /** How many pieces move and what they cost, for the question. */
  count: number;
  totalCents: number;
}

/**
 * The sheet to pick what moves and where to (spec 13.3, step 8): the active tables as tiles, in their
 * order, like the table list, and, after "Move only some items", the rows to choose from with `−` and
 * `+` as in "Pay only some items". A table with an open bill says so (the pieces are added to it).
 * Closes with a `MovePick` when a table is tapped, or without an answer when it is dismissed.
 */
@Component({
  selector: 'mcrs-orders-move-sheet',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (data.sent.length + data.unsent.length > 0) {
      <button
        type="button"
        class="mcrs-orders-move-some"
        [attr.aria-pressed]="choosing()"
        (click)="toggle()"
      >
        {{ (choosing() ? 'orders.move.everything' : 'orders.move.some') | t }}
      </button>
    }
    @if (choosing()) {
      <p class="mcrs-orders-move-total">
        {{ 'orders.move.total' | t }} <strong>{{ money(chosenCents()) }}</strong>
      </p>
      @for (group of groups; track group.title) {
        @if (group.rows.length > 0) {
          <h3 class="mcrs-orders-move-heading">{{ group.title | t }}</h3>
          <ul class="mcrs-orders-move-rows">
            @for (row of group.rows; track row.key) {
              <li class="mcrs-orders-move-row">
                <span class="mcrs-orders-move-what">
                  <span class="mcrs-orders-move-name">{{ row.name }}</span>
                  <small>{{ money(row.priceCents) }}</small>
                </span>
                <button
                  type="button"
                  class="mcrs-orders-move-less"
                  [attr.aria-label]="'orders.pay.less' | t: { name: row.name }"
                  [disabled]="amount(group.sent, row.key) === 0"
                  (click)="step(group.sent, row, -1)"
                >
                  −
                </button>
                <span class="mcrs-orders-move-qty"
                  >{{ amount(group.sent, row.key) }} / {{ row.qty }}</span
                >
                <button
                  type="button"
                  class="mcrs-orders-move-more"
                  [attr.aria-label]="'orders.pay.more' | t: { name: row.name }"
                  [disabled]="amount(group.sent, row.key) >= row.qty"
                  (click)="step(group.sent, row, 1)"
                >
                  +
                </button>
              </li>
            }
          </ul>
        }
      }
    }
    @if (failed()) {
      <p class="mcrs-orders-move-error" role="alert">{{ 'orders.loadFailed' | t }}</p>
      <button type="button" class="mcrs-orders-move-retry" (click)="load()">
        {{ 'orders.retry' | t }}
      </button>
    } @else if (others(); as list) {
      @if (list.length === 0) {
        <p class="mcrs-orders-move-hint">{{ 'orders.move.noOther' | t }}</p>
      } @else {
        <div class="mcrs-orders-move-tiles">
          @for (table of list; track table.id) {
            <button
              type="button"
              class="mcrs-orders-move-tile"
              [class.mcrs-orders-move-busy]="table.openBillId !== null"
              [disabled]="choosing() && chosenCount() === 0"
              (click)="pick(table)"
            >
              <span class="mcrs-orders-move-label">{{ table.label }}</span>
              @if (table.openBillId !== null) {
                <span class="mcrs-orders-move-badge">{{ 'orders.openBill' | t }}</span>
              }
            </button>
          }
        </div>
      }
    } @else {
      <p class="mcrs-orders-move-hint">{{ 'orders.loading' | t }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    .mcrs-orders-move-some,
    .mcrs-orders-move-retry {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-orders-move-total {
      display: flex;
      justify-content: space-between;
      margin: 0;
    }
    .mcrs-orders-move-heading {
      margin: 0;
      font-size: 1rem;
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-move-rows {
      display: grid;
      gap: var(--mcrs-space-1);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-orders-move-row {
      display: grid;
      grid-template-columns: 1fr auto auto auto;
      align-items: center;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-move-what small {
      display: block;
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-move-row button {
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: 1.25rem;
    }
    .mcrs-orders-move-row button:disabled,
    .mcrs-orders-move-tile:disabled {
      opacity: 0.4;
    }
    .mcrs-orders-move-qty {
      min-width: 3.5rem;
      text-align: center;
    }
    .mcrs-orders-move-tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(7rem, 45%), 1fr));
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-move-tile {
      display: grid;
      align-content: center;
      justify-items: center;
      gap: var(--mcrs-space-1);
      min-height: 4.5rem;
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-orders-move-busy {
      border: 2px solid var(--mcrs-color-accent);
    }
    .mcrs-orders-move-label {
      font-size: 1.5rem;
      font-weight: 700;
    }
    .mcrs-orders-move-badge {
      padding: 0 var(--mcrs-space-2);
      border-radius: 999px;
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-size: 0.8125rem;
      font-weight: 600;
    }
    .mcrs-orders-move-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-orders-move-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
  `,
})
export class MoveSheet {
  private readonly http = inject(HttpClient);
  protected readonly data = inject(DIALOG_DATA) as MoveSheetData;
  private readonly ref = inject(DIALOG_REF) as DialogRef<MovePick>;
  private readonly tables = signal<WaiterTable[] | undefined>(undefined);
  protected readonly failed = signal(false);
  protected readonly others = computed(() =>
    this.tables()?.filter((table) => table.id !== this.data.fromTableId),
  );
  protected readonly money = formatCents;
  protected readonly choosing = signal(false);
  private readonly sentChosen = signal<Record<string, number>>({});
  private readonly unsentChosen = signal<Record<string, number>>({});
  protected readonly groups = [
    { title: 'orders.move.sent', rows: this.data.sent, sent: true },
    { title: 'orders.move.unsent', rows: this.data.unsent, sent: false },
  ];

  protected readonly chosenCount = computed(() =>
    [...Object.values(this.sentChosen()), ...Object.values(this.unsentChosen())].reduce(
      (sum, qty) => sum + qty,
      0,
    ),
  );
  protected readonly chosenCents = computed(
    () =>
      partTotalCents(this.data.lines, this.pieces(this.sentChosen(), this.data.sent)) +
      this.cents(false),
  );

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      const answer = await firstValueFrom(
        this.http.get<{ tables: WaiterTable[] }>('/api/orders/tables'),
      );
      this.tables.set(answer.tables);
    } catch {
      this.failed.set(true);
    }
  }

  protected toggle(): void {
    this.choosing.set(!this.choosing());
    this.sentChosen.set({});
    this.unsentChosen.set({});
  }

  protected amount(sent: boolean, key: string): number {
    return (sent ? this.sentChosen() : this.unsentChosen())[key] ?? 0;
  }

  protected step(sent: boolean, row: MoveRow, by: 1 | -1): void {
    const chosen = sent ? this.sentChosen : this.unsentChosen;
    const qty = Math.max(0, Math.min(row.qty, (chosen()[row.key] ?? 0) + by));
    chosen.set({ ...chosen(), [row.key]: qty });
  }

  /** What the chosen items of the list cost (sent ones are counted with their discounts in `chosenCents`). */
  private cents(sent: boolean): number {
    return (sent ? this.data.sent : this.data.unsent).reduce(
      (sum, row) => sum + this.amount(sent, row.key) * row.priceCents,
      0,
    );
  }

  /** How many pieces of each stored line are chosen, from the chosen amounts of the rows. */
  private pieces(chosen: Record<string, number>, rows: MoveRow[]): Map<string, number> {
    const pieces = new Map<string, number>();
    for (const row of rows) {
      let left = chosen[row.key] ?? 0;
      for (const line of row.lines) {
        if (left === 0) break;
        const take = Math.min(left, line.qty);
        if (take > 0) pieces.set(line.id, take);
        left -= take;
      }
    }
    return pieces;
  }

  protected pick(table: WaiterTable): void {
    const all = this.pickAll(table);
    if (!this.choosing()) return this.ref.close(all);
    const sent = this.chosenSent();
    const unsent = this.data.unsent
      .map((row) => ({ key: row.key, qty: this.amount(false, row.key) }))
      .filter((part) => part.qty > 0);
    const everything =
      this.data.sent.every((row) => this.amount(true, row.key) === row.qty) &&
      this.data.unsent.every((row) => this.amount(false, row.key) === row.qty);
    if (everything) return this.ref.close(all);
    this.ref.close({
      table,
      sent: this.data.sent.every((row) => this.amount(true, row.key) === row.qty) ? null : sent,
      unsent: this.data.unsent.every((row) => this.amount(false, row.key) === row.qty)
        ? null
        : unsent,
      count: this.countOf(),
      totalCents: this.chosenCents(),
    });
  }

  /** How many pieces are chosen: a discount on the whole bill is chosen, but is no piece. */
  private countOf(): number {
    return [...this.data.sent, ...this.data.unsent]
      .filter((row) => !row.discount)
      .reduce((sum, row) => sum + this.amount(this.data.sent.includes(row), row.key), 0);
  }

  /** Everything moves. */
  private pickAll(table: WaiterTable): MovePick {
    const rows = [...this.data.sent, ...this.data.unsent].filter((row) => !row.discount);
    return {
      table,
      sent: null,
      unsent: null,
      count: rows.reduce((sum, row) => sum + row.qty, 0),
      totalCents:
        this.data.lines.reduce((sum, line) => sum + line.qty * line.priceCents, 0) +
        this.data.unsent.reduce((sum, row) => sum + row.qty * row.priceCents, 0),
    };
  }

  /** The chosen sent pieces, taken from the stored lines of a row one after the other. */
  private chosenSent(): PayPart[] {
    const parts: PayPart[] = [];
    for (const row of this.data.sent) {
      let left = this.amount(true, row.key);
      for (const line of row.lines) {
        if (left === 0) break;
        const take = Math.min(left, line.qty);
        if (take > 0) parts.push({ lineId: line.id, qty: take });
        left -= take;
      }
    }
    return parts;
  }
}
