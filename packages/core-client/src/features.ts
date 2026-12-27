import { HttpClient } from '@angular/common/http';
import { Injectable, InjectionToken, effect, inject, signal, type Provider } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { FeaturesAnswer, FeatureSetting } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { LiveService } from './live';
import { CURRENT_USER } from './settings-sections';
import { DeviceSettings } from './settings-store';

/**
 * A function that an admin can switch on and off (spec 11.7, #233): a module registers it with
 * `provideFeature` and asks `FeatureFlags.on(id)` before it shows the function.
 */
export interface FeatureDef {
  /** `<module id>.<name>`, for example `orders.move`. */
  id: string;
  /** Translation key of the name. */
  titleKey: string;
  /** Translation key of a sentence that says what it does. */
  descriptionKey?: string;
  /** Translation key of the group the settings page lists it under. Default: the module id. */
  groupKey?: string;
  /** What a phone uses that did not choose, while the admin has not decided otherwise. */
  defaultOn: boolean;
}

export const FEATURES = new InjectionToken<FeatureDef[]>('mcrs features');

export function provideFeature(feature: FeatureDef): Provider {
  return { provide: FEATURES, useValue: feature, multi: true };
}

/** The device settings id under which a phone keeps its choices, `{ "<feature id>": boolean }`. */
export const FEATURE_CHOICES_ID = 'features';

function readChoices(device: DeviceSettings): Record<string, boolean> {
  const stored = device.get<Record<string, unknown>>(FEATURE_CHOICES_ID);
  const choices: Record<string, boolean> = {};
  if (typeof stored === 'object' && stored !== null && !Array.isArray(stored))
    for (const [id, value] of Object.entries(stored))
      if (typeof value === 'boolean') choices[id] = value;
  return choices;
}

/**
 * The switches of the features (spec 11.7). A feature is **on** when the admin allows it and, for this
 * phone, the choice of the waiter, or the admin's default when there is no choice. The decisions of
 * the admin (`GET /api/settings/_features`) are loaded once somebody is logged in and again when the
 * admin changes them (`features.changed`); the choice of the phone is a device setting. Without a
 * settings module nothing can be loaded and every feature is on, as it declares.
 */
@Injectable({ providedIn: 'root' })
export class FeatureFlags {
  private readonly http = inject(HttpClient);
  private readonly device = inject(DeviceSettings);
  private readonly features = inject(FEATURES, { optional: true }) ?? [];
  private readonly decided = signal<Record<string, FeatureSetting>>({});
  private readonly choices = signal<Record<string, boolean>>(readChoices(this.device));

  constructor() {
    const user = inject(CURRENT_USER);
    effect(() => {
      if (user() !== null) void this.load();
    });
    inject(LiveService)
      .changes('features.changed')
      .subscribe(() => void this.load());
    // The choices of this phone are replaced when the person logs in or changes them on another phone (#237).
    this.device.changes.pipe(takeUntilDestroyed()).subscribe((id) => {
      if (id === FEATURE_CHOICES_ID) this.choices.set(readChoices(this.device));
    });
  }

  /** The registered features, in the order of their registration. */
  list(): FeatureDef[] {
    return this.features;
  }

  /** Whether the admin allows the feature (true while nobody decided). */
  allowed(id: string): boolean {
    return this.decided()[id]?.allowed !== false;
  }

  /** What a phone without a choice uses: the admin's default, or what the feature declares. */
  defaultOn(id: string): boolean {
    return (
      this.decided()[id]?.defaultOn ?? this.features.find((f) => f.id === id)?.defaultOn ?? true
    );
  }

  /** The choice of this phone; null follows the default. */
  choice(id: string): boolean | null {
    return this.choices()[id] ?? null;
  }

  /** Whether the function is shown and works: allowed, and the choice of the phone or the default. */
  on(id: string): boolean {
    return this.allowed(id) && (this.choice(id) ?? this.defaultOn(id));
  }

  /** Saves the choice of this phone; null removes it, so the phone follows the default again. */
  setChoice(id: string, value: boolean | null): void {
    const next = { ...this.choices() };
    if (value === null) delete next[id];
    else next[id] = value;
    this.choices.set(next);
    if (Object.keys(next).length > 0) this.device.set(FEATURE_CHOICES_ID, next);
    else this.device.remove(FEATURE_CHOICES_ID);
  }

  /** Whether this person chose anything that differs from following the defaults. */
  hasChoices(): boolean {
    return Object.keys(this.choices()).length > 0;
  }

  /** Removes every choice, so all features follow the default again. */
  resetChoices(): void {
    this.choices.set({});
    this.device.remove(FEATURE_CHOICES_ID);
  }

  /** Loads the decisions of the admin again; a failure keeps what is known. */
  async load(): Promise<void> {
    try {
      const answer = await firstValueFrom(this.http.get<FeaturesAnswer>('/api/settings/_features'));
      this.decided.set(answer.features);
    } catch {
      // No settings module, or not logged in: the declared defaults stay.
    }
  }

  /** Saves the decisions of the admin (all features at once); admins only. */
  async saveDecisions(features: Record<string, FeatureSetting>): Promise<void> {
    const answer = await firstValueFrom(
      this.http.put<FeaturesAnswer>('/api/settings/_features', { features }),
    );
    this.decided.set(answer.features);
  }

  /** Forgets every decision of the admin, so each feature is allowed with its own default. */
  async resetDecisions(): Promise<void> {
    const answer = await firstValueFrom(
      this.http.delete<FeaturesAnswer>('/api/settings/_features'),
    );
    this.decided.set(answer.features);
  }

  /** The decisions as they are now, for the admin's page. */
  decisions(): Record<string, FeatureSetting> {
    return this.decided();
  }
}
