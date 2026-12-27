import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { GlobalSettings, TranslatePipe } from '@mcrs/core-client';

/**
 * The admin's section "Close the till" on the settings page (spec 13.10): whether the till may be
 * closed while bills are open, and whether a backup is made. Saved on every change.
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
        [checked]="allowForce()"
        (change)="save({ allowForce: $any($event.target).checked })"
      />
      {{ 'till.allowForce' | t }}
    </label>
    <label class="mcrs-till-check">
      <input
        type="checkbox"
        class="mcrs-till-backup-on-close"
        [checked]="backupOnClose()"
        (change)="save({ backupOnClose: $any($event.target).checked })"
      />
      {{ 'till.backupOnClose' | t }}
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
    .mcrs-till-settings-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class TillSettings implements OnInit {
  private readonly settings = inject(GlobalSettings);
  protected readonly allowForce = signal(true);
  protected readonly backupOnClose = signal(true);
  protected readonly failed = signal(false);

  async ngOnInit(): Promise<void> {
    try {
      this.show((await this.settings.get('till')).values);
    } catch {
      this.failed.set(true);
    }
  }

  private show(values: Record<string, unknown>): void {
    this.allowForce.set(values['allowForce'] !== false);
    this.backupOnClose.set(values['backupOnClose'] !== false);
  }

  protected async save(change: { allowForce?: boolean; backupOnClose?: boolean }): Promise<void> {
    this.failed.set(false);
    const next = {
      allowForce: this.allowForce(),
      backupOnClose: this.backupOnClose(),
      ...change,
    };
    this.show(next);
    try {
      this.show((await this.settings.save('till', next)).values);
    } catch {
      this.failed.set(true);
    }
  }
}
