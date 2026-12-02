import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { GlobalSettingsAnswer } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** The browser storage key of a module's device settings. */
export const deviceSettingsKey = (moduleId: string): string => `mcrs.settings.${moduleId}`;

/**
 * Device settings (spec 12.2, scope `device`): kept in this browser under `mcrs.settings.<moduleId>`,
 * so every phone has its own (theme, language). Values are JSON. When the browser does not allow
 * storage (private mode, blocked site data), reading gives null and saving does nothing.
 */
@Injectable({ providedIn: 'root' })
export class DeviceSettings {
  /** The saved values of a module, or null when there are none (or they cannot be read). */
  get<T = Record<string, unknown>>(moduleId: string): T | null {
    try {
      const text = localStorage.getItem(deviceSettingsKey(moduleId));
      return text === null ? null : (JSON.parse(text) as T);
    } catch {
      return null;
    }
  }

  /** Saves the values of a module. Returns false when the browser does not allow it. */
  set(moduleId: string, values: unknown): boolean {
    try {
      localStorage.setItem(deviceSettingsKey(moduleId), JSON.stringify(values));
      return true;
    } catch {
      return false;
    }
  }

  remove(moduleId: string): void {
    try {
      localStorage.removeItem(deviceSettingsKey(moduleId));
    } catch {
      // Nothing to remove when storage is not allowed.
    }
  }
}

/**
 * Global settings (spec 12.2, scope `global`): stored on the server by the settings module
 * (`/api/settings/:moduleId`), admin only, checked against the module's configSchema. Errors (403, a
 * 400 `settings.invalid` with `details.problems`) reach the caller as HttpErrorResponse.
 *
 * The routes are those of the module with the id `settings`: a module that replaces it has to keep
 * that id (spec 12.2; a client contract instead is open decision 9).
 */
@Injectable({ providedIn: 'root' })
export class GlobalSettings {
  private readonly http = inject(HttpClient);

  get(moduleId: string): Promise<GlobalSettingsAnswer> {
    return firstValueFrom(
      this.http.get<GlobalSettingsAnswer>(`/api/settings/${encodeURIComponent(moduleId)}`),
    );
  }

  save(moduleId: string, values: Record<string, unknown>): Promise<GlobalSettingsAnswer> {
    return firstValueFrom(
      this.http.put<GlobalSettingsAnswer>(`/api/settings/${encodeURIComponent(moduleId)}`, {
        values,
      }),
    );
  }
}
