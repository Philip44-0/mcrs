import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  LiveService,
  SlotOutlet,
  TranslatePipe,
  TranslateService,
  tillClosingInjector,
} from '@mcrs/core-client';
import type { AutoBackupStatus, TillClosing } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

const API = '/api/till/closings';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined);
const moment = (iso: string) => `${date(iso)}, ${time(iso)}`;

type Step =
  { kind: 'idle' } | { kind: 'confirm' } | { kind: 'open'; tables: string[] } | { kind: 'busy' };

/**
 * `/admin/till` (spec 13.10): close the till (Kassenabschluss). Asks first, then closes; when
 * bills are still open it names their tables and offers to close anyway. Below, the closings,
 * newest first, each with its period, who closed, open bills and the backup, and the slots
 * `till.closing.figures` and `till.closing.links`, where other modules show what they know of the
 * period (reports and cancellations link to theirs). The till knows no module that fills them.
 */
@Component({
  selector: 'mcrs-till',
  imports: [SlotOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-till" data-mcrs-module="till">
      <h1>{{ 'till.title' | t }}</h1>
      <p class="mcrs-till-since">
        @if (since(); as since) {
          {{ 'till.since' | t: { time: moment(since) } }}
        } @else {
          {{ 'till.neverClosed' | t }}
        }
      </p>
      <p class="mcrs-till-hint">{{ 'till.hint' | t }}</p>

      @switch (step().kind) {
        @case ('confirm') {
          <div class="mcrs-till-panel mcrs-till-confirm" role="group">
            <p>{{ (backupOnClose() ? 'till.confirm' : 'till.confirmNoBackup') | t }}</p>
            <div class="mcrs-till-actions">
              <button
                type="button"
                class="mcrs-till-button mcrs-till-danger"
                (click)="close(false)"
              >
                {{ 'till.closeNow' | t }}
              </button>
              <button type="button" class="mcrs-till-button mcrs-till-secondary" (click)="cancel()">
                {{ 'till.cancel' | t }}
              </button>
            </div>
          </div>
        }
        @case ('open') {
          <div class="mcrs-till-panel" role="alert">
            <p class="mcrs-till-open">
              {{
                (allowForce() ? 'till.openBills' : 'till.openBillsBlocked')
                  | t: { tables: openTables() }
              }}
            </p>
            @if (!allowForce()) {
              <p class="mcrs-till-not-allowed">{{ 'till.forceNotAllowed' | t }}</p>
            }
            <div class="mcrs-till-actions">
              @if (allowForce()) {
                <button
                  type="button"
                  class="mcrs-till-button mcrs-till-danger"
                  (click)="close(true)"
                >
                  {{ 'till.closeAnyway' | t }}
                </button>
              }
              <button type="button" class="mcrs-till-button mcrs-till-secondary" (click)="cancel()">
                {{ 'till.cancel' | t }}
              </button>
            </div>
          </div>
        }
        @default {
          <div class="mcrs-till-actions">
            <button
              type="button"
              class="mcrs-till-button"
              [disabled]="step().kind === 'busy'"
              (click)="ask()"
            >
              {{ 'till.close' | t }}
            </button>
          </div>
        }
      }

      @if (notice(); as notice) {
        <p class="mcrs-till-notice" role="status">{{ notice.key | t: notice.params }}</p>
      }
      @if (error(); as error) {
        <p class="mcrs-till-error" role="alert">{{ error.key | t: error.params }}</p>
      }

      @if (autoBackup(); as auto) {
        <p class="mcrs-till-auto">
          {{
            (auto.lastGood ? 'till.autoBackup' : 'till.autoBackupNone')
              | t: { at: auto.at!, last: auto.lastGood ? moment(auto.lastGood) : '' }
          }}
        </p>
        @if (auto.lastError; as reason) {
          <p class="mcrs-till-error mcrs-till-auto-error" role="alert">
            {{ 'till.autoBackupFailed' | t: { reason } }}
          </p>
        }
      }

      <h2>{{ 'till.closings' | t }}</h2>
      @if (closings().length === 0) {
        <p class="mcrs-till-empty">{{ 'till.none' | t }}</p>
      } @else {
        <ul class="mcrs-till-list">
          @for (closing of closings(); track closing.id) {
            <li class="mcrs-till-closing">
              @if (closing.number) {
                <span class="mcrs-till-number">{{
                  'till.number' | t: { number: closing.number }
                }}</span>
              }
              <span class="mcrs-till-period">
                @if (closing.from === null) {
                  {{ 'till.until' | t: { time: moment(closing.to) } }}
                } @else {
                  {{ period(closing) }}
                }
              </span>
              <span class="mcrs-till-who">{{
                'till.closedBy' | t: { name: closing.closedBy.name }
              }}</span>
              @if (closing.openBills > 0) {
                <span class="mcrs-till-stayed">{{
                  'till.stayedOpen' | t: { count: closing.openBills }
                }}</span>
              }
              <span class="mcrs-till-backup">
                @if (closing.backup; as file) {
                  {{ 'till.backup' | t: { file } }}
                } @else {
                  {{ 'till.noBackup' | t }}
                }
              </span>
              <mcrs-slot name="till.closing.figures" [injector]="injectorOf(closing)" />
              <div class="mcrs-till-report">
                <button type="button" class="mcrs-till-small" (click)="print(closing)">
                  {{ 'till.print' | t }}
                </button>
                <span class="mcrs-till-download">
                  {{ 'till.download' | t }}
                  @for (format of formats; track format.id) {
                    <a class="mcrs-till-small" [href]="reportUrl(closing, format.id)" download>{{
                      format.label
                    }}</a>
                  }
                </span>
              </div>
              <mcrs-slot
                class="mcrs-till-links"
                name="till.closing.links"
                [injector]="injectorOf(closing)"
              />
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: `
    .mcrs-till {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-till h1,
    .mcrs-till h2,
    .mcrs-till p {
      margin: 0;
    }
    .mcrs-till h2 {
      font-size: 1.125rem;
    }
    .mcrs-till-since {
      font-weight: 600;
    }
    .mcrs-till-hint,
    .mcrs-till-empty,
    .mcrs-till-who,
    .mcrs-till-backup {
      color: var(--mcrs-color-muted);
    }
    .mcrs-till-panel {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
      padding: var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-till-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-2);
    }
    .mcrs-till-button {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 0;
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    .mcrs-till-danger {
      background: var(--mcrs-color-danger);
      color: var(--mcrs-color-on-accent);
    }
    .mcrs-till-secondary {
      border: 1px solid var(--mcrs-color-border);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
    }
    .mcrs-till-button:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .mcrs-till-error {
      color: var(--mcrs-color-danger);
    }
    .mcrs-till-list {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-till-closing {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-1);
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-till-report,
    .mcrs-till-download {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--mcrs-space-2);
    }
    .mcrs-till-small {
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
    }
    .mcrs-till-number {
      font-weight: 700;
    }
    .mcrs-till-period {
      font-weight: 600;
    }
    /* One line per module's figures. */
    .mcrs-till-closing mcrs-slot[name='till.closing.figures'] {
      display: flex;
      flex-direction: column;
    }
    .mcrs-till-closing mcrs-slot[name='till.closing.figures'] > span {
      display: block;
    }
    .mcrs-till-links {
      display: flex;
      flex-wrap: wrap;
      column-gap: var(--mcrs-space-3);
    }
    .mcrs-till-links:empty {
      display: none;
    }
  `,
})
export class TillPage implements OnInit {
  private readonly http = inject(HttpClient);

  private readonly injector = inject(Injector);
  /** One injector per closing for both of its slots, so their components are made once. */
  private readonly injectors = new WeakMap<TillClosing, Injector>();
  protected readonly closings = signal<TillClosing[]>([]);
  protected readonly since = signal<string | null>(null);
  /** Whether the admin lets the till be closed while bills are open. */
  protected readonly allowForce = signal(true);
  protected readonly backupOnClose = signal(true);
  /** The automatic backup, while it is on. */
  protected readonly autoBackup = signal<AutoBackupStatus | null>(null);
  protected readonly formats = [
    { id: 'txt', label: 'Text' },
    { id: 'csv', label: 'CSV' },
    { id: 'json', label: 'JSON' },
  ];
  private readonly translate = inject(TranslateService);

  constructor() {
    // A closing or an automatic backup elsewhere.
    inject(LiveService)
      .changes('till.changed')
      .pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => void this.load());
  }

  protected reportUrl(closing: TillClosing, format: string): string {
    const language = this.translate.language();
    return `${API}/${closing.id}/report?format=${format}&lang=${language}`;
  }

  protected async print(closing: TillClosing): Promise<void> {
    this.notice.set(null);
    this.error.set(null);
    try {
      await firstValueFrom(this.http.post(`${API}/${closing.id}/print`, null));
      this.notice.set({ key: 'till.printSent' });
    } catch {
      this.error.set({ key: 'till.printFailed' });
    }
  }
  protected readonly step = signal<Step>({ kind: 'idle' });
  protected readonly notice = signal<{ key: string; params?: Record<string, string> } | null>(null);
  protected readonly error = signal<{ key: string; params?: Record<string, string> } | null>(null);
  protected readonly moment = moment;

  ngOnInit(): Promise<void> {
    return this.load();
  }

  protected openTables(): string {
    const step = this.step();
    return step.kind === 'open' ? step.tables.join(', ') : '';
  }

  /** "30.11.2026, 18:00 – 23:40", across days with both dates (a closing with a start). */
  protected period(closing: TillClosing): string {
    const from = closing.from ?? closing.to;
    return date(from) === date(closing.to)
      ? `${date(closing.to)}, ${time(from)} – ${time(closing.to)}`
      : `${moment(from)} – ${moment(closing.to)}`;
  }

  /** What the slots of a closing inject: `TILL_CLOSING` (spec 11.2). */
  protected injectorOf(closing: TillClosing): Injector {
    let injector = this.injectors.get(closing);
    if (injector === undefined) {
      injector = tillClosingInjector(closing, this.injector);
      this.injectors.set(closing, injector);
    }
    return injector;
  }

  protected ask(): void {
    this.notice.set(null);
    this.error.set(null);
    this.step.set({ kind: 'confirm' });
  }

  protected cancel(): void {
    this.step.set({ kind: 'idle' });
  }

  protected async close(force: boolean): Promise<void> {
    this.step.set({ kind: 'busy' });
    try {
      const answer = await firstValueFrom(this.http.post<{ closing: TillClosing }>(API, { force }));
      const file = answer.closing.backup;
      this.notice.set(
        file === null
          ? { key: this.backupOnClose() ? 'till.closedNoBackup' : 'till.closedBackupOff' }
          : { key: 'till.closed', params: { file } },
      );
      this.step.set({ kind: 'idle' });
      await this.load();
    } catch (failure) {
      const error = failure instanceof HttpErrorResponse ? failure.error?.error : undefined;
      if (error?.code === 'orders.openBills') {
        const tables: unknown = error.details?.tables;
        this.step.set({
          kind: 'open',
          tables: Array.isArray(tables) ? tables.map(String) : [],
        });
        return;
      }
      this.step.set({ kind: 'idle' });
      this.error.set(
        error?.code === 'till.backupFailed'
          ? { key: 'till.backupFailed', params: { reason: String(error.message ?? '') } }
          : typeof error?.message === 'string' && error.message !== ''
            ? { key: 'till.failed', params: { reason: error.message } }
            : { key: 'till.failed', params: { reason: '' } },
      );
    }
  }

  private async load(): Promise<void> {
    try {
      const answer = await firstValueFrom(
        this.http.get<{
          closings: TillClosing[];
          since: string | null;
          allowForce?: boolean;
          backupOnClose?: boolean;
          autoBackup?: AutoBackupStatus;
        }>(API),
      );
      this.allowForce.set(answer.allowForce !== false);
      this.backupOnClose.set(answer.backupOnClose !== false);
      this.autoBackup.set(answer.autoBackup?.at ? answer.autoBackup : null);
      this.closings.set(answer.closings);
      this.since.set(answer.since);
    } catch {
      this.error.set({ key: 'till.loadFailed' });
    }
  }
}
