import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import {
  DIALOG_SERVICE,
  FeatureFlags,
  TranslatePipe,
  TranslateService,
  type FeatureDef,
} from '@mcrs/core-client';
import type { FeatureSetting } from '@mcrs/shared';
import { confirmReset } from './confirm-reset';

/** The registered features, grouped as the settings page lists them (the group's own key, or the module id). */
function grouped(
  features: readonly FeatureDef[],
): Array<{ key: string | null; label: string; features: FeatureDef[] }> {
  const groups = new Map<string, { key: string | null; label: string; features: FeatureDef[] }>();
  for (const feature of features) {
    const id = feature.groupKey ?? feature.id.split('.')[0] ?? feature.id;
    const group = groups.get(id) ?? { key: feature.groupKey ?? null, label: id, features: [] };
    group.features.push(feature);
    groups.set(id, group);
  }
  return [...groups.values()];
}

const STYLES = `
  :host {
    display: grid;
    gap: var(--mcrs-space-3);
  }
  .mcrs-features-group {
    margin: 0;
    font-size: 1rem;
    color: var(--mcrs-color-muted);
  }
  .mcrs-features-list {
    display: grid;
    gap: var(--mcrs-space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .mcrs-features-row {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: var(--mcrs-space-1) var(--mcrs-space-3);
    padding: var(--mcrs-space-2);
    border: 1px solid var(--mcrs-color-border);
    border-radius: var(--mcrs-radius);
    background: var(--mcrs-color-surface);
  }
  .mcrs-features-name {
    font-weight: 600;
  }
  .mcrs-features-what,
  .mcrs-features-default,
  .mcrs-features-hint {
    margin: 0;
    color: var(--mcrs-color-muted);
    font-size: 0.875rem;
  }
  .mcrs-features-what,
  .mcrs-features-default {
    grid-column: 1 / -1;
  }
  .mcrs-features-switches {
    display: flex;
    gap: var(--mcrs-space-2);
  }
  .mcrs-features-switch {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--mcrs-space-1);
    min-width: var(--mcrs-tap-target);
    min-height: var(--mcrs-tap-target);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--mcrs-color-text);
    font: inherit;
  }
  /* A box with a title over the switch (admins): one width, so the boxes of all rows line up. */
  .mcrs-features-box {
    width: 5.5rem;
    padding: var(--mcrs-space-1);
    border: 1px solid var(--mcrs-color-border);
    border-radius: var(--mcrs-radius);
    font-size: 0.75rem;
    line-height: 1.2;
    text-align: center;
  }
  .mcrs-features-track {
    position: relative;
    flex: none;
    width: 2.75rem;
    height: 1.5rem;
    border-radius: 999px;
    background: var(--mcrs-color-border);
    transition: background 0.15s;
  }
  .mcrs-features-track::after {
    content: '';
    position: absolute;
    top: 0.125rem;
    left: 0.125rem;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    background: var(--mcrs-color-surface);
    transition: transform 0.15s;
  }
  .mcrs-features-switch[aria-checked='true'] .mcrs-features-track {
    background: var(--mcrs-color-accent);
  }
  .mcrs-features-switch[aria-checked='true'] .mcrs-features-track::after {
    transform: translateX(1.25rem);
  }
  .mcrs-features-switch:disabled {
    opacity: 0.4;
  }
  .mcrs-features-reset {
    grid-column: 1 / -1;
    justify-self: start;
    min-height: var(--mcrs-tap-target);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--mcrs-color-accent);
    font: inherit;
  }
  .mcrs-features-reset-all {
    min-height: var(--mcrs-tap-target);
    border: 1px solid var(--mcrs-color-border);
    border-radius: var(--mcrs-radius);
    background: var(--mcrs-color-surface);
    color: var(--mcrs-color-accent);
    font: inherit;
    font-weight: 600;
  }
  .mcrs-features-reset-all:disabled {
    opacity: 0.4;
  }
  .mcrs-features-error {
    margin: 0;
    color: var(--mcrs-color-danger);
  }
`;

/**
 * The settings section "Features" for everybody (spec 11.7): the features the admin allows, each with
 * a toggle switch for this person, what the default is, and **Reset to default** once this phone chose.
 * Features the admin switched off are not listed.
 */
@Component({
  selector: 'mcrs-settings-features',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: STYLES,
  template: `
    @if (groups().length > 0) {
      <button
        type="button"
        class="mcrs-features-reset-all"
        [disabled]="!flags.hasChoices()"
        (click)="resetAll()"
      >
        {{ 'settings.features.resetAll' | t }}
      </button>
    }
    @for (group of groups(); track group.label) {
      <h3 class="mcrs-features-group">{{ group.key ? (group.key | t) : group.label }}</h3>
      <ul class="mcrs-features-list">
        @for (feature of group.features; track feature.id) {
          <li class="mcrs-features-row">
            <span class="mcrs-features-name">{{ feature.titleKey | t }}</span>
            <button
              type="button"
              role="switch"
              class="mcrs-features-switch"
              [attr.aria-checked]="flags.on(feature.id)"
              [attr.aria-label]="'settings.features.useFor' | t: { name: feature.titleKey | t }"
              (click)="flags.setChoice(feature.id, !flags.on(feature.id))"
            >
              <span class="mcrs-features-track" aria-hidden="true"></span>
            </button>
            @if (feature.descriptionKey) {
              <p class="mcrs-features-what">{{ feature.descriptionKey | t }}</p>
            }
            <p class="mcrs-features-default">
              {{
                (flags.defaultOn(feature.id)
                  ? 'settings.features.defaultIsOn'
                  : 'settings.features.defaultIsOff'
                ) | t
              }}
            </p>
            @if (flags.choice(feature.id) !== null) {
              <button
                type="button"
                class="mcrs-features-reset"
                (click)="flags.setChoice(feature.id, null)"
              >
                {{ 'settings.features.reset' | t }}
              </button>
            }
          </li>
        }
      </ul>
    } @empty {
      <p class="mcrs-features-hint">{{ 'settings.features.none' | t }}</p>
    }
  `,
})
export class FeaturesDeviceSection {
  protected readonly flags = inject(FeatureFlags);
  private readonly dialogs = inject(DIALOG_SERVICE, { optional: true });
  private readonly translate = inject(TranslateService);

  protected async resetAll(): Promise<void> {
    const confirmed = await confirmReset(
      this.dialogs,
      this.translate,
      this.translate.t('settings.features'),
      'settings.reset.mine',
    );
    if (confirmed) this.flags.resetChoices();
  }

  protected groups() {
    const allowed = this.flags.list().filter((feature) => this.flags.allowed(feature.id));
    return grouped(allowed);
  }
}

/**
 * The admin's section "Features" (spec 11.7): every registered feature with two toggle switches in
 * boxes of their own, **Allowed** / **Not allowed** (off: nobody can use it, waiters cannot turn it
 * on, the server refuses it) and **Default on** / **Default off** (what a waiter gets until they
 * choose). Every change is saved at once with all decisions; the decisions about
 * features that no module registers now are kept.
 */
@Component({
  selector: 'mcrs-settings-features-admin',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: STYLES,
  template: `
    <p class="mcrs-features-hint">{{ 'settings.features.adminHint' | t }}</p>
    @for (group of groups(); track group.label) {
      <h3 class="mcrs-features-group">{{ group.key ? (group.key | t) : group.label }}</h3>
      <ul class="mcrs-features-list">
        @for (feature of group.features; track feature.id) {
          <li class="mcrs-features-row">
            <span class="mcrs-features-name">{{ feature.titleKey | t }}</span>
            <span class="mcrs-features-switches">
              <button
                type="button"
                role="switch"
                class="mcrs-features-switch mcrs-features-box"
                [attr.aria-checked]="flags.allowed(feature.id)"
                [attr.aria-label]="
                  'settings.features.allowedFor' | t: { name: feature.titleKey | t }
                "
                [disabled]="busy()"
                (click)="change(feature.id, { allowed: !flags.allowed(feature.id) })"
              >
                <span class="mcrs-features-title">{{
                  (flags.allowed(feature.id)
                    ? 'settings.features.allowed'
                    : 'settings.features.notAllowed'
                  ) | t
                }}</span>
                <span class="mcrs-features-track" aria-hidden="true"></span>
              </button>
              <button
                type="button"
                role="switch"
                class="mcrs-features-switch mcrs-features-box"
                [attr.aria-checked]="flags.defaultOn(feature.id)"
                [attr.aria-label]="
                  'settings.features.defaultFor' | t: { name: feature.titleKey | t }
                "
                [disabled]="busy() || !flags.allowed(feature.id)"
                (click)="change(feature.id, { defaultOn: !flags.defaultOn(feature.id) })"
              >
                <span class="mcrs-features-title">{{
                  (flags.defaultOn(feature.id)
                    ? 'settings.features.defaultOn'
                    : 'settings.features.defaultOff'
                  ) | t
                }}</span>
                <span class="mcrs-features-track" aria-hidden="true"></span>
              </button>
            </span>
            @if (feature.descriptionKey) {
              <p class="mcrs-features-what">{{ feature.descriptionKey | t }}</p>
            }
          </li>
        }
      </ul>
    }
    @if (failed()) {
      <p class="mcrs-features-error" role="alert">{{ 'settings.features.saveFailed' | t }}</p>
    }
  `,
})
export class FeaturesAdminSection implements OnInit {
  protected readonly flags = inject(FeatureFlags);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);

  ngOnInit(): void {
    void this.flags.load();
  }

  protected groups() {
    return grouped(this.flags.list());
  }

  protected async change(id: string, change: Partial<FeatureSetting>): Promise<void> {
    // All decisions go at once: what is known, every registered feature as it is now, then the change.
    const decisions: Record<string, FeatureSetting> = { ...this.flags.decisions() };
    for (const feature of this.flags.list())
      decisions[feature.id] = {
        allowed: this.flags.allowed(feature.id),
        defaultOn: this.flags.defaultOn(feature.id),
      };
    decisions[id] = { ...decisions[id]!, ...change };
    this.busy.set(true);
    this.failed.set(false);
    try {
      await this.flags.saveDecisions(decisions);
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
