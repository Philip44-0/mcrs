import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { GlobalSettings, TranslatePipe } from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';

interface PrinterValues {
  host: string;
  port: number;
  paperWidth: 58 | 80;
  language: 'en' | 'de';
}

const DEFAULTS: PrinterValues = { host: '', port: 9100, paperWidth: 80, language: 'en' };

/**
 * The printer's section on the settings page (global, admins): address, port, paper width and the
 * language of the printed words, and a test print. Failures of real jobs are on `/admin/output`.
 */
@Component({
  selector: 'mcrs-printer-settings',
  imports: [FormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="mcrs-printer" (ngSubmit)="save()">
      <label class="mcrs-printer-field">
        <span>{{ 'escpos-printer.host' | t }}</span>
        <input
          name="host"
          autocomplete="off"
          inputmode="url"
          placeholder="192.168.1.50"
          [ngModel]="values().host"
          (ngModelChange)="set('host', $event)"
        />
      </label>
      <label class="mcrs-printer-field">
        <span>{{ 'escpos-printer.port' | t }}</span>
        <input
          name="port"
          type="number"
          min="1"
          max="65535"
          [ngModel]="values().port"
          (ngModelChange)="set('port', $event)"
        />
      </label>
      <label class="mcrs-printer-field">
        <span>{{ 'escpos-printer.paperWidth' | t }}</span>
        <select
          name="paperWidth"
          [ngModel]="values().paperWidth"
          (ngModelChange)="set('paperWidth', $event)"
        >
          <option [ngValue]="80">80 mm</option>
          <option [ngValue]="58">58 mm</option>
        </select>
      </label>
      <label class="mcrs-printer-field">
        <span>{{ 'escpos-printer.language' | t }}</span>
        <select
          name="language"
          [ngModel]="values().language"
          (ngModelChange)="set('language', $event)"
        >
          <option value="en">English</option>
          <option value="de">Deutsch</option>
        </select>
      </label>
      <p class="mcrs-printer-hint">{{ 'escpos-printer.hint' | t }}</p>
      @if (notice(); as notice) {
        <p
          class="mcrs-printer-notice"
          [class.mcrs-printer-failed]="notice.failed"
          [attr.role]="notice.failed ? 'alert' : 'status'"
        >
          {{ notice.key | t: { reason: notice.reason ?? '' } }}
        </p>
      }
      <div class="mcrs-printer-actions">
        <button type="submit" class="mcrs-printer-button" [disabled]="busy()">
          {{ 'escpos-printer.save' | t }}
        </button>
        <button
          type="button"
          class="mcrs-printer-button mcrs-printer-secondary"
          [disabled]="busy()"
          (click)="test()"
        >
          {{ 'escpos-printer.test' | t }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .mcrs-printer {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
    }
    .mcrs-printer-field {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-1);
      font-weight: 600;
    }
    .mcrs-printer-field input,
    .mcrs-printer-field select {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-weight: 400;
    }
    .mcrs-printer-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-printer-notice {
      margin: 0;
    }
    .mcrs-printer-failed {
      color: var(--mcrs-color-danger);
    }
    .mcrs-printer-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-2);
    }
    .mcrs-printer-button {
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
    .mcrs-printer-secondary {
      border: 1px solid var(--mcrs-color-border);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
    }
    .mcrs-printer-button:disabled {
      opacity: 0.5;
      cursor: default;
    }
  `,
})
export class PrinterSettingsSection implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly settings = inject(GlobalSettings);

  protected readonly values = signal<PrinterValues>(DEFAULTS);
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ key: string; failed: boolean; reason?: string } | null>(
    null,
  );

  async ngOnInit(): Promise<void> {
    try {
      const answer = await this.settings.get('escpos-printer');
      this.values.set({ ...DEFAULTS, ...(answer.values as Partial<PrinterValues>) });
    } catch {
      this.notice.set({ key: 'escpos-printer.loadFailed', failed: true });
    }
  }

  protected set<K extends keyof PrinterValues>(key: K, value: PrinterValues[K]): void {
    this.values.update((values) => ({ ...values, [key]: value }));
  }

  protected async save(): Promise<boolean> {
    this.busy.set(true);
    this.notice.set(null);
    const values = this.values();
    try {
      const answer = await this.settings.save('escpos-printer', {
        ...values,
        host: values.host.trim(),
        port: Number(values.port),
      });
      this.values.set({ ...DEFAULTS, ...(answer.values as Partial<PrinterValues>) });
      this.notice.set({ key: 'escpos-printer.saved', failed: false });
      return true;
    } catch {
      this.notice.set({ key: 'escpos-printer.invalid', failed: true });
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** Saves first, so the test uses what is on the screen, then prints the test page. */
  protected async test(): Promise<void> {
    if (!(await this.save())) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post('/api/escpos-printer/test', null));
      this.notice.set({ key: 'escpos-printer.printed', failed: false });
    } catch (failure) {
      const error = failure instanceof HttpErrorResponse ? failure.error?.error : undefined;
      this.notice.set(
        error?.code === 'escpos-printer.noAddress'
          ? { key: 'escpos-printer.noAddress', failed: true }
          : {
              key: 'escpos-printer.failed',
              failed: true,
              reason: typeof error?.message === 'string' ? error.message : '',
            },
      );
    } finally {
      this.busy.set(false);
    }
  }
}
