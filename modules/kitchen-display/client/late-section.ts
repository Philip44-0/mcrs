import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { GlobalSettings, TranslatePipe } from '@mcrs/core-client';

/** Whole minutes from 1 to 240, or nothing. */
const minutes = (text: string) =>
  /^\d{1,3}$/.test(text) && +text >= 1 && +text <= 240 ? Number(text) : null;

/**
 * The admin's section "Kitchen display" on the settings page (spec 13.5a): from which minute a ticket
 * is late, an optional warning before that, and whether the tickets show their age.
 */
@Component({
  selector: 'mcrs-kitchen-late-section',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="mcrs-kitchen-field">
      {{ 'kitchen-display.lateAfter' | t }}
      <input
        class="mcrs-kitchen-late-minutes"
        inputmode="numeric"
        autocomplete="off"
        [value]="late()"
        (input)="late.set($any($event.target).value)"
      />
    </label>
    <label class="mcrs-kitchen-field">
      {{ 'kitchen-display.warnAfter' | t }}
      <input
        class="mcrs-kitchen-warn-minutes"
        inputmode="numeric"
        autocomplete="off"
        [value]="warn()"
        (input)="warn.set($any($event.target).value)"
      />
    </label>
    <label class="mcrs-kitchen-check">
      <input
        type="checkbox"
        class="mcrs-kitchen-show-minutes"
        [checked]="showMinutes()"
        (change)="showMinutes.set($any($event.target).checked)"
      />
      {{ 'kitchen-display.showMinutes' | t }}
    </label>
    @if (error(); as key) {
      <p class="mcrs-kitchen-error" role="alert">{{ key | t }}</p>
    }
    @if (saved()) {
      <p role="status">{{ 'kitchen-display.saved' | t }}</p>
    }
    <button type="button" class="mcrs-kitchen-save" (click)="save()">
      {{ 'kitchen-display.save' | t }}
    </button>
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    .mcrs-kitchen-field {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 600;
    }
    input:not([type='checkbox']) {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-kitchen-check {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
    }
    p {
      margin: 0;
    }
    .mcrs-kitchen-error {
      color: var(--mcrs-color-danger);
    }
    .mcrs-kitchen-save {
      min-height: var(--mcrs-tap-target);
      border: 0;
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-weight: 600;
    }
  `,
})
export class LateSection implements OnInit {
  private readonly settings = inject(GlobalSettings);
  protected readonly late = signal('15');
  protected readonly warn = signal('');
  protected readonly showMinutes = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly saved = signal(false);

  async ngOnInit(): Promise<void> {
    try {
      const { values } = await this.settings.get('kitchen-display');
      this.late.set(String(values['lateAfterMinutes'] ?? 15));
      this.warn.set(String(values['warnAfterMinutes'] ?? ''));
      this.showMinutes.set(values['showMinutes'] !== false);
    } catch {
      this.error.set('kitchen-display.settingsFailed');
    }
  }

  protected async save(): Promise<void> {
    this.saved.set(false);
    this.error.set(null);
    const late = minutes(this.late().trim());
    const warnText = this.warn().trim();
    const warn = warnText === '' ? null : minutes(warnText);
    if (late === null || (warnText !== '' && warn === null)) {
      this.error.set('kitchen-display.badMinutes');
      return;
    }
    if (warn !== null && warn >= late) {
      this.error.set('kitchen-display.warnBeforeLate');
      return;
    }
    try {
      await this.settings.save('kitchen-display', {
        lateAfterMinutes: late,
        showMinutes: this.showMinutes(),
        ...(warn === null ? {} : { warnAfterMinutes: warn }),
      });
      this.saved.set(true);
    } catch (failure) {
      const refused = failure instanceof HttpErrorResponse && failure.status === 409;
      this.error.set(refused ? 'kitchen-display.warnBeforeLate' : 'kitchen-display.settingsFailed');
    }
  }
}
