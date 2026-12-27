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
import {
  CLIENT_MODULES,
  CURRENT_USER,
  DIALOG_SERVICE,
  DeviceSettings,
  SETTINGS_SECTIONS,
  SlotOutlet,
  TranslatePipe,
  TranslateService,
  canSeeSection,
  listRowInjector,
  moved,
  type SettingsSection,
} from '@mcrs/core-client';
import { confirmReset } from './confirm-reset';

/** The device settings id of the order of the sections: this phone only. */
const ORDER_ID = 'core-settings-order';

/**
 * `/settings`: the sections that modules contribute (spec 12.2), as accordions. A section is only
 * shown to users it is meant for (`global` for admins, `roles`), and its component is only created
 * when it is opened. Several sections can be open at once.
 */
@Component({
  selector: 'mcrs-settings-page',
  imports: [NgComponentOutlet, SlotOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-settings" data-mcrs-module="settings">
      <h1>{{ 'settings.title' | t }}</h1>
      <div class="mcrs-settings-list">
        @for (section of sections(); track section.id) {
          <div class="mcrs-settings-row" [class.mcrs-settings-movable]="movable">
            <details
              class="mcrs-settings-section"
              [attr.data-section]="section.id"
              [open]="opened().has(section.id)"
              (toggle)="toggled(section.id, $event)"
            >
              <summary>
                <span class="mcrs-settings-title">{{ section.titleKey | t }}</span>
                <span class="mcrs-settings-chevron" aria-hidden="true"><span></span></span>
              </summary>
              @if (opened().has(section.id)) {
                <div class="mcrs-settings-body">
                  @if (section.reset) {
                    <button type="button" class="mcrs-settings-reset" (click)="reset(section)">
                      {{ 'settings.reset.all' | t }}
                    </button>
                  }
                  @if (failed() === section.id) {
                    <p class="mcrs-settings-error" role="alert">
                      {{ 'settings.reset.failed' | t }}
                    </p>
                  }
                  @for (version of [versions()[section.id] ?? 0]; track version) {
                    <ng-container *ngComponentOutlet="section.component" />
                  }
                </div>
              }
            </details>
            <!-- Beside the header, left of its arrow (spec 11.2): empty without such a module. -->
            <mcrs-slot
              class="mcrs-settings-controls"
              name="list.row.controls"
              [injector]="rowInjector(section.id, $index, sections().length)"
            />
          </div>
        } @empty {
          <p class="mcrs-settings-empty">{{ 'settings.empty' | t }}</p>
        }
      </div>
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
    .mcrs-settings-list {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-settings-row {
      position: relative;
      min-width: 0;
    }
    details {
      background: var(--mcrs-color-surface);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
    }
    summary {
      display: flex;
      align-items: stretch;
      min-height: var(--mcrs-tap-target);
      padding-left: var(--mcrs-space-3);
      font-weight: 600;
      cursor: pointer;
      list-style: none;
    }
    summary::-webkit-details-marker {
      display: none;
    }
    .mcrs-settings-title {
      flex: 1;
      min-width: 0;
      align-self: center;
      overflow-wrap: anywhere;
    }
    /* Room for the move buttons, which lie over the header. */
    .mcrs-settings-movable .mcrs-settings-title {
      padding-right: calc(var(--mcrs-tap-target) * 3 + var(--mcrs-space-1));
    }
    /* The arrow that opens: at the far right, wider than the buttons beside it. */
    .mcrs-settings-chevron {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 3.5rem;
      border-left: 1px solid var(--mcrs-color-border);
    }
    .mcrs-settings-chevron span {
      width: 0.5rem;
      height: 0.5rem;
      border-right: 2px solid currentColor;
      border-bottom: 2px solid currentColor;
      transform: rotate(45deg);
      transition: transform 0.15s;
    }
    details[open] .mcrs-settings-chevron span {
      transform: rotate(-135deg);
    }
    summary:focus-visible {
      outline: 2px solid var(--mcrs-color-accent);
      outline-offset: -2px;
      border-radius: var(--mcrs-radius);
    }
    .mcrs-settings-controls {
      position: absolute;
      top: 1px;
      right: calc(3.5rem + 1px);
      display: flex;
      height: var(--mcrs-tap-target);
    }
    .mcrs-settings-body {
      display: grid;
      gap: var(--mcrs-space-3);
      padding: var(--mcrs-space-2) var(--mcrs-space-3) var(--mcrs-space-3);
    }
    .mcrs-settings-reset {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-settings-error {
      margin: 0;
      color: var(--mcrs-color-danger);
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

  private readonly device = inject(DeviceSettings);
  private readonly dialogs = inject(DIALOG_SERVICE, { optional: true });
  private readonly translate = inject(TranslateService);
  /** The order chosen on this phone: section ids. */
  private readonly order = signal(this.savedOrder());
  private readonly rowInjectors = new Map<string, Injector>();
  /** Goes up when a section was reset, so it is built anew. */
  protected readonly versions = signal<Record<string, number>>({});
  protected readonly failed = signal<string | null>(null);
  /** Whether a module puts move buttons into the rows. */
  protected readonly movable = (inject(CLIENT_MODULES, { optional: true }) ?? []).some((module) =>
    module.slots?.some((slot) => slot.slot === 'list.row.controls'),
  );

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
      .map(({ section }) => section)
      .sort((a, b) => this.rank(a.id) - this.rank(b.id));
  });

  /** Where the person put it; sections that were never moved come after, in their own order. */
  private rank(id: string): number {
    const at = this.order().indexOf(id);
    return at < 0 ? this.order().length : at;
  }

  private savedOrder(): string[] {
    const ids = this.device.get<{ ids?: unknown }>(ORDER_ID)?.ids;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  }

  protected rowInjector(id: string, index: number, count: number): Injector {
    const key = `${id}:${index}:${count}`;
    let injector = this.rowInjectors.get(key);
    if (injector === undefined) {
      const move = (to: number): Promise<void> => {
        const ids = moved(
          this.sections().map((section) => section.id),
          index,
          to,
        );
        this.order.set(ids);
        this.device.set(ORDER_ID, { ids });
        return Promise.resolve();
      };
      injector = listRowInjector({ id, index, count, vertical: true, move }, this.injector);
      this.rowInjectors.set(key, injector);
    }
    return injector;
  }

  protected async reset(section: SettingsSection): Promise<void> {
    this.failed.set(null);
    const confirmed = await confirmReset(
      this.dialogs,
      this.translate,
      this.translate.t(section.titleKey),
      section.resetMessageKey ?? 'settings.reset.message',
    );
    if (!confirmed) return;
    try {
      await runInInjectionContext(this.injector, section.reset!);
    } catch {
      this.failed.set(section.id);
      return;
    }
    this.versions.update((all) => ({ ...all, [section.id]: (all[section.id] ?? 0) + 1 }));
  }

  protected toggled(id: string, event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    const next = new Set(this.opened());
    if (open) next.add(id);
    else next.delete(id);
    this.opened.set(next);
  }
}
