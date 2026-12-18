import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { GlobalSettings, TranslatePipe } from '@mcrs/core-client';
import { DEFAULT_QUICK_REASONS, MAX_DISCOUNT_REASON, type DiscountLogEntry } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/**
 * `/admin/discounts` (spec 13.11): who may give discounts and how much, the quick reasons (add,
 * rename, remove, move), and the audit log: what was given, removed or made smaller, newest first.
 * The rules are the global settings of the module and are saved with **Save**.
 */
@Component({
  selector: 'mcrs-discounts-page',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-discounts-page" data-mcrs-module="discounts">
      <h1>{{ 'discounts.pageTitle' | t }}</h1>

      <section class="mcrs-discounts-rules">
        <h2>{{ 'discounts.rules' | t }}</h2>
        <label class="mcrs-discounts-check">
          <input
            type="checkbox"
            class="mcrs-discounts-waiters"
            [checked]="waitersMayGive()"
            (change)="waitersMayGive.set($any($event.target).checked)"
          />
          {{ 'discounts.waitersMayGive' | t }}
        </label>
        <label class="mcrs-discounts-field">
          {{ 'discounts.maxPercent' | t }}
          <input
            class="mcrs-discounts-max"
            inputmode="numeric"
            autocomplete="off"
            [value]="maxPercent()"
            (input)="maxPercent.set($any($event.target).value)"
          />
          <small>{{ 'discounts.maxPercentHint' | t }}</small>
        </label>
        <label class="mcrs-discounts-check">
          <input
            type="checkbox"
            class="mcrs-discounts-only"
            [checked]="onlyQuickReasons()"
            (change)="onlyQuickReasons.set($any($event.target).checked)"
          />
          {{ 'discounts.onlyQuick' | t }}
        </label>

        <h3>{{ 'discounts.quickReasons' | t }}</h3>
        <ul class="mcrs-discounts-reasons">
          @for (reason of reasons(); track $index) {
            <li class="mcrs-discounts-reason">
              <input
                class="mcrs-discounts-reason-text"
                autocomplete="off"
                [attr.maxlength]="maxReason"
                [attr.aria-label]="'discounts.reasonLabel' | t: { n: $index + 1 }"
                [value]="reason"
                (input)="rename($index, $any($event.target).value)"
              />
              <button
                type="button"
                class="mcrs-discounts-up"
                [attr.aria-label]="'discounts.moveUp' | t: { name: reason }"
                [disabled]="$index === 0"
                (click)="move($index, -1)"
              >
                ▲
              </button>
              <button
                type="button"
                class="mcrs-discounts-down"
                [attr.aria-label]="'discounts.moveDown' | t: { name: reason }"
                [disabled]="$index === reasons().length - 1"
                (click)="move($index, 1)"
              >
                ▼
              </button>
              <button
                type="button"
                class="mcrs-discounts-delete"
                [attr.aria-label]="'discounts.delete' | t: { name: reason }"
                (click)="remove($index)"
              >
                ✕
              </button>
            </li>
          }
        </ul>
        <div class="mcrs-discounts-add">
          <input
            class="mcrs-discounts-new"
            autocomplete="off"
            [attr.maxlength]="maxReason"
            [attr.placeholder]="'discounts.newReason' | t"
            [value]="newReason()"
            (input)="newReason.set($any($event.target).value)"
            (keydown.enter)="$event.preventDefault(); add()"
          />
          <button
            type="button"
            class="mcrs-discounts-add-button"
            [disabled]="!canAdd()"
            (click)="add()"
          >
            {{ 'discounts.add' | t }}
          </button>
        </div>

        @if (saveFailed()) {
          <p class="mcrs-discounts-error" role="alert">{{ 'discounts.saveFailed' | t }}</p>
        }
        @if (saved()) {
          <p class="mcrs-discounts-saved" role="status">{{ 'discounts.saved' | t }}</p>
        }
        <button type="button" class="mcrs-discounts-save" [disabled]="busy()" (click)="save()">
          {{ 'discounts.save' | t }}
        </button>
      </section>

      <section class="mcrs-discounts-log">
        <h2>{{ 'discounts.log' | t }}</h2>
        @if (failed()) {
          <p class="mcrs-discounts-error" role="alert">{{ 'discounts.logFailed' | t }}</p>
        } @else if (entries().length === 0) {
          <p class="mcrs-discounts-hint">{{ 'discounts.logEmpty' | t }}</p>
        } @else {
          <ul class="mcrs-discounts-list">
            @for (entry of entries(); track entry.id) {
              <li class="mcrs-discounts-entry">
                <span class="mcrs-discounts-what"
                  >{{ 'discounts.action.' + entry.action | t }}: {{ entry.reason }}</span
                >
                <span class="mcrs-discounts-sum"
                  >{{ sign(entry) }}{{ money(entry.amountCents) }}</span
                >
                <span class="mcrs-discounts-who"
                  >{{ entry.userName || ('discounts.system' | t) }} · {{ time(entry.at) }}</span
                >
              </li>
            }
          </ul>
        }
      </section>
    </div>
  `,
  styles: `
    .mcrs-discounts-page {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-4);
    }
    h1,
    h2,
    h3 {
      margin: 0;
    }
    section {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    .mcrs-discounts-check {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
    }
    .mcrs-discounts-field {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 500;
    }
    .mcrs-discounts-field small,
    .mcrs-discounts-hint,
    .mcrs-discounts-who {
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
      font-weight: 400;
    }
    input:not([type='checkbox']) {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: max(16px, var(--mcrs-font-size-base));
    }
    .mcrs-discounts-reasons,
    .mcrs-discounts-list {
      display: grid;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-discounts-reason,
    .mcrs-discounts-add {
      display: flex;
      gap: var(--mcrs-space-1);
    }
    .mcrs-discounts-reason input,
    .mcrs-discounts-add input {
      flex: 1;
      min-width: 0;
    }
    button {
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    button:disabled {
      opacity: 0.4;
    }
    .mcrs-discounts-save {
      border-color: var(--mcrs-color-accent);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-weight: 600;
    }
    .mcrs-discounts-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-discounts-saved {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-discounts-entry {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: var(--mcrs-space-1) var(--mcrs-space-2);
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-discounts-what {
      font-weight: 600;
    }
    .mcrs-discounts-who {
      grid-column: 1 / -1;
    }
  `,
})
export class DiscountsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly settings = inject(GlobalSettings);
  protected readonly maxReason = MAX_DISCOUNT_REASON;
  protected readonly waitersMayGive = signal(true);
  protected readonly maxPercent = signal('');
  protected readonly onlyQuickReasons = signal(false);
  protected readonly reasons = signal<string[]>([...DEFAULT_QUICK_REASONS]);
  protected readonly newReason = signal('');
  protected readonly entries = signal<DiscountLogEntry[]>([]);
  protected readonly failed = signal(false);
  protected readonly saveFailed = signal(false);
  protected readonly saved = signal(false);
  protected readonly busy = signal(false);

  async ngOnInit(): Promise<void> {
    await Promise.all([this.loadSettings(), this.loadLog()]);
  }

  private async loadSettings(): Promise<void> {
    try {
      const { values } = await this.settings.get('discounts');
      this.waitersMayGive.set(values['waitersMayGive'] !== false);
      this.maxPercent.set(
        typeof values['maxWaiterPercent'] === 'number' ? String(values['maxWaiterPercent']) : '',
      );
      this.onlyQuickReasons.set(values['onlyQuickReasons'] === true);
      if (Array.isArray(values['quickReasons']))
        this.reasons.set(
          (values['quickReasons'] as unknown[]).filter((r): r is string => typeof r === 'string'),
        );
    } catch {
      // The defaults stay; saving still works.
    }
  }

  private async loadLog(): Promise<void> {
    this.failed.set(false);
    try {
      const answer = await firstValueFrom(
        this.http.get<{ entries: DiscountLogEntry[] }>('/api/discounts/log'),
      );
      this.entries.set(answer.entries);
    } catch {
      this.failed.set(true);
    }
  }

  protected canAdd(): boolean {
    const text = this.newReason().trim();
    return text !== '' && !this.reasons().includes(text) && this.reasons().length < 30;
  }

  protected add(): void {
    if (!this.canAdd()) return;
    this.reasons.set([...this.reasons(), this.newReason().trim()]);
    this.newReason.set('');
  }

  protected rename(index: number, text: string): void {
    this.reasons.set(this.reasons().map((reason, i) => (i === index ? text : reason)));
  }

  protected remove(index: number): void {
    this.reasons.set(this.reasons().filter((_, i) => i !== index));
  }

  protected move(index: number, by: -1 | 1): void {
    const next = [...this.reasons()];
    const other = index + by;
    if (other < 0 || other >= next.length) return;
    [next[index], next[other]] = [next[other]!, next[index]!];
    this.reasons.set(next);
  }

  protected async save(): Promise<void> {
    this.saveFailed.set(false);
    this.saved.set(false);
    const max = this.maxPercent().trim();
    const values: Record<string, unknown> = {
      waitersMayGive: this.waitersMayGive(),
      onlyQuickReasons: this.onlyQuickReasons(),
      quickReasons: this.reasons()
        .map((reason) => reason.trim())
        .filter((reason) => reason !== ''),
      ...(max === '' ? {} : { maxWaiterPercent: Number(max) }),
    };
    this.busy.set(true);
    try {
      await this.settings.save('discounts', values);
      this.reasons.set(values['quickReasons'] as string[]);
      this.saved.set(true);
    } catch {
      this.saveFailed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  protected money(cents: number): string {
    return (cents / 100).toFixed(2);
  }

  protected sign(entry: DiscountLogEntry): string {
    return entry.action === 'removed' || entry.action === 'adjusted' ? '+' : '−';
  }

  protected time(iso: string): string {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  }
}
