import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { LiveService } from './live';

/** Where the last known defaults are kept, so the next start shows them before the first paint. */
export const DEFAULTS_KEY = 'mcrs.defaults';

/** How long the very first start waits for the server. */
const FIRST_WAIT_MS = 3000;

type Values = Record<string, Record<string, unknown>>;

function cached(): Values | null {
  try {
    const value = JSON.parse(localStorage.getItem(DEFAULTS_KEY) ?? 'null') as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Values)
      : null;
  } catch {
    return null;
  }
}

/**
 * What an admin set for phones that did not choose, such as the appearance and the language (spec
 * 12.2): the settings that modules mark as public (`GET /api/settings/_public`, also before the
 * login). The rule for a setting with a default: the choice of the phone while the admin allows
 * choosing (`allowChoice`), else the admin's default, else what the module has built in. Without a
 * settings module there is nothing, and every phone behaves as before.
 */
@Injectable({ providedIn: 'root' })
export class AdminDefaults {
  private readonly http = inject(HttpClient, { optional: true });
  private readonly values = signal<Values>(cached() ?? {});
  private first: Promise<void> | null = null;

  constructor() {
    inject(LiveService)
      .changes('settings.changed')
      .pipe(takeUntilDestroyed())
      .subscribe(() => void this.load());
  }

  /** The public settings of a module; empty when the admin set nothing. */
  of(moduleId: string): Record<string, unknown> {
    return this.values()[moduleId] ?? {};
  }

  /** Whether a phone may choose for itself. */
  allowsChoice(moduleId: string): boolean {
    return this.of(moduleId)['allowChoice'] !== false;
  }

  /** Loads them once. Resolves at once when a kept copy exists; it is refreshed behind. */
  ensure(): Promise<void> {
    if (this.first === null) {
      const load = this.load();
      this.first =
        cached() !== null
          ? Promise.resolve()
          : Promise.race([
              load,
              new Promise<void>((resolve) => setTimeout(resolve, FIRST_WAIT_MS)),
            ]);
    }
    return this.first;
  }

  async load(): Promise<void> {
    if (this.http === null) return;
    try {
      const { modules } = await firstValueFrom(
        this.http.get<{ modules: Values }>('/api/settings/_public'),
      );
      this.values.set(modules);
      try {
        localStorage.setItem(DEFAULTS_KEY, JSON.stringify(modules));
      } catch {
        // Not kept: they are loaded again at the next start.
      }
    } catch {
      // No settings module, or no server: what is known stays.
    }
  }
}
