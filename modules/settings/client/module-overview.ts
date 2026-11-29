import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { TranslatePipe } from '@mcrs/core-client';
import type { ModuleOverview } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { copyText } from './copy';

/**
 * The built-in admin section "Modules" (spec 12.2): what is installed, read-only, with both
 * fingerprints (first 12 characters shown, the copy button copies all 64). The quickest way to compare
 * two installations. Modules cannot be switched here (principle 5: no hot swapping).
 */
@Component({
  selector: 'mcrs-settings-module-overview',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (overview(); as overview) {
      <dl class="mcrs-fingerprints">
        @for (entry of fingerprints(overview); track entry.key) {
          <div>
            <dt>{{ entry.key }}</dt>
            <dd>
              <code [title]="entry.value">{{ entry.value.slice(0, 12) }}</code>
              <button type="button" (click)="copy(entry.key, entry.value)">
                {{ (copied() === entry.key ? 'settings.copied' : 'settings.copy') | t }}
              </button>
            </dd>
          </div>
        }
      </dl>
      <table>
        <thead>
          <tr>
            <th scope="col">{{ 'settings.module' | t }}</th>
            <th scope="col">{{ 'settings.version' | t }}</th>
            <th scope="col">{{ 'settings.parts' | t }}</th>
            <th scope="col">{{ 'settings.provides' | t }}</th>
            <th scope="col">{{ 'settings.requires' | t }}</th>
          </tr>
        </thead>
        <tbody>
          @for (module of overview.modules; track module.id) {
            <tr [attr.data-module]="module.id">
              <th scope="row" [attr.data-label]="'settings.module' | t">
                {{ module.id }} <span class="mcrs-module-name">{{ module.name }}</span>
              </th>
              <td [attr.data-label]="'settings.version' | t">{{ module.version }}</td>
              <td [attr.data-label]="'settings.parts' | t">{{ module.parts.join(', ') }}</td>
              <td [attr.data-label]="'settings.provides' | t">
                {{ module.provides.join(', ') || '–' }}
              </td>
              <td [attr.data-label]="'settings.requires' | t">
                {{ module.requires.join(', ') || '–' }}
                @if (module.optional.length > 0) {
                  <span class="mcrs-module-optional"
                    >({{ 'settings.optional' | t }}: {{ module.optional.join(', ') }})</span
                  >
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
      <p class="mcrs-module-note">{{ 'settings.modulesNote' | t }}</p>
    } @else if (failed()) {
      <p role="alert">{{ 'settings.modulesFailed' | t }}</p>
    } @else {
      <p>{{ 'settings.loading' | t }}</p>
    }
  `,
  styles: `
    .mcrs-fingerprints {
      display: grid;
      gap: var(--mcrs-space-2);
      margin: 0 0 var(--mcrs-space-3);
    }
    .mcrs-fingerprints div {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--mcrs-space-1) var(--mcrs-space-2);
    }
    dt {
      min-width: 9rem;
      font-weight: 600;
    }
    dd {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      margin: 0;
    }
    code {
      font-size: 1rem;
    }
    button {
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      padding: var(--mcrs-space-1) var(--mcrs-space-2);
      border-bottom: 1px solid var(--mcrs-color-border);
      text-align: left;
      vertical-align: top;
    }
    thead th {
      color: var(--mcrs-color-muted);
      font-weight: 500;
    }
    .mcrs-module-name,
    .mcrs-module-optional,
    .mcrs-module-note {
      color: var(--mcrs-color-muted);
      font-weight: 400;
    }
    /* Phones: every module becomes a small card with labelled lines. */
    @media (max-width: 40rem) {
      thead {
        display: none;
      }
      table,
      tbody,
      tr,
      th,
      td {
        display: block;
      }
      tr {
        padding: var(--mcrs-space-2) 0;
        border-bottom: 1px solid var(--mcrs-color-border);
      }
      th,
      td {
        border: 0;
        padding: 0;
      }
      td::before {
        content: attr(data-label) ': ';
        color: var(--mcrs-color-muted);
      }
    }
  `,
})
export class ModuleOverviewSection implements OnInit {
  private readonly http = inject(HttpClient);
  protected readonly overview = signal<ModuleOverview | null>(null);
  protected readonly failed = signal(false);
  /** The fingerprint whose copy button was pressed last. */
  protected readonly copied = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    try {
      this.overview.set(
        await firstValueFrom(this.http.get<ModuleOverview>('/api/settings/_modules')),
      );
    } catch {
      this.failed.set(true);
    }
  }

  protected fingerprints(overview: ModuleOverview) {
    return [
      { key: 'fingerprint', value: overview.fingerprint },
      { key: 'clientFingerprint', value: overview.clientFingerprint },
    ];
  }

  async copy(key: string, value: string): Promise<void> {
    if (await copyText(value)) this.copied.set(key);
  }
}
