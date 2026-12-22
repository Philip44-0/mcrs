import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@mcrs/core-client';
import type { CancelLogEntry } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { CancelRules } from './rules';

/**
 * A period from the address (`?from&to`, ISO 8601, for example a closing of the till), or `null`
 * when there is none or it is broken. `from` can be left out: everything until `to`.
 */
function periodOf(params: Record<string, unknown>): { from: string | null; to: string } | null {
  const { from, to } = params;
  if (typeof to !== 'string' || Number.isNaN(Date.parse(to))) return null;
  if (from === undefined) return { from: null, to: new Date(to).toISOString() };
  if (typeof from !== 'string' || Number.isNaN(Date.parse(from))) return null;
  if (Date.parse(to) <= Date.parse(from)) return null;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

/**
 * `/admin/cancellations` (spec 13.7): the audit log, newest first: what, how many, why, who, when.
 * With a period in the address (from a closing of the till) it shows only that period, with **Show
 * all** to go back.
 */
@Component({
  selector: 'mcrs-cancellations-log',
  imports: [TranslatePipe, CancelRules],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-cancel-log" data-mcrs-module="cancellations">
      <h1>{{ 'cancellations.logTitle' | t }}</h1>
      @if (period(); as period) {
        <div class="mcrs-cancel-log-period">
          <span>{{
            periodKey(period) | t: { from: moment(period.from), to: moment(period.to) }
          }}</span>
          <button type="button" class="mcrs-cancel-log-all" (click)="showAll()">
            {{ 'cancellations.showAll' | t }}
          </button>
        </div>
      } @else {
        <mcrs-cancel-rules />
      }
      @if (failed()) {
        <p class="mcrs-cancel-log-error" role="alert">{{ 'cancellations.logFailed' | t }}</p>
      } @else if (entries().length === 0) {
        <p class="mcrs-cancel-log-hint">{{ 'cancellations.logEmpty' | t }}</p>
      } @else {
        <ul class="mcrs-cancel-log-list">
          @for (entry of entries(); track entry.id) {
            <li class="mcrs-cancel-log-entry">
              <span class="mcrs-cancel-log-what">{{ entry.qty }} × {{ entry.name }}</span>
              <span class="mcrs-cancel-log-sum">−{{ money(entry.qty * entry.priceCents) }}</span>
              <span class="mcrs-cancel-log-reason">{{ entry.reason }}</span>
              <span class="mcrs-cancel-log-who"
                >{{ entry.userName }} · {{ time(entry.cancelledAt) }}</span
              >
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: `
    .mcrs-cancel-log {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-cancel-log h1 {
      margin: 0;
    }
    .mcrs-cancel-log-period {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--mcrs-space-2);
      font-weight: 600;
    }
    .mcrs-cancel-log-all {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      cursor: pointer;
    }
    .mcrs-cancel-log-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-cancel-log-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-cancel-log-list {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-cancel-log-entry {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: var(--mcrs-space-1) var(--mcrs-space-2);
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-cancel-log-what {
      font-weight: 600;
    }
    .mcrs-cancel-log-reason,
    .mcrs-cancel-log-who {
      grid-column: 1 / -1;
    }
    .mcrs-cancel-log-who {
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
    }
  `,
})
export class CancellationsLogPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly period = signal(periodOf(this.route.snapshot.queryParams));
  protected readonly entries = signal<CancelLogEntry[]>([]);
  protected readonly failed = signal(false);

  ngOnInit(): Promise<void> {
    return this.load();
  }

  protected periodKey(period: { from: string | null }): string {
    return period.from === null ? 'cancellations.periodUntil' : 'cancellations.period';
  }

  protected moment(iso: string | null): string {
    return iso === null ? '' : this.time(iso);
  }

  /** Leaves the period: the whole log, and the address without it. */
  protected async showAll(): Promise<void> {
    this.period.set(null);
    await this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    return this.load();
  }

  private async load(): Promise<void> {
    const period = this.period();
    let params = new HttpParams();
    if (period !== null) {
      if (period.from !== null) params = params.set('from', period.from);
      params = params.set('to', period.to);
    }
    this.failed.set(false);
    try {
      const answer = await firstValueFrom(
        this.http.get<{ entries: CancelLogEntry[] }>('/api/cancellations/log', { params }),
      );
      this.entries.set(answer.entries);
    } catch {
      this.failed.set(true);
    }
  }

  protected money(cents: number): string {
    return (cents / 100).toFixed(2);
  }

  protected time(iso: string): string {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  }
}
