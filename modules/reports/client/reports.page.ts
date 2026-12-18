import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@mcrs/core-client';
import { REPORT_GROUPS, type Report, type ReportGroup, type ReportRow } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

const API = '/api/reports';

/** "2026-11-30" for a local date. */
function dateText(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local midnight of a "2026-11-30" date, plus some days. */
function midnight(text: string, plusDays = 0): Date {
  const [year, month, day] = text.split('-').map(Number);
  return new Date(year!, month! - 1, day! + plusDays);
}

/**
 * An exact period from the address (`?from&to`, ISO 8601, for example a closing of the till), or
 * `null` when there is none or it is broken.
 */
function exactOf(params: Record<string, unknown>): { from: string; to: string } | null {
  const { from, to } = params;
  if (typeof from !== 'string' || typeof to !== 'string') return null;
  const start = new Date(from).getTime();
  const end = new Date(to).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString() };
}

/** "30.11.2026, 18:00 – 23:40", or with both dates across days. */
function periodText({ from, to }: { from: string; to: string }): string {
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const date = (iso: string) => new Date(iso).toLocaleDateString(undefined);
  return date(from) === date(to)
    ? `${date(from)}, ${time(from)} – ${time(to)}`
    : `${date(from)}, ${time(from)} – ${date(to)}, ${time(to)}`;
}

/** What a row without a name is called, per group. */
const UNKNOWN: Record<ReportGroup, string> = {
  days: 'reports.unknown',
  items: 'reports.unknown',
  categories: 'reports.unknownCategory',
  waiters: 'reports.unknownWaiter',
  tables: 'reports.removedTable',
};

/**
 * `/admin/reports` (spec 13.6): what was sold from one day to another (local days): revenue, bills
 * and pieces, then per day, item, category, waiter or table. Export as JSON or CSV. With `?from&to`
 * in the address (exact times, for example from the till's closings) it shows that period instead,
 * until "Choose days" is pressed.
 */
@Component({
  selector: 'mcrs-reports',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-reports" data-mcrs-module="reports">
      <h1>{{ 'reports.title' | t }}</h1>

      @if (exact(); as exact) {
        <div class="mcrs-reports-range">
          <p class="mcrs-reports-period">{{ 'reports.period' | t: { period: period(exact) } }}</p>
          <button type="button" class="mcrs-reports-chip" (click)="chooseDays()">
            {{ 'reports.chooseDays' | t }}
          </button>
        </div>
      } @else {
        <div class="mcrs-reports-range">
          <label class="mcrs-reports-field">
            <span>{{ 'reports.from' | t }}</span>
            <input
              type="date"
              name="from"
              [value]="from()"
              (change)="setFrom($any($event.target).value)"
            />
          </label>
          <label class="mcrs-reports-field">
            <span>{{ 'reports.to' | t }}</span>
            <input
              type="date"
              name="to"
              [value]="to()"
              (change)="setTo($any($event.target).value)"
            />
          </label>
          <div class="mcrs-reports-quick">
            <button type="button" class="mcrs-reports-chip" (click)="quick('today')">
              {{ 'reports.today' | t }}
            </button>
            <button type="button" class="mcrs-reports-chip" (click)="quick('yesterday')">
              {{ 'reports.yesterday' | t }}
            </button>
            <button type="button" class="mcrs-reports-chip" (click)="quick('month')">
              {{ 'reports.thisMonth' | t }}
            </button>
          </div>
        </div>
      }

      @if (notice(); as key) {
        <p class="mcrs-reports-error" role="alert">{{ key | t }}</p>
      }

      @if (report(); as report) {
        <dl class="mcrs-reports-totals">
          <div>
            <dt>{{ 'reports.revenue' | t }}</dt>
            <dd class="mcrs-reports-revenue">{{ money(report.revenueCents) }}</dd>
          </div>
          <div>
            <dt>{{ 'reports.bills' | t }}</dt>
            <dd class="mcrs-reports-bills">{{ report.bills }}</dd>
          </div>
          <div>
            <dt>{{ 'reports.pieces' | t }}</dt>
            <dd class="mcrs-reports-pieces">{{ report.pieces }}</dd>
          </div>
        </dl>

        @if (report.tips.totalCents > 0) {
          <section class="mcrs-reports-noted mcrs-reports-tips">
            <h2>{{ 'reports.tips' | t }}: {{ money(report.tips.totalCents) }}</h2>
            <ul class="mcrs-reports-noted-list">
              @for (row of report.tips.waiters; track row.key) {
                <li>
                  <span>{{ row.name ?? ('reports.unknownWaiter' | t) }}</span>
                  <span class="mcrs-reports-number">{{ money(row.tipCents) }}</span>
                </li>
              }
            </ul>
          </section>
        }

        @if (report.discounts.totalCents > 0) {
          <section class="mcrs-reports-noted mcrs-reports-discounts">
            <h2>{{ 'reports.discounts' | t }}: {{ money(report.discounts.totalCents) }}</h2>
            <ul class="mcrs-reports-noted-list">
              @for (row of report.discounts.reasons; track row.reason) {
                <li>
                  <span>{{ row.reason }} ({{ row.count }})</span>
                  <span class="mcrs-reports-number">{{ money(row.cents) }}</span>
                </li>
              }
            </ul>
            <p class="mcrs-reports-hint">{{ 'reports.discountsNote' | t }}</p>
          </section>
        }

        <div class="mcrs-reports-groups" role="tablist" [attr.aria-label]="'reports.groups' | t">
          @for (group of groups; track group) {
            <button
              type="button"
              role="tab"
              class="mcrs-reports-chip"
              [attr.aria-selected]="group === selected()"
              (click)="selected.set(group)"
            >
              {{ 'reports.group.' + group | t }}
            </button>
          }
        </div>

        @if (rows().length === 0) {
          <p class="mcrs-reports-empty">{{ 'reports.empty' | t }}</p>
        } @else {
          <table class="mcrs-reports-table" role="tabpanel">
            <thead>
              <tr>
                <th scope="col">{{ 'reports.group.' + selected() | t }}</th>
                <th scope="col" class="mcrs-reports-number">{{ 'reports.pieces' | t }}</th>
                <th scope="col" class="mcrs-reports-number">{{ 'reports.revenue' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.key) {
                <tr>
                  <td>{{ row.name ?? (unknown() | t) }}</td>
                  <td class="mcrs-reports-number">{{ row.pieces }}</td>
                  <td class="mcrs-reports-number">{{ money(row.revenueCents) }}</td>
                </tr>
              }
            </tbody>
          </table>
        }

        @if (report.noted.length > 0) {
          <section class="mcrs-reports-noted">
            <h2>{{ 'reports.noted' | t }}</h2>
            <ul class="mcrs-reports-noted-list">
              @for (row of report.noted; track row.name) {
                <li>
                  <span>{{ row.name }}</span>
                  <span class="mcrs-reports-number">{{ money(row.totalCents) }}</span>
                </li>
              }
            </ul>
          </section>
        }

        <div class="mcrs-reports-export">
          <a class="mcrs-reports-chip" [href]="exportUrl('csv')" download>{{
            'reports.exportCsv' | t
          }}</a>
          <a class="mcrs-reports-chip" [href]="exportUrl('json')" download>{{
            'reports.exportJson' | t
          }}</a>
        </div>
      }
    </div>
  `,
  styles: `
    .mcrs-reports {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-reports h1,
    .mcrs-reports h2 {
      margin: 0;
    }
    .mcrs-reports h2 {
      font-size: 1.125rem;
    }
    .mcrs-reports-hint {
      margin: var(--mcrs-space-2) 0 0;
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
    }
    .mcrs-reports-noted-list {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-reports-noted-list li {
      display: flex;
      justify-content: space-between;
      gap: var(--mcrs-space-2);
      padding: var(--mcrs-space-1) 0;
      border-bottom: 1px solid var(--mcrs-color-border);
      overflow-wrap: anywhere;
    }
    .mcrs-reports-noted {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
    }
    .mcrs-reports-range {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-2);
      align-items: end;
    }
    .mcrs-reports-field {
      display: flex;
      flex: 1 1 9rem;
      flex-direction: column;
      gap: var(--mcrs-space-1);
      font-weight: 600;
    }
    .mcrs-reports-field input {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-weight: 400;
    }
    .mcrs-reports-quick,
    .mcrs-reports-groups,
    .mcrs-reports-export {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-2);
    }
    .mcrs-reports-chip {
      display: inline-flex;
      align-items: center;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      text-decoration: none;
      cursor: pointer;
    }
    .mcrs-reports-chip[aria-selected='true'] {
      border-color: var(--mcrs-color-accent);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-weight: 600;
    }
    .mcrs-reports-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-reports-totals {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: var(--mcrs-space-2);
      margin: 0;
    }
    .mcrs-reports-totals div {
      padding: var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-reports-totals dt {
      color: var(--mcrs-color-muted);
    }
    .mcrs-reports-totals dd {
      margin: 0;
      font-size: 1.5rem;
      font-weight: 700;
    }
    .mcrs-reports-empty {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-reports-table {
      width: 100%;
      border-collapse: collapse;
    }
    .mcrs-reports-table th,
    .mcrs-reports-table td {
      padding: var(--mcrs-space-2) var(--mcrs-space-1);
      border-bottom: 1px solid var(--mcrs-color-border);
      text-align: left;
    }
    .mcrs-reports-period {
      margin: 0;
      font-weight: 600;
    }
    .mcrs-reports-table .mcrs-reports-number {
      text-align: right;
      white-space: nowrap;
    }
  `,
})
export class ReportsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly groups = REPORT_GROUPS;
  protected readonly exact = signal(exactOf(this.route.snapshot.queryParams));
  protected readonly period = periodText;
  protected readonly from = signal(dateText(new Date()));
  protected readonly to = signal(dateText(new Date()));
  protected readonly report = signal<Report | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly selected = signal<ReportGroup>('items');
  protected readonly rows = computed<ReportRow[]>(() => this.report()?.[this.selected()] ?? []);
  protected readonly unknown = computed(() => UNKNOWN[this.selected()]);
  /** Counts the loads, so an older answer that comes late is dropped. */
  private loads = 0;
  private readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  ngOnInit(): Promise<void> {
    return this.load();
  }

  protected money(cents: number): string {
    return (cents / 100).toFixed(2);
  }

  protected setFrom(value: string): Promise<void> {
    this.from.set(value);
    return this.load();
  }

  protected setTo(value: string): Promise<void> {
    this.to.set(value);
    return this.load();
  }

  /** Leaves the exact period: back to choosing days (today), and the address without it. */
  protected async chooseDays(): Promise<void> {
    this.exact.set(null);
    await this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    return this.load();
  }

  protected quick(range: 'today' | 'yesterday' | 'month'): Promise<void> {
    const now = new Date();
    const today = dateText(now);
    if (range === 'today') this.from.set(today);
    if (range === 'yesterday') this.from.set(dateText(midnight(today, -1)));
    if (range === 'month') this.from.set(dateText(new Date(now.getFullYear(), now.getMonth(), 1)));
    this.to.set(range === 'yesterday' ? this.from() : today);
    return this.load();
  }

  /** The query of the chosen days: from local midnight to the midnight after the last day. */
  private query(): string | null {
    const exact = this.exact();
    if (exact !== null) return new URLSearchParams({ ...exact, tz: this.timeZone }).toString();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(this.from()) || !/^\d{4}-\d{2}-\d{2}$/.test(this.to()))
      return null;
    const from = midnight(this.from());
    const to = midnight(this.to(), 1);
    if (to <= from) return null;
    const params = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
      tz: this.timeZone,
    });
    return params.toString();
  }

  protected exportUrl(format: 'csv' | 'json'): string {
    return `${API}/export?${this.query() ?? ''}&format=${format}`;
  }

  private async load(): Promise<void> {
    const query = this.query();
    if (query === null) {
      this.loads++;
      this.report.set(null);
      this.notice.set('reports.invalidRange');
      return;
    }
    this.notice.set(null);
    const load = ++this.loads;
    try {
      const answer = await firstValueFrom(
        this.http.get<{ report: Report }>(`${API}/summary?${query}`),
      );
      if (load !== this.loads) return;
      this.report.set(answer.report);
    } catch {
      if (load !== this.loads) return;
      this.report.set(null);
      this.notice.set('reports.loadFailed');
    }
  }
}
