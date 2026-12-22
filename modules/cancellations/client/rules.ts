import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { GlobalSettings, TranslatePipe, TranslateService } from '@mcrs/core-client';
import { MAX_CANCEL_REASON } from '@mcrs/shared';
import { QUICK_REASONS } from './cancel-dialog';

const MAX_REASONS = 30;

/**
 * The rules on `/admin/cancellations` (spec 13.7): whether waiters may cancel and for how long, the
 * quick reasons (add, rename, move, remove) and whether free text is allowed. They are the global
 * settings of the module and are saved with **Save**.
 */
@Component({
  selector: 'mcrs-cancel-rules',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mcrs-cancel-rules">
      <h2>{{ 'cancellations.rules' | t }}</h2>
      <label class="mcrs-cancel-check">
        <input
          type="checkbox"
          class="mcrs-cancel-waiters"
          [checked]="waitersMayCancel()"
          (change)="waitersMayCancel.set($any($event.target).checked)"
        />
        {{ 'cancellations.waitersMayCancel' | t }}
      </label>
      <label class="mcrs-cancel-field">
        {{ 'cancellations.waiterMinutes' | t }}
        <input
          class="mcrs-cancel-minutes"
          inputmode="numeric"
          autocomplete="off"
          [value]="minutes()"
          (input)="minutes.set($any($event.target).value)"
        />
      </label>
      <label class="mcrs-cancel-check">
        <input
          type="checkbox"
          class="mcrs-cancel-only"
          [checked]="onlyQuickReasons()"
          (change)="onlyQuickReasons.set($any($event.target).checked)"
        />
        {{ 'cancellations.onlyQuick' | t }}
      </label>

      <h3>{{ 'cancellations.quickReasons' | t }}</h3>
      <ul class="mcrs-cancel-reasons">
        @for (reason of reasons(); track $index) {
          <li class="mcrs-cancel-row">
            <input
              class="mcrs-cancel-reason-text"
              autocomplete="off"
              [attr.maxlength]="maxReason"
              [attr.aria-label]="'cancellations.reasonLabel' | t: { n: $index + 1 }"
              [value]="reason"
              (input)="rename($index, $any($event.target).value)"
            />
            <button
              type="button"
              class="mcrs-cancel-up"
              [attr.aria-label]="'cancellations.moveUp' | t: { name: reason }"
              [disabled]="$index === 0"
              (click)="move($index, -1)"
            >
              ▲
            </button>
            <button
              type="button"
              class="mcrs-cancel-down"
              [attr.aria-label]="'cancellations.moveDown' | t: { name: reason }"
              [disabled]="$index === reasons().length - 1"
              (click)="move($index, 1)"
            >
              ▼
            </button>
            <button
              type="button"
              class="mcrs-cancel-delete"
              [attr.aria-label]="'cancellations.delete' | t: { name: reason }"
              (click)="remove($index)"
            >
              ✕
            </button>
          </li>
        }
      </ul>
      <div class="mcrs-cancel-row">
        <input
          class="mcrs-cancel-new"
          autocomplete="off"
          [attr.maxlength]="maxReason"
          [attr.placeholder]="'cancellations.newReason' | t"
          [value]="newReason()"
          (input)="newReason.set($any($event.target).value)"
          (keydown.enter)="$event.preventDefault(); add()"
        />
        <button type="button" class="mcrs-cancel-add-button" [disabled]="!canAdd()" (click)="add()">
          {{ 'cancellations.add' | t }}
        </button>
      </div>

      @if (error(); as key) {
        <p class="mcrs-cancel-log-error" role="alert">{{ key | t }}</p>
      }
      @if (saved()) {
        <p class="mcrs-cancel-saved" role="status">{{ 'cancellations.saved' | t }}</p>
      }
      <button type="button" class="mcrs-cancel-save" [disabled]="busy()" (click)="save()">
        {{ 'cancellations.save' | t }}
      </button>
    </section>
    <h2>{{ 'cancellations.logHeading' | t }}</h2>
  `,
  styles: `
    :host,
    section {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    h2,
    h3 {
      margin: 0;
    }
    .mcrs-cancel-check {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
    }
    .mcrs-cancel-field {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 500;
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
    .mcrs-cancel-reasons {
      display: grid;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-cancel-row {
      display: flex;
      gap: var(--mcrs-space-1);
    }
    .mcrs-cancel-row input {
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
    .mcrs-cancel-save {
      border-color: var(--mcrs-color-accent);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-weight: 600;
    }
    .mcrs-cancel-log-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-cancel-saved {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
  `,
})
export class CancelRules implements OnInit {
  private readonly settings = inject(GlobalSettings);
  private readonly translate = inject(TranslateService);
  protected readonly maxReason = MAX_CANCEL_REASON;
  protected readonly waitersMayCancel = signal(true);
  protected readonly minutes = signal('');
  protected readonly onlyQuickReasons = signal(false);
  protected readonly reasons = signal<string[]>(QUICK_REASONS.map((key) => this.translate.t(key)));
  protected readonly newReason = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly saved = signal(false);
  protected readonly busy = signal(false);

  async ngOnInit(): Promise<void> {
    try {
      const { values } = await this.settings.get('cancellations');
      this.waitersMayCancel.set(values['waitersMayCancel'] !== false);
      this.minutes.set(
        typeof values['waiterMinutes'] === 'number' ? String(values['waiterMinutes']) : '',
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

  protected canAdd(): boolean {
    const text = this.newReason().trim();
    return text !== '' && !this.reasons().includes(text) && this.reasons().length < MAX_REASONS;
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
    this.error.set(null);
    this.saved.set(false);
    const minutes = this.minutes().trim();
    if (minutes !== '' && !(/^\d{1,4}$/.test(minutes) && +minutes >= 1 && +minutes <= 1440)) {
      this.error.set('cancellations.badMinutes');
      return;
    }
    const quickReasons = this.reasons()
      .map((reason) => reason.trim())
      .filter((reason) => reason !== '');
    this.busy.set(true);
    try {
      await this.settings.save('cancellations', {
        waitersMayCancel: this.waitersMayCancel(),
        onlyQuickReasons: this.onlyQuickReasons(),
        ...(minutes === '' ? {} : { waiterMinutes: Number(minutes) }),
        quickReasons,
      });
      this.reasons.set(quickReasons);
      this.saved.set(true);
    } catch {
      this.error.set('cancellations.saveFailed');
    } finally {
      this.busy.set(false);
    }
  }
}
