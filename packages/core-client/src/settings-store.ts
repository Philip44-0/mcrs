import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { GlobalSettingsAnswer } from '@mcrs/shared';
import { Subject, firstValueFrom } from 'rxjs';

/** The browser storage key of a module's device settings. */
export const deviceSettingsKey = (moduleId: string): string => `mcrs.settings.${moduleId}`;

/**
 * Device settings (spec 12.2, scope `device`): kept in this browser under `mcrs.settings.<moduleId>`,
 * so every phone has its own (theme, language). Values are JSON. When the browser does not allow
 * storage (private mode, blocked site data), reading gives null and saving does nothing.
 */
@Injectable({ providedIn: 'root' })
export class DeviceSettings {
  private readonly changed = new Subject<string>();
  /**
   * The id of the module whose settings were saved or removed, also when `PersonalSettings` replaced
   * them with the copy of the server: whoever shows a setting listens to it and reads it again.
   */
  readonly changes = this.changed.asObservable();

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
    } catch {
      return false;
    }
    this.changed.next(moduleId);
    return true;
  }

  remove(moduleId: string): void {
    try {
      localStorage.removeItem(deviceSettingsKey(moduleId));
    } catch {
      // Nothing to remove when storage is not allowed.
      return;
    }
    this.changed.next(moduleId);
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

  /** Removes what an admin saved, so the module is back to its default (spec 12.2). */
  reset(moduleId: string): Promise<GlobalSettingsAnswer> {
    return firstValueFrom(
      this.http.delete<GlobalSettingsAnswer>(`/api/settings/${encodeURIComponent(moduleId)}`),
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
