import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LiveService, TranslatePipe } from '@mcrs/core-client';
import type { KitchenConfig, KitchenTicket } from '@mcrs/shared';
import { debounceTime, firstValueFrom } from 'rxjs';

const TICKETS_URL = '/api/kitchen-display/tickets';

/** How often the ages of the tickets are counted again, and a failed load is tried again. */
export const TICK_MS = 30_000;

/**
 * `/display` (spec 13.5): the open order tickets as large tiles for a wall-mounted screen, oldest
 * first, with table, items, quantities, notes and how long ago they came in. "Done" takes a ticket
 * off. New tickets appear by themselves (`kitchen-display.changed`).
 */
@Component({
  selector: 'mcrs-kitchen-board',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-kitchen" data-mcrs-module="kitchen-display">
      <header class="mcrs-kitchen-head">
        <h1>{{ 'kitchen-display.title' | t }}</h1>
        <span class="mcrs-kitchen-count">{{
          'kitchen-display.open' | t: { count: tickets().length }
        }}</span>
      </header>
      @if (failed()) {
        <p class="mcrs-kitchen-error" role="alert">{{ 'kitchen-display.loadFailed' | t }}</p>
      }
      @if (tickets().length === 0) {
        <p class="mcrs-kitchen-empty">{{ 'kitchen-display.empty' | t }}</p>
      } @else {
        <ol class="mcrs-kitchen-tickets">
          @for (ticket of tickets(); track ticket.id) {
            <li
              class="mcrs-kitchen-ticket"
              [class.mcrs-kitchen-late]="age(ticket) >= config().lateAfterMinutes"
              [class.mcrs-kitchen-warn]="warned(ticket)"
              [class.mcrs-kitchen-changed]="changed(ticket)"
            >
              <div class="mcrs-kitchen-ticket-head">
                <span class="mcrs-kitchen-table">{{
                  'kitchen-display.table' | t: { label: ticket.table.label }
                }}</span>
                @if (ticket.movedFrom) {
                  <span class="mcrs-kitchen-moved">{{
                    'kitchen-display.movedFrom' | t: { label: ticket.movedFrom }
                  }}</span>
                }
                @if (config().showMinutes) {
                  <span class="mcrs-kitchen-age">{{
                    age(ticket) < 1
                      ? ('kitchen-display.justNow' | t)
                      : ('kitchen-display.minutes' | t: { minutes: age(ticket) })
                  }}</span>
                }
              </div>
              @if (changed(ticket)) {
                <strong class="mcrs-kitchen-badge">{{ 'kitchen-display.changed' | t }}</strong>
              }
              <ul class="mcrs-kitchen-lines">
                @for (line of ticket.lines; track $index) {
                  @if (line.qty > (line.cancelled ?? 0)) {
                    <li>
                      <span class="mcrs-kitchen-qty">{{ line.qty - (line.cancelled ?? 0) }}×</span>
                      <span class="mcrs-kitchen-name">{{ line.name }}</span>
                      @if (line.note) {
                        <span class="mcrs-kitchen-note">{{ line.note }}</span>
                      }
                    </li>
                  }
                  @if (line.cancelled) {
                    <li class="mcrs-kitchen-cancelled">
                      <s class="mcrs-kitchen-qty">{{ line.cancelled }}×</s>
                      <s class="mcrs-kitchen-name">{{ line.name }}</s>
                      <span class="mcrs-kitchen-word">{{ 'kitchen-display.cancelled' | t }}</span>
                    </li>
                  }
                }
              </ul>
              <button
                type="button"
                class="mcrs-kitchen-done"
                [attr.aria-label]="'kitchen-display.doneLabel' | t: { label: ticket.table.label }"
                [disabled]="busy().has(ticket.id)"
                (click)="done(ticket)"
              >
                {{ 'kitchen-display.done' | t }}
              </button>
            </li>
          }
        </ol>
      }
    </div>
  `,
  styles: `
    .mcrs-kitchen {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-kitchen-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--mcrs-space-3);
    }
    .mcrs-kitchen-head h1 {
      margin: 0;
      font-size: 2rem;
    }
    .mcrs-kitchen-count {
      color: var(--mcrs-color-muted);
      font-size: 1.5rem;
    }
    .mcrs-kitchen-error {
      margin: 0;
      color: var(--mcrs-color-danger);
      font-size: 1.25rem;
    }
    .mcrs-kitchen-empty {
      margin: var(--mcrs-space-4) 0;
      color: var(--mcrs-color-muted);
      font-size: 2rem;
      text-align: center;
    }
    .mcrs-kitchen-tickets {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
      gap: var(--mcrs-space-3);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-kitchen-ticket {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
      padding: var(--mcrs-space-3);
      border: 2px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-kitchen-warn {
      border-color: #d99a00;
    }
    .mcrs-kitchen-late {
      border-color: var(--mcrs-color-danger);
    }
    .mcrs-kitchen-ticket-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--mcrs-space-2);
    }
    .mcrs-kitchen-moved {
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
    }
    .mcrs-kitchen-table {
      font-size: 2rem;
      font-weight: 700;
    }
    .mcrs-kitchen-age {
      color: var(--mcrs-color-muted);
      font-size: 1.25rem;
    }
    .mcrs-kitchen-late .mcrs-kitchen-age {
      color: var(--mcrs-color-danger);
      font-weight: 600;
    }
    .mcrs-kitchen-lines {
      display: flex;
      flex: 1;
      flex-direction: column;
      gap: var(--mcrs-space-1);
      margin: 0;
      padding: 0;
      list-style: none;
      font-size: 1.5rem;
    }
    .mcrs-kitchen-lines li {
      display: flex;
      flex-wrap: wrap;
      gap: 0 var(--mcrs-space-2);
    }
    .mcrs-kitchen-qty {
      min-width: 2.5rem;
      font-weight: 700;
    }
    .mcrs-kitchen-note {
      flex-basis: 100%;
      padding-left: calc(2.5rem + var(--mcrs-space-2));
      color: var(--mcrs-color-accent);
      font-size: 1.25rem;
      font-style: italic;
    }
    .mcrs-kitchen-changed {
      border-style: dashed;
      border-color: var(--mcrs-color-danger);
    }
    .mcrs-kitchen-badge {
      align-self: flex-start;
      padding: 0 var(--mcrs-space-2);
      border: 2px solid var(--mcrs-color-danger);
      border-radius: var(--mcrs-radius);
      color: var(--mcrs-color-danger);
      font-size: 1.25rem;
    }
    .mcrs-kitchen-cancelled {
      color: var(--mcrs-color-muted);
    }
    .mcrs-kitchen-word {
      color: var(--mcrs-color-danger);
      font-weight: 700;
    }
    .mcrs-kitchen-done {
      min-height: calc(var(--mcrs-tap-target) * 1.5);
      border: 0;
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-size: 1.5rem;
      font-weight: 700;
      cursor: pointer;
    }
    .mcrs-kitchen-done:disabled {
      opacity: 0.5;
    }
  `,
})
export class KitchenBoardPage implements OnInit {
  private readonly http = inject(HttpClient);
  protected readonly tickets = signal<KitchenTicket[]>([]);
  protected readonly failed = signal(false);
  protected readonly busy = signal<ReadonlySet<string>>(new Set());
  /** The current time, counted again every TICK_MS so the ages move on. */
  private readonly now = signal(Date.now());
  /** From when a ticket is late, as the admin set it; 15 minutes until that is known. */
  protected readonly config = signal<KitchenConfig>({
    lateAfterMinutes: 15,
    showMinutes: true,
    warnAfterMinutes: null,
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    inject(LiveService)
      .changes('settings.changed')
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(() => void this.loadConfig());
    inject(LiveService)
      .changes('kitchen-display.changed')
      .pipe(debounceTime(100), takeUntilDestroyed(destroyRef))
      .subscribe(() => void this.load());
    const timer = setInterval(() => {
      this.now.set(Date.now());
      if (this.failed()) void this.load();
    }, TICK_MS);
    destroyRef.onDestroy(() => clearInterval(timer));
  }

  async ngOnInit(): Promise<void> {
    await Promise.all([this.loadConfig(), this.load()]);
  }

  /** Whether the ticket is in the step before late. */
  protected warned(ticket: KitchenTicket): boolean {
    const { warnAfterMinutes, lateAfterMinutes } = this.config();
    const age = this.age(ticket);
    return warnAfterMinutes !== null && age >= warnAfterMinutes && age < lateAfterMinutes;
  }

  private async loadConfig(): Promise<void> {
    try {
      this.config.set(
        await firstValueFrom(this.http.get<KitchenConfig>('/api/kitchen-display/config')),
      );
    } catch {
      // What is known stays.
    }
  }

  /** Whole minutes since the ticket came in. */
  protected age(ticket: KitchenTicket): number {
    return Math.max(0, Math.floor((this.now() - Date.parse(ticket.createdAt)) / 60_000));
  }

  /** Whether pieces were cancelled since the ticket came in. */
  protected changed(ticket: KitchenTicket): boolean {
    return ticket.lines.some((line) => !!line.cancelled);
  }

  protected async done(ticket: KitchenTicket): Promise<void> {
    this.busy.update((ids) => new Set(ids).add(ticket.id));
    try {
      await firstValueFrom(this.http.post(`${TICKETS_URL}/${ticket.id}/done`, null));
    } catch {
      // Done on another screen already, or offline: the list below shows how things are.
    }
    this.busy.update((ids) => {
      const rest = new Set(ids);
      rest.delete(ticket.id);
      return rest;
    });
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      const answer = await firstValueFrom(this.http.get<{ tickets: KitchenTicket[] }>(TICKETS_URL));
      this.tickets.set(answer.tickets);
      this.now.set(Date.now());
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    }
  }
}
