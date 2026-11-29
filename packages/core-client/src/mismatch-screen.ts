import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { HandshakeService } from './handshake';
import { TranslatePipe } from './translate';

/**
 * Shown when the client was built from other modules than the server has (spec 9). It is part of the
 * core and depends on no module (no dialog service, no translation), so it works whatever is
 * installed. The fingerprints show their first 12 characters.
 */
@Component({
  selector: 'mcrs-mismatch-screen',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    @if (result(); as result) {
      <section class="mcrs-mismatch" role="alert" aria-labelledby="mcrs-mismatch-title">
        <h1 id="mcrs-mismatch-title">{{ 'core.mismatch.title' | t }}</h1>
        <p>
          {{ 'core.mismatch.intro' | t }}
          {{ (result.policy === 'block' ? 'core.mismatch.block' : 'core.mismatch.warn') | t }}
        </p>

        <dl class="mcrs-mismatch-fingerprints">
          <dt>{{ 'core.mismatch.serverExpects' | t }}</dt>
          <dd>
            <code>{{ short(result.server.clientFingerprint) }}</code>
          </dd>
          <dt>{{ 'core.mismatch.appHas' | t }}</dt>
          <dd>
            <code>{{ short(result.client.clientFingerprint) }}</code>
          </dd>
        </dl>

        @if (result.api.server !== result.api.client) {
          <p data-list="api">
            {{ 'core.mismatch.api' | t: { server: result.api.server, client: result.api.client } }}
          </p>
        }
        @if (result.diff.missingOnClient.length > 0) {
          <h2>{{ 'core.mismatch.missingOnClient' | t }}</h2>
          <ul data-list="missingOnClient">
            @for (item of result.diff.missingOnClient; track item) {
              <li>{{ item }}</li>
            }
          </ul>
        }
        @if (result.diff.missingOnServer.length > 0) {
          <h2>{{ 'core.mismatch.missingOnServer' | t }}</h2>
          <ul data-list="missingOnServer">
            @for (item of result.diff.missingOnServer; track item) {
              <li>{{ item }}</li>
            }
          </ul>
        }
        @if (result.diff.versionMismatch.length > 0) {
          <h2>{{ 'core.mismatch.versions' | t }}</h2>
          <ul data-list="versionMismatch">
            @for (item of result.diff.versionMismatch; track item.id) {
              <li>
                {{
                  'core.mismatch.version'
                    | t: { id: item.id, server: item.server, client: item.client }
                }}
              </li>
            }
          </ul>
        }

        <p class="mcrs-mismatch-hint">
          {{ 'core.mismatch.hint' | t }}
        </p>
        <div class="mcrs-mismatch-actions">
          <button type="button" class="mcrs-mismatch-reload" (click)="reload()">
            {{ 'core.mismatch.reload' | t }}
          </button>
          @if (result.policy === 'warn') {
            <button type="button" class="mcrs-mismatch-dismiss" (click)="handshake.dismiss()">
              {{ 'core.mismatch.continue' | t }}
            </button>
          }
        </div>
      </section>
    }
  `,
  styles: `
    .mcrs-mismatch {
      max-width: 40rem;
      margin: var(--mcrs-space-4) auto;
      padding: var(--mcrs-space-3);
      background: var(--mcrs-color-surface);
      border: 2px solid var(--mcrs-color-danger);
      border-radius: var(--mcrs-radius);
    }
    h1 {
      margin-top: 0;
      font-size: 1.25rem;
      color: var(--mcrs-color-danger);
    }
    h2 {
      font-size: 1rem;
      margin-bottom: var(--mcrs-space-1);
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: var(--mcrs-space-1) var(--mcrs-space-3);
    }
    dd {
      margin: 0;
    }
    ul {
      margin-top: 0;
      padding-left: var(--mcrs-space-4);
    }
    .mcrs-mismatch-hint {
      color: var(--mcrs-color-muted);
    }
    .mcrs-mismatch-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-2);
    }
    button {
      padding: 0 var(--mcrs-space-3);
      border-radius: var(--mcrs-radius);
      border: 1px solid var(--mcrs-color-border);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
    }
    .mcrs-mismatch-reload {
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      border-color: var(--mcrs-color-accent);
    }
  `,
})
export class MismatchScreen {
  protected readonly handshake = inject(HandshakeService);
  protected readonly result = computed(() => this.handshake.result());

  protected short(fingerprint: string): string {
    return fingerprint.slice(0, 12);
  }

  protected reload(): void {
    location.reload();
  }
}
