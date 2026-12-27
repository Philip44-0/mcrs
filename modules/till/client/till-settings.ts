import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { GlobalSettings, TranslatePipe } from '@mcrs/core-client';

interface Values {
  allowForce: boolean;
  backupOnClose: boolean;
  printReport: boolean;
  autoBackupAt: string;
  autoBackupKeep: number;
}

const DEFAULTS: Values = {
  allowForce: true,
  backupOnClose: true,
  printReport: true,
  autoBackupAt: '',
  autoBackupKeep: 30,
};

/** The saved values; what is missing is the default. */
function valuesOf(saved: Record<string, unknown>): Values {
  return {
    allowForce: saved['allowForce'] !== false,
    backupOnClose: saved['backupOnClose'] !== false,
    printReport: saved['printReport'] !== false,
    autoBackupAt: typeof saved['autoBackupAt'] === 'string' ? saved['autoBackupAt'] : '',
    autoBackupKeep: typeof saved['autoBackupKeep'] === 'number' ? saved['autoBackupKeep'] : 30,
  };
}

/**
 * The admin's section "Close the till" on the settings page (spec 13.10): closing with open bills,
 * the backup and the report of a closing, and the automatic backup. Saved on every change.
 */
@Component({
  selector: 'mcrs-till-settings',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="mcrs-till-check">
      <input
        type="checkbox"
        class="mcrs-till-allow-force"
        [checked]="values().allowForce"
        (change)="save({ allowForce: $any($event.target).checked })"
      />
      {{ 'till.allowForce' | t }}
    </label>
    <label class="mcrs-till-check">
      <input
        type="checkbox"
        class="mcrs-till-backup-on-close"
        [checked]="values().backupOnClose"
        (change)="save({ backupOnClose: $any($event.target).checked })"
      />
      {{ 'till.backupOnClose' | t }}
    </label>
    <label class="mcrs-till-check">
      <input
        type="checkbox"
        class="mcrs-till-print-report"
        [checked]="values().printReport"
        (change)="save({ printReport: $any($event.target).checked })"
      />
      {{ 'till.printReport' | t }}
    </label>
    <label class="mcrs-till-field">
      {{ 'till.autoBackupAt' | t }}
      <input
        type="time"
        class="mcrs-till-auto-at"
        [value]="values().autoBackupAt"
        (change)="save({ autoBackupAt: $any($event.target).value })"
      />
    </label>
    <label class="mcrs-till-field">
      {{ 'till.autoBackupKeep' | t }}
      <input
        type="number"
        min="1"
        max="365"
        class="mcrs-till-auto-keep"
        [value]="values().autoBackupKeep"
        (change)="save({ autoBackupKeep: +$any($event.target).value })"
      />
    </label>
    @if (failed()) {
      <p class="mcrs-till-settings-error" role="alert">{{ 'till.settingsFailed' | t }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-till-check {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
    }
    .mcrs-till-field {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 600;
    }
    .mcrs-till-field input {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-till-settings-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class TillSettings implements OnInit {
  private readonly settings = inject(GlobalSettings);
  protected readonly values = signal<Values>(DEFAULTS);
  protected readonly failed = signal(false);

  async ngOnInit(): Promise<void> {
    try {
      this.values.set(valuesOf((await this.settings.get('till')).values));
    } catch {
      this.failed.set(true);
    }
  }

  protected async save(change: Partial<Values>): Promise<void> {
    this.failed.set(false);
    const next = { ...this.values(), ...change };
    this.values.set(next);
    try {
      this.values.set(valuesOf((await this.settings.save('till', { ...next })).values));
    } catch {
      this.failed.set(true);
    }
  }
}
