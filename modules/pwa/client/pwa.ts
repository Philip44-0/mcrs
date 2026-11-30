import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injectable,
  InjectionToken,
  computed,
  inject,
  isDevMode,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';
import { TranslatePipe } from '@mcrs/core-client';

/** What the browser offers (a token, so tests can say otherwise). */
export interface PwaEnvironment {
  /** HTTPS or localhost: service workers and installing need it. */
  secure: boolean;
  /** The browser knows service workers. */
  supported: boolean;
  /** The app runs installed (its own window, no browser bar). */
  standalone: boolean;
  /** Whether a service worker is active for this page (registered and running). */
  workerActive(): Promise<boolean>;
}

export const PWA_ENVIRONMENT = new InjectionToken<PwaEnvironment>('mcrs pwa environment', {
  providedIn: 'root',
  factory: () => {
    const window = inject(DOCUMENT).defaultView;
    return {
      secure: window?.isSecureContext === true,
      supported: window !== null && 'serviceWorker' in window.navigator,
      standalone: window?.matchMedia?.('(display-mode: standalone)').matches === true,
      workerActive: async () => {
        const registration = await window?.navigator.serviceWorker?.getRegistration();
        return registration?.active != null;
      },
    };
  },
});

/** Whether the service worker is registered at all: a production build on HTTPS or localhost. */
export function serviceWorkerWanted(
  environment: Pick<PwaEnvironment, 'secure' | 'supported'>,
): boolean {
  return !isDevMode() && environment.secure && environment.supported;
}

/** The browser's install prompt (`beforeinstallprompt`, Chromium only). */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * The module's state on this device: the install prompt the browser offered (kept from the start,
 * because the browser fires it only once) and whether a new version of the app is ready.
 */
@Injectable({ providedIn: 'root' })
export class PwaState {
  private readonly document = inject(DOCUMENT);
  readonly environment = inject(PWA_ENVIRONMENT);
  private readonly prompt = signal<InstallPrompt | null>(null);
  readonly installable = computed(() => this.prompt() !== null);
  readonly installed = signal(this.environment.standalone);

  /** Adds the web manifest and theme colour to the page and listens for the install prompt. */
  start(): void {
    const head = this.document.head;
    if (head.querySelector('link[rel="manifest"]') === null) {
      const manifest = this.document.createElement('link');
      manifest.rel = 'manifest';
      manifest.href = '/pwa/manifest.webmanifest';
      head.appendChild(manifest);
      const icon = this.document.createElement('link');
      icon.rel = 'apple-touch-icon';
      icon.href = '/pwa/icons/icon-192.png';
      head.appendChild(icon);
      const theme = this.document.createElement('meta');
      theme.name = 'theme-color';
      theme.content = '#1f6feb';
      head.appendChild(theme);
    }
    const window = this.document.defaultView;
    window?.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault(); // our own button asks instead of the browser's banner
      this.prompt.set(event as InstallPrompt);
    });
    window?.addEventListener('appinstalled', () => {
      this.prompt.set(null);
      this.installed.set(true);
    });
  }

  /** Shows the browser's install dialog. */
  async install(): Promise<void> {
    const prompt = this.prompt();
    if (prompt === null) return;
    this.prompt.set(null); // a prompt can be used once
    await prompt.prompt();
    if ((await prompt.userChoice).outcome === 'accepted') this.installed.set(true);
  }
}

/**
 * The section "App" on the settings page (spec 13.8, device): whether the app files are kept on this
 * device, why not (plain HTTP), an install button where the browser offers one, and updates.
 */
@Component({
  selector: 'mcrs-pwa-section',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="mcrs-pwa-status" [class.mcrs-pwa-off]="status() !== 'active'" role="status">
      {{ 'pwa.status.' + status() | t }}
    </p>
    @if (state.installed()) {
      <p class="mcrs-pwa-note">{{ 'pwa.installed' | t }}</p>
    }
    <div class="mcrs-pwa-actions">
      @if (state.installable()) {
        <button type="button" class="mcrs-pwa-button" (click)="state.install()">
          {{ 'pwa.install' | t }}
        </button>
      }
      @if (status() === 'active' || status() === 'starting') {
        @if (ready()) {
          <button type="button" class="mcrs-pwa-button" (click)="reload()">
            {{ 'pwa.reload' | t }}
          </button>
        } @else {
          <button
            type="button"
            class="mcrs-pwa-button mcrs-pwa-secondary"
            [disabled]="checking()"
            (click)="check()"
          >
            {{ 'pwa.check' | t }}
          </button>
        }
      }
    </div>
    @if (notice(); as key) {
      <p class="mcrs-pwa-note" role="status">{{ key | t }}</p>
    }
  `,
  styles: `
    .mcrs-pwa-status {
      margin: 0;
      font-weight: 600;
    }
    .mcrs-pwa-off {
      color: var(--mcrs-color-muted);
      font-weight: 400;
    }
    .mcrs-pwa-note {
      margin: var(--mcrs-space-2) 0 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-pwa-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-2);
      margin-top: var(--mcrs-space-2);
    }
    .mcrs-pwa-actions:empty {
      display: none;
    }
    .mcrs-pwa-button {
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
    .mcrs-pwa-secondary {
      border: 1px solid var(--mcrs-color-border);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
    }
    .mcrs-pwa-button:disabled {
      opacity: 0.5;
    }
  `,
})
export class PwaSection {
  protected readonly state = inject(PwaState);
  private readonly updates = inject(SwUpdate);
  private readonly document = inject(DOCUMENT);
  protected readonly ready = signal(false);
  protected readonly checking = signal(false);
  protected readonly notice = signal<string | null>(null);
  /** Whether the worker is registered and running yet (it registers some seconds after start). */
  private readonly running = signal(false);

  /**
   * insecure: plain HTTP; unsupported: old browser; inactive: a development build; starting: the
   * worker is not running yet (or the browser refused it); active.
   */
  protected readonly status = computed(() => {
    const { secure, supported } = this.state.environment;
    if (!secure) return 'insecure';
    if (!supported) return 'unsupported';
    if (!this.updates.isEnabled) return 'inactive';
    return this.running() ? 'active' : 'starting';
  });

  constructor() {
    void this.refresh();
    if (this.updates.isEnabled)
      this.updates.versionUpdates
        .pipe(takeUntilDestroyed(inject(DestroyRef)))
        .subscribe((event) => {
          if (event.type === 'VERSION_READY') this.ready.set(true);
        });
  }

  private async refresh(): Promise<void> {
    if (!this.updates.isEnabled) return;
    this.running.set(await this.state.environment.workerActive().catch(() => false));
  }

  protected async check(): Promise<void> {
    this.checking.set(true);
    this.notice.set(null);
    await this.refresh();
    try {
      const found = await this.updates.checkForUpdate();
      if (found) this.ready.set(true);
      else this.notice.set('pwa.upToDate');
    } catch {
      this.notice.set('pwa.checkFailed');
    } finally {
      this.checking.set(false);
    }
  }

  protected reload(): void {
    this.document.defaultView?.location.reload();
  }
}
