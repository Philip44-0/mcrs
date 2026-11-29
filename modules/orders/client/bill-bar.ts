import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { TranslatePipe } from '@mcrs/core-client';
import { filter, map } from 'rxjs';
import { BillStore, formatCents } from './bill.store';
import { DraftService } from './draft.service';

/** The table of a waiter address below `/waiter/t/:tableId`, and whether it is the bill itself. */
export function tableOf(url: string): { tableId: string; onBill: boolean } | null {
  const match = /^\/waiter\/t\/([^/?#]+)(\/[^?#]*)?/.exec(url);
  if (match === null) return null;
  const rest = match[2] ?? '';
  return { tableId: decodeURIComponent(match[1]!), onBill: rest === '/bill' };
}

/**
 * The bill bar (slot `shell.bottom`, spec 13.3): on every waiter page below a table except the bill
 * itself. It shows how many pieces are new (not sent) and the total of the bill (sent and new), and
 * opens the bill. It sticks to the bottom of the screen above the safe-area inset.
 */
@Component({
  selector: 'mcrs-orders-bill-bar',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (table(); as table) {
      <a class="mcrs-orders-bar" [routerLink]="['/waiter/t', table.tableId, 'bill']">
        <span class="mcrs-orders-bar-count">{{ 'orders.newCount' | t: { count: count() } }}</span>
        <span class="mcrs-orders-bar-total">{{ total() }}</span>
        <span class="mcrs-orders-bar-open">{{ 'orders.showBill' | t }} ›</span>
      </a>
    }
  `,
  styles: `
    .mcrs-orders-bar {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-3);
      min-height: calc(var(--mcrs-tap-target) + var(--mcrs-space-2));
      padding: var(--mcrs-space-2) max(var(--mcrs-space-3), env(safe-area-inset-right))
        max(var(--mcrs-space-2), env(safe-area-inset-bottom))
        max(var(--mcrs-space-3), env(safe-area-inset-left));
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-weight: 600;
      text-decoration: none;
    }
    .mcrs-orders-bar-total {
      flex: 1;
      font-size: 1.25rem;
      text-align: center;
    }
  `,
})
export class BillBar {
  private readonly router = inject(Router);
  private readonly draft = inject(DraftService);
  private readonly store = inject(BillStore);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  /** The table whose bill the bar shows; null where the bar is hidden. */
  protected readonly table = computed(() => {
    const table = tableOf(this.url());
    return table === null || table.onBill ? null : table;
  });

  protected readonly count = computed(() => {
    const table = this.table();
    return table === null ? 0 : this.draft.count(table.tableId);
  });

  protected readonly total = computed(() => {
    const table = this.table();
    if (table === null) return '';
    const id = table.tableId;
    return formatCents(this.store.sentCents(id) + this.draft.totalCents(id));
  });
}
