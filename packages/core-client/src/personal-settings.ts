import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, Injector, effect, inject, untracked } from '@angular/core';
import type { PersonalSettingsAnswer } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { LiveService } from './live';
import { CURRENT_USER, SETTINGS_SECTIONS, type SettingsSection } from './settings-sections';
import { DeviceSettings } from './settings-store';

/** Whose personal settings the copy on this phone is (a user id); missing: nobody's yet. */
export const PERSONAL_OWNER_KEY = 'mcrs.personal.owner';
/** What was changed here and is not saved on the server yet: `{ userId, changes: { id: values | null } }`. */
export const PERSONAL_PENDING_KEY = 'mcrs.personal.pending';

/** How long to wait before trying again when the server did not answer (also when the phone is online again). */
const RETRY_MS = 30_000;

type Changes = Record<string, unknown>;

interface Pending {
  userId: string;
  changes: Changes;
}

/** The settings ids of the sections with the scope `user`, each once, in the order of the sections. */
export function personalSettingsIds(sections: readonly SettingsSection[]): string[] {
  const ids = sections
    .filter((section) => section.scope === 'user')
    .map((section) => section.settingsId ?? section.id.split('.')[0]!);
  return [...new Set(ids)];
}

/** JSON with the keys in order, so two copies of the same settings compare equal. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner,
  );
}

/**
 * Personal settings follow the person (spec 12.2, #237): what the sections with the scope `user` keep
 * in `DeviceSettings` (theme, language, the feature choices) is also saved per user on the server.
 *
 * - The phone keeps its local copy, so the app works offline and before the login answered.
 * - **At login** the copy of the server replaces the local copy (`GET /api/settings/_me`). What the
 *   server does not have yet is created from this phone's copy, but only when the copy is nobody's
 *   or the user's own: on a phone that another person used, their settings are removed and not mixed.
 * - **A change here** is sent at once (`PUT` or, when it is removed, `DELETE /api/settings/_me/:id`).
 *   When the server does not answer it is kept, also after a restart, and sent when the phone is
 *   online again; the latest change wins.
 * - **A change on another phone** of the same user arrives as the live message `settings.me.changed`.
 * - **At logout** the copies on the phone go, so the next person starts with the defaults.
 *
 * Nothing here blocks the app: every failure leaves the local copy in use.
 */
@Injectable({ providedIn: 'root' })
export class PersonalSettings {
  private readonly injector = inject(Injector);
  private readonly device = inject(DeviceSettings);
  private readonly all = inject(SETTINGS_SECTIONS, { optional: true }) ?? [];
  private active: string | null = null;
  /** The id that is being replaced by the copy of the server: not a change of the person. */
  private applying: string | null = null;
  /** Counts the changes made here per id, so an answer that was asked for earlier does not undo them. */
  private readonly versions = new Map<string, number>();
  private flushing = false;
  private flushAgain = false;
  /** What failed and has to be tried again: the login answer, the changes that wait. */
  private loginFailed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const user = inject(CURRENT_USER);
    effect(() => {
      const current = user();
      untracked(() => {
        if (current === null) this.logout();
        else if (current.id !== this.active) void this.login(current.id);
      });
    });
    this.device.changes.subscribe((id) => this.changedHere(id));
    inject(LiveService)
      .changes('settings.me.changed')
      .subscribe(() => void this.pull(false));
    const online = () => this.retry();
    if (typeof window !== 'undefined') window.addEventListener('online', online);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      if (typeof window !== 'undefined') window.removeEventListener('online', online);
    });
  }

  /** The sections that are known, for the ids that follow the person. */
  sections(): readonly SettingsSection[] {
    return this.all;
  }

  private ids(): string[] {
    return personalSettingsIds(this.all);
  }

  private http(): HttpClient {
    return this.injector.get(HttpClient);
  }

  // ------------------------------------------------------------------ login, logout

  private login(userId: string): Promise<void> {
    this.active = userId;
    return this.pull(true);
  }

  private logout(): void {
    if (this.active === null) return; // the app has just started: nobody logged in yet, nothing to clear
    this.active = null;
    clearTimeout(this.timer);
    for (const id of this.ids()) this.apply(id, null);
    this.write(PERSONAL_OWNER_KEY, null);
  }

  /**
   * Asks the server for the personal settings and applies them. `first` is the answer to a login:
   * what the server lacks is created from this phone; later (a live message) it is removed here too.
   */
  private async pull(first: boolean): Promise<void> {
    const userId = this.active;
    if (userId === null) return;
    const seen = new Map(this.versions);
    let answer: PersonalSettingsAnswer;
    try {
      answer = await firstValueFrom(this.http().get<PersonalSettingsAnswer>('/api/settings/_me'));
    } catch {
      if (first) this.loginFailed = true;
      this.later();
      return;
    }
    if (this.active !== userId) return; // somebody else logged in meanwhile
    if (first) this.loginFailed = false;

    const waiting = this.pending(userId);
    const owner = localStorage.getItem(PERSONAL_OWNER_KEY);
    for (const id of this.ids()) {
      if (id in waiting) {
        // newer than the server's copy: it stays, and it is sent
        this.apply(id, waiting[id]);
      } else if (this.versions.get(id) !== seen.get(id)) {
        // changed here while the answer was on its way: it is newer than the answer
      } else if (answer.modules[id] !== undefined) {
        this.apply(id, answer.modules[id].values);
      } else if (first && (owner === null || owner === userId)) {
        const mine = this.device.get(id);
        if (mine !== null) this.queue(userId, id, mine);
      } else {
        this.apply(id, null); // not on the server: not this person's, or reset on another phone
      }
    }
    if (first) {
      this.write(PERSONAL_OWNER_KEY, userId);
      void this.flush();
    }
  }

  // ------------------------------------------------------------------ changes made here

  private changedHere(id: string): void {
    const userId = this.active;
    if (userId === null || id === this.applying || !this.ids().includes(id)) return;
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
    this.queue(userId, id, this.device.get(id));
    void this.flush();
  }

  /** Remembers that this change has to reach the server; the latest one per id counts. */
  private queue(userId: string, id: string, values: unknown): void {
    const waiting = this.pending(userId);
    waiting[id] = values;
    this.write(PERSONAL_PENDING_KEY, { userId, changes: waiting } satisfies Pending);
  }

  /** What waits for the server, for this user (what waited for another user is dropped). */
  private pending(userId: string): Changes {
    try {
      const stored = JSON.parse(
        localStorage.getItem(PERSONAL_PENDING_KEY) ?? 'null',
      ) as Pending | null;
      if (
        stored?.userId === userId &&
        typeof stored.changes === 'object' &&
        stored.changes !== null
      )
        return { ...stored.changes };
    } catch {
      // damaged: nothing waits
    }
    this.write(PERSONAL_PENDING_KEY, null);
    return {};
  }

  /** Sends what waits. One run at a time; a change that comes meanwhile is sent in the next round. */
  private async flush(): Promise<void> {
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    this.flushing = true;
    try {
      do {
        this.flushAgain = false;
        const userId = this.active;
        if (userId === null) break;
        const sent = Object.entries(this.pending(userId));
        const results = await Promise.allSettled(
          sent.map(([id, values]) => {
            const url = `/api/settings/_me/${encodeURIComponent(id)}`;
            return firstValueFrom(
              values === null ? this.http().delete(url) : this.http().put(url, { values }),
            );
          }),
        );
        let failed = false;
        const left = this.pending(userId);
        sent.forEach(([id, values], index) => {
          if (results[index]!.status === 'rejected') failed = true;
          // only what was not changed again while it was on its way is done
          else if (id in left && stable(left[id]) === stable(values)) delete left[id];
        });
        this.write(
          PERSONAL_PENDING_KEY,
          Object.keys(left).length === 0 ? null : ({ userId, changes: left } satisfies Pending),
        );
        if (failed) this.later();
      } while (this.flushAgain);
    } finally {
      this.flushing = false;
    }
  }

  // ------------------------------------------------------------------ helpers

  /** Puts the settings of the server (or nothing: null) on this phone, and tells the screens if that changed something. */
  private apply(id: string, values: unknown): void {
    if (stable(this.device.get(id)) === stable(values)) return;
    this.applying = id;
    try {
      if (values === null) this.device.remove(id);
      else this.device.set(id, values);
    } finally {
      this.applying = null;
    }
  }

  /** Tries again after a while, or at once when the phone is online again. */
  private later(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.retry(), RETRY_MS);
  }

  private retry(): void {
    clearTimeout(this.timer);
    if (this.active === null) return;
    if (this.loginFailed) void this.pull(true);
    else void this.flush();
  }

  private write(key: string, value: unknown): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch {
      // The browser does not keep it; the settings still work until the page is closed.
    }
  }
}
