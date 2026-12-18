import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  inject,
  runInInjectionContext,
  signal,
} from '@angular/core';
import { CURRENT_USER, SETTINGS_SECTIONS, TranslatePipe, canSeeSection } from '@mcrs/core-client';

/**
 * `/settings`: the sections that modules contribute (spec 12.2), as accordions. A section is only
 * shown to users it is meant for (`global` for admins, `roles`), and its component is only created
 * when it is opened. Several sections can be open at once.
 */
@Component({
  selector: 'mcrs-settings-page',
  imports: [NgComponentOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-settings" data-mcrs-module="settings">
      <h1>{{ 'settings.title' | t }}</h1>
      @for (section of sections(); track section.id) {
        <details
          class="mcrs-settings-section"
          [attr.data-section]="section.id"
          [open]="opened().has(section.id)"
          (toggle)="toggled(section.id, $event)"
        >
          <summary>{{ section.titleKey | t }}</summary>
          @if (opened().has(section.id)) {
            <div class="mcrs-settings-body">
              <ng-container *ngComponentOutlet="section.component" />
            </div>
          }
        </details>
      } @empty {
        <p class="mcrs-settings-empty">{{ 'settings.empty' | t }}</p>
      }
    </div>
  `,
  styles: `
    .mcrs-settings {
      display: grid;
      gap: var(--mcrs-space-2);
      max-width: 40rem;
      margin: 0 auto;
    }
    h1 {
      margin: 0 0 var(--mcrs-space-2);
      font-size: 1.5rem;
    }
    details {
      background: var(--mcrs-color-surface);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
    }
    summary {
      display: flex;
      align-items: center;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      font-weight: 600;
      cursor: pointer;
      list-style: none;
    }
    summary::-webkit-details-marker {
      display: none;
    }
    summary::after {
      content: '';
      margin-left: auto;
      width: 0.5rem;
      height: 0.5rem;
      border-right: 2px solid currentColor;
      border-bottom: 2px solid currentColor;
      transform: rotate(45deg);
      transition: transform 0.15s;
    }
    details[open] > summary::after {
      transform: rotate(-135deg);
    }
    summary:focus-visible {
      outline: 2px solid var(--mcrs-color-accent);
      outline-offset: -2px;
      border-radius: var(--mcrs-radius);
    }
    .mcrs-settings-body {
      padding: 0 var(--mcrs-space-3) var(--mcrs-space-3);
    }
    .mcrs-settings-empty {
      color: var(--mcrs-color-muted);
    }
  `,
})
export class SettingsPage {
  private readonly all = inject(SETTINGS_SECTIONS, { optional: true }) ?? [];
  private readonly user = inject(CURRENT_USER);
  private readonly injector = inject(Injector);

  /** The ids of the open sections. */
  protected readonly opened = signal<ReadonlySet<string>>(new Set());

  protected readonly sections = computed(() => {
    const user = this.user();
    return this.all
      .map((section, index) => ({ section, index }))
      .filter(({ section }) => canSeeSection(section, user))
      .filter(
        ({ section }) =>
          section.available === undefined ||
          runInInjectionContext(this.injector, section.available),
      )
      .sort((a, b) => (a.section.order ?? 100) - (b.section.order ?? 100) || a.index - b.index)
      .map(({ section }) => section);
  });

  protected toggled(id: string, event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    const next = new Set(this.opened());
    if (open) next.add(id);
    else next.delete(id);
    this.opened.set(next);
  }
}
