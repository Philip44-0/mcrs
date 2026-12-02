import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslatePipe, PasswordInput } from '@mcrs/core-client';
import {
  EXPORT_FILE_EXTENSION,
  type ImportMode,
  type ImportReport,
  type ImportRequest,
  type ImportResult,
  type ImportSectionStatus,
} from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** Where the browser downloads the export file (an admin's session cookie goes along). */
export const EXPORT_URL = '/api/import-export/export';
const DRY_RUN_URL = '/api/import-export/dry-run';
const IMPORT_URL = '/api/import-export/import';

/** Server error codes and the message shown for them. */
const MESSAGES: Record<string, string> = {
  'import.invalidFile': 'import-export.invalidFile',
  'import.tooLarge': 'import-export.tooLarge',
  'import.passwordRequired': 'import-export.passwordWrong',
  'import.expired': 'import-export.expired',
  'import.notImportable': 'import-export.notImportable',
  'auth.lastAdmin': 'import-export.lastAdmin',
};

/** The statuses that are written by an import. */
const WRITTEN: readonly ImportSectionStatus[] = ['compatible', 'needsMigration'];

/**
 * `/admin/import-export` (spec 15).
 *
 * - Export: a plain download link; the server answers with the file as an attachment. Sensitive data
 *   (users with their password hashes) only when the admin ticks the box.
 * - Import: choosing a file runs the dry run and shows its report. The admin picks merge or replace,
 *   decides about the users and confirms with their password; the import runs in one transaction.
 */
@Component({
  selector: 'mcrs-import-export-page',
  imports: [TranslatePipe, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-import-export" data-mcrs-module="import-export">
      <h1>{{ 'import-export.title' | t }}</h1>
      <section class="mcrs-import-export-card">
        <h2>{{ 'import-export.exportTitle' | t }}</h2>
        <p class="mcrs-import-export-hint">{{ 'import-export.exportHint' | t }}</p>
        <label class="mcrs-import-export-check mcrs-import-export-sensitive">
          <input
            type="checkbox"
            [checked]="sensitive()"
            (change)="sensitive.set($any($event.target).checked)"
          />
          <span>{{ 'import-export.sensitive' | t }}</span>
        </label>
        @if (sensitive()) {
          <p class="mcrs-import-export-warning" role="note">
            {{ 'import-export.sensitiveWarning' | t }}
          </p>
        }
        <a
          class="mcrs-import-export-button mcrs-import-export-download"
          [href]="exportUrl()"
          download
          >{{ 'import-export.download' | t }}</a
        >
      </section>

      <section class="mcrs-import-export-card mcrs-import-export-import">
        <h2>{{ 'import-export.importTitle' | t }}</h2>
        <p class="mcrs-import-export-hint">{{ 'import-export.importHint' | t }}</p>
        <label class="mcrs-import-export-file">
          <span>{{ 'import-export.chooseFile' | t }}</span>
          <input
            type="file"
            [accept]="extension"
            [disabled]="busy()"
            (change)="choose($any($event.target))"
          />
        </label>
        @if (notice(); as key) {
          <p class="mcrs-import-export-warning" role="alert">{{ key | t }}</p>
        }
        @if (done(); as done) {
          <p class="mcrs-import-export-done" role="status">
            {{ 'import-export.done' | t: { modules: done.imported.join(', ') || '–' } }}
          </p>
        }
        @if (report(); as report) {
          <p class="mcrs-import-export-hint">
            {{
              (report.sameInstallation
                ? 'import-export.sameInstallation'
                : 'import-export.otherInstallation'
              ) | t: { created: when(report.created), fingerprint: report.fingerprint }
            }}
          </p>
          <ul class="mcrs-import-export-report">
            @for (section of report.sections; track section.moduleId) {
              <li
                class="mcrs-import-export-section"
                [class.mcrs-import-export-bad]="
                  section.status === 'incompatible' || section.status === 'checksumFailed'
                "
              >
                <span class="mcrs-import-export-module">{{ section.moduleId }}</span>
                <span class="mcrs-import-export-status">{{
                  'import-export.status.' + section.status | t
                }}</span>
                @if (section.sensitive && written(section.status) && !includeSensitive()) {
                  <span class="mcrs-import-export-hint">{{
                    'import-export.sensitiveSkipped' | t
                  }}</span>
                }
              </li>
            }
          </ul>

          @if (report.importable) {
            <fieldset class="mcrs-import-export-mode">
              <legend>{{ 'import-export.mode' | t }}</legend>
              <label class="mcrs-import-export-check">
                <input
                  type="radio"
                  name="mcrs-import-mode"
                  value="merge"
                  [checked]="mode() === 'merge'"
                  (change)="mode.set('merge')"
                />
                <span>{{ 'import-export.merge' | t }}</span>
              </label>
              <label class="mcrs-import-export-check">
                <input
                  type="radio"
                  name="mcrs-import-mode"
                  value="replace"
                  [checked]="mode() === 'replace'"
                  (change)="mode.set('replace')"
                />
                <span>{{ 'import-export.replace' | t }}</span>
              </label>
            </fieldset>
            @if (hasUsers()) {
              <label class="mcrs-import-export-check mcrs-import-export-users">
                <input
                  type="checkbox"
                  [checked]="includeSensitive()"
                  (change)="includeSensitive.set($any($event.target).checked)"
                />
                <span>{{ 'import-export.importUsers' | t }}</span>
              </label>
              @if (includeSensitive()) {
                <p class="mcrs-import-export-warning" role="note">
                  {{ 'import-export.importUsersWarning' | t }}
                </p>
              }
            }
            <label class="mcrs-import-export-password">
              <span>{{ 'import-export.password' | t }}</span>
              <mcrs-password-input>
                <input
                  type="password"
                  autocomplete="current-password"
                  [value]="password()"
                  (input)="password.set($any($event.target).value)"
                />
              </mcrs-password-input>
            </label>
            <button
              type="button"
              class="mcrs-import-export-button mcrs-import-export-run"
              [class.mcrs-import-export-danger]="mode() === 'replace'"
              [disabled]="busy() || password() === ''"
              (click)="runImport()"
            >
              {{
                (mode() === 'replace' ? 'import-export.runReplace' : 'import-export.runMerge') | t
              }}
            </button>
          } @else {
            <p class="mcrs-import-export-warning" role="alert">
              {{ 'import-export.notImportable' | t }}
            </p>
          }
        }
      </section>
    </div>
  `,
  styles: `
    .mcrs-import-export {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-import-export h1,
    .mcrs-import-export h2 {
      margin: 0;
    }
    .mcrs-import-export-card {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--mcrs-space-2);
      padding: var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-import-export-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-import-export-check {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
      cursor: pointer;
    }
    .mcrs-import-export-check input {
      width: 1.25rem;
      height: 1.25rem;
      margin: 0;
      accent-color: var(--mcrs-color-accent);
    }
    .mcrs-import-export-warning {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-import-export-done {
      margin: 0;
      color: var(--mcrs-color-accent);
      font-weight: 600;
    }
    .mcrs-import-export-file,
    .mcrs-import-export-password {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-1);
      align-self: stretch;
    }
    .mcrs-import-export-file input,
    .mcrs-import-export-password input {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-bg);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-import-export-file input {
      padding: var(--mcrs-space-2);
    }
    .mcrs-import-export-report {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-1);
      align-self: stretch;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-import-export-section {
      display: flex;
      flex-wrap: wrap;
      gap: 0 var(--mcrs-space-2);
      padding: var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
    }
    .mcrs-import-export-module {
      font-weight: 600;
    }
    .mcrs-import-export-bad {
      border-color: var(--mcrs-color-danger);
      color: var(--mcrs-color-danger);
    }
    .mcrs-import-export-mode {
      display: flex;
      flex-direction: column;
      margin: 0;
      padding: 0;
      border: 0;
    }
    .mcrs-import-export-mode legend {
      padding: 0;
      font-weight: 600;
    }
    .mcrs-import-export-button {
      display: inline-flex;
      align-items: center;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 0;
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
    }
    .mcrs-import-export-danger {
      background: var(--mcrs-color-danger);
      color: var(--mcrs-color-on-danger);
    }
    .mcrs-import-export-button:disabled {
      opacity: 0.5;
      cursor: default;
    }
  `,
})
export class ImportExportPage {
  private readonly http = inject(HttpClient);
  /** The file picker offers export files only (JSON inside, `.mcrs` outside). */
  protected readonly extension = EXPORT_FILE_EXTENSION;

  /** Include sensitive sections (users) in the export. Off by default. */
  protected readonly sensitive = signal(false);
  protected readonly exportUrl = computed(() =>
    this.sensitive() ? `${EXPORT_URL}?sensitive=true` : EXPORT_URL,
  );

  protected readonly report = signal<ImportReport | null>(null);
  protected readonly mode = signal<ImportMode>('merge');
  /** Also import sensitive sections (users). Off by default. */
  protected readonly includeSensitive = signal(false);
  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);
  protected readonly done = signal<ImportResult | null>(null);

  /** The file has a sensitive section that the import could write. */
  protected readonly hasUsers = computed(
    () =>
      this.report()?.sections.some(
        (section) => section.sensitive && this.written(section.status),
      ) ?? false,
  );

  /** The export's date and time as this device shows dates. */
  protected when(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
  }

  protected written(status: ImportSectionStatus): boolean {
    return WRITTEN.includes(status);
  }

  /** A file was chosen: the dry run. */
  protected async choose(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (file === undefined) return;
    this.reset();
    await this.guarded(async () => {
      this.report.set(
        await firstValueFrom(
          this.http.post<ImportReport>(DRY_RUN_URL, file, {
            headers: { 'content-type': 'application/octet-stream' },
          }),
        ),
      );
    });
    input.value = ''; // the same file can be chosen again
  }

  /** Confirmed: the import of exactly the file of the dry run. */
  protected async runImport(): Promise<void> {
    const report = this.report();
    if (report === null) return;
    const request: ImportRequest = {
      token: report.token,
      mode: this.mode(),
      includeSensitive: this.includeSensitive(),
      password: this.password(),
    };
    await this.guarded(async () => {
      const result = await firstValueFrom(this.http.post<ImportResult>(IMPORT_URL, request));
      this.reset();
      this.done.set(result);
    });
  }

  private reset(): void {
    this.report.set(null);
    this.done.set(null);
    this.notice.set(null);
    this.mode.set('merge');
    this.includeSensitive.set(false);
    this.password.set('');
  }

  private async guarded(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    try {
      await work();
    } catch (failure) {
      const code =
        failure instanceof HttpErrorResponse
          ? (failure.error as { error?: { code?: string } } | null)?.error?.code
          : undefined;
      this.notice.set((code !== undefined && MESSAGES[code]) || 'import-export.failed');
      // A used-up or broken dry run cannot be confirmed again.
      if (code !== 'import.passwordRequired') this.report.set(null);
      this.password.set('');
    } finally {
      this.busy.set(false);
    }
  }
}
