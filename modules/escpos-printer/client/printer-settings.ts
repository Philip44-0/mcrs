import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { GlobalSettings, TranslatePipe } from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';

interface Printer {
  name: string;
  host: string;
  port: number;
  paperWidth: 58 | 80;
  language: 'en' | 'de';
}

const DEFAULTS: Omit<Printer, 'name'> = { host: '', port: 9100, paperWidth: 80, language: 'en' };
/** Letters, digits and "-", up to 32 (the server checks the same). */
const NAME = /^[A-Za-z0-9-]{1,32}$/;

/**
 * The printers in the settings: the list `printers`, or the earlier single printer (`host`, ...)
 * as the printer "printer". Never empty: without any, one empty printer to fill in.
 */
function printersOf(values: Record<string, unknown>): Printer[] {
  const list = Array.isArray(values['printers'])
    ? (values['printers'] as Array<Partial<Printer>>)
    : typeof values['host'] === 'string' && values['host'] !== ''
      ? [{ ...(values as Partial<Printer>), name: 'printer' }]
      : [];
  const printers = list.map((entry) => ({ ...DEFAULTS, ...entry, name: entry.name ?? '' }));
  return printers.length > 0 ? printers : [{ ...DEFAULTS, name: 'printer' }];
}

/** "printer", else the first free "printer-2", "printer-3", ... */
function freeName(printers: readonly Printer[]): string {
  const taken = new Set(printers.map((printer) => printer.name));
  if (!taken.has('printer')) return 'printer';
  let number = 2;
  while (taken.has(`printer-${number}`)) number++;
  return `printer-${number}`;
}

/**
 * The printers' section on the settings page (global, admins). Every printer has a name (its
 * target in the routing rules on `/admin/output`), an address, port, paper width and the language
 * of the printed words, and its own test print. Failures of real jobs are on `/admin/output`.
 */
@Component({
  selector: 'mcrs-printer-settings',
  imports: [FormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="mcrs-printer" (ngSubmit)="save()">
      @for (printer of printers(); track $index; let index = $index) {
        <fieldset class="mcrs-printer-card">
          <legend>{{ printer.name || ('escpos-printer.unnamed' | t) }}</legend>
          <label class="mcrs-printer-field">
            <span>{{ 'escpos-printer.name' | t }}</span>
            <input
              [attr.name]="'name-' + index"
              [ngModelOptions]="{ standalone: true }"
              autocomplete="off"
              maxlength="32"
              [ngModel]="printer.name"
              (ngModelChange)="set(index, 'name', $event)"
            />
          </label>
          <label class="mcrs-printer-field">
            <span>{{ 'escpos-printer.host' | t }}</span>
            <input
              [attr.name]="'host-' + index"
              [ngModelOptions]="{ standalone: true }"
              autocomplete="off"
              inputmode="url"
              placeholder="192.168.1.50"
              [ngModel]="printer.host"
              (ngModelChange)="set(index, 'host', $event)"
            />
          </label>
          <label class="mcrs-printer-field">
            <span>{{ 'escpos-printer.port' | t }}</span>
            <input
              [attr.name]="'port-' + index"
              [ngModelOptions]="{ standalone: true }"
              type="number"
              min="1"
              max="65535"
              [ngModel]="printer.port"
              (ngModelChange)="set(index, 'port', $event)"
            />
          </label>
          <label class="mcrs-printer-field">
            <span>{{ 'escpos-printer.paperWidth' | t }}</span>
            <select
              [attr.name]="'paperWidth-' + index"
              [ngModelOptions]="{ standalone: true }"
              [ngModel]="printer.paperWidth"
              (ngModelChange)="set(index, 'paperWidth', $event)"
            >
              <option [ngValue]="80">80 mm</option>
              <option [ngValue]="58">58 mm</option>
            </select>
          </label>
          <label class="mcrs-printer-field">
            <span>{{ 'escpos-printer.language' | t }}</span>
            <select
              [attr.name]="'language-' + index"
              [ngModelOptions]="{ standalone: true }"
              [ngModel]="printer.language"
              (ngModelChange)="set(index, 'language', $event)"
            >
              <option value="en">English</option>
              <option value="de">Deutsch</option>
            </select>
          </label>
          <div class="mcrs-printer-actions">
            <button
              type="button"
              class="mcrs-printer-button mcrs-printer-secondary mcrs-printer-test"
              [disabled]="busy()"
              (click)="test(index)"
            >
              {{ 'escpos-printer.test' | t }}
            </button>
            <button
              type="button"
              class="mcrs-printer-button mcrs-printer-secondary mcrs-printer-remove"
              [disabled]="busy()"
              [attr.aria-label]="'escpos-printer.removeNamed' | t: { name: printer.name }"
              (click)="remove(index)"
            >
              {{ 'escpos-printer.remove' | t }}
            </button>
          </div>
        </fieldset>
      }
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
          (click)="add()"
        >
          {{ 'escpos-printer.add' | t }}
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
    .mcrs-printer-card {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: var(--mcrs-space-2) var(--mcrs-space-3) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
    }
    .mcrs-printer-card legend {
      padding: 0 var(--mcrs-space-1);
      font-weight: 700;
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

  protected readonly printers = signal<Printer[]>(printersOf({}));
  protected readonly busy = signal(false);
  protected readonly notice = signal<{ key: string; failed: boolean; reason?: string } | null>(
    null,
  );

  async ngOnInit(): Promise<void> {
    try {
      const answer = await this.settings.get('escpos-printer');
      this.printers.set(printersOf(answer.values));
    } catch {
      this.notice.set({ key: 'escpos-printer.loadFailed', failed: true });
    }
  }

  protected set<K extends keyof Printer>(index: number, key: K, value: Printer[K]): void {
    this.printers.update((printers) =>
      printers.map((printer, at) => (at === index ? { ...printer, [key]: value } : printer)),
    );
  }

  protected add(): void {
    this.printers.update((printers) => [...printers, { ...DEFAULTS, name: freeName(printers) }]);
  }

  /** Removes a printer from the form; it is gone once saved. */
  protected remove(index: number): void {
    this.printers.update((printers) => printers.filter((_, at) => at !== index));
  }

  protected async save(): Promise<boolean> {
    this.notice.set(null);
    const printers = this.printers().map((printer) => ({
      name: printer.name.trim(),
      host: printer.host.trim(),
      port: Number(printer.port),
      paperWidth: printer.paperWidth,
      language: printer.language,
    }));
    const names = printers.map((printer) => printer.name);
    if (names.some((name) => !NAME.test(name)) || new Set(names).size !== names.length) {
      this.notice.set({ key: 'escpos-printer.badNames', failed: true });
      return false;
    }
    this.busy.set(true);
    try {
      const answer = await this.settings.save('escpos-printer', { printers });
      this.printers.set(printersOf(answer.values));
      this.notice.set({ key: 'escpos-printer.saved', failed: false });
      return true;
    } catch {
      this.notice.set({ key: 'escpos-printer.invalid', failed: true });
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** Saves first, so the test uses what is on the screen, then prints the test page there. */
  protected async test(index: number): Promise<void> {
    const name = this.printers()[index]?.name.trim() ?? '';
    if (!(await this.save())) return;
    this.busy.set(true);
    try {
      await firstValueFrom(
        this.http.post(`/api/escpos-printer/test/${encodeURIComponent(name)}`, null),
      );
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
