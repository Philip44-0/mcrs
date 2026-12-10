import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  InjectionToken,
  computed,
  forwardRef,
  inject,
  input,
  Injector,
  signal,
  type Type,
} from '@angular/core';
import { listRowInjector, moved, type ListRow } from './list-row';
import { DeviceSettings } from './settings-store';

/**
 * Slots: places in the frame or in a page where modules put their components without knowing each
 * other (spec 11.2). Every slot is an injection token with multi providers; the slot outlet
 * `<mcrs-slot name="...">` shows what the installed modules contributed, sorted by `order`.
 */

/** A component a module puts into a slot. */
export interface SlotContribution {
  /** The slot, for example `shell.topbar.right`. */
  slot: string;
  component: Type<unknown>;
  /** Lower numbers come first. Default 100; equal numbers keep the order of the modules. */
  order?: number;
}

/** What a slot token holds: the contribution and the module it came from. */
export interface SlotEntry extends SlotContribution {
  module: string;
}

const tokens = new Map<string, InjectionToken<SlotEntry[]>>();

/** The injection token of a slot. The same name always gives the same token. */
export function slotToken(name: string): InjectionToken<SlotEntry[]> {
  let token = tokens.get(name);
  if (token === undefined) {
    token = new InjectionToken<SlotEntry[]>(`mcrs slot ${name}`);
    tokens.set(name, token);
  }
  return token;
}

/** Left side of the top bar, for example the back button. */
export const SHELL_TOPBAR_LEFT = slotToken('shell.topbar.left');
/** Right side of the top bar, for example the settings cog. */
export const SHELL_TOPBAR_RIGHT = slotToken('shell.topbar.right');
/** Below the page, kept at the bottom of the screen, for example the bill bar of the orders module. */
export const SHELL_BOTTOM = slotToken('shell.bottom');

/**
 * Shows the components of a slot, in their order. Shows nothing when no module contributes. Each
 * contribution sits in an element `data-mcrs-module="<id>"` of its module (`display: contents`, so the
 * layout does not change): a module's CSS reaches its own components with `[data-mcrs-module="<id>"]`.
 */
@Component({
  selector: 'mcrs-slot',
  imports: [NgComponentOutlet, forwardRef(() => SlotOutlet)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.name]': 'name()' },
  styles: `
    .mcrs-slot-entry {
      display: contents;
    }
    /* One box around the entry and its controls: the entry's own border goes on the controls' side. */
    .mcrs-slot-row {
      display: flex;
      align-items: stretch;
    }
    .mcrs-slot-row > .mcrs-slot-entry {
      display: block;
      flex: 1;
      min-width: 0;
    }
    :host ::ng-deep .mcrs-slot-row > .mcrs-slot-entry a {
      border-right-width: 0;
      border-top-right-radius: 0;
      border-bottom-right-radius: 0;
    }
    .mcrs-slot-row > mcrs-slot {
      display: flex;
      border: 1px solid var(--mcrs-color-border);
      border-radius: 0 var(--mcrs-radius) var(--mcrs-radius) 0;
      background: var(--mcrs-color-surface);
      overflow: hidden;
    }
  `,
  template: `
    @if (sortable() === undefined || !hasControls) {
      @for (entry of entries(); track $index) {
        <span class="mcrs-slot-entry" [attr.data-mcrs-module]="entry.module">
          <ng-container *ngComponentOutlet="entry.component; injector: injector() ?? own" />
        </span>
      }
    } @else {
      @for (entry of rows(); track entry.id) {
        <div class="mcrs-slot-row">
          <span class="mcrs-slot-entry" [attr.data-mcrs-module]="entry.module">
            <ng-container *ngComponentOutlet="entry.component; injector: injector() ?? own" />
          </span>
          <mcrs-slot name="list.row.controls" [injector]="rowInjector(entry.id, $index)" />
        </div>
      }
    }
  `,
})
export class SlotOutlet {
  readonly name = input.required<string>();
  /**
   * The injector the contributed components get, for context such as one row of a list
   * (`listRowInjector`). Default: the outlet's own.
   */
  readonly injector = input<Injector | undefined>(undefined);
  /**
   * Makes the entries movable by the user: the key of the saved order (for example `admin`). Every
   * entry then sits in a row with the slot `list.row.controls` (a module such as `reorder` puts its
   * buttons there), and the order is kept in this browser (device setting `core-slot-order`). Without
   * a module in `list.row.controls` the order of the modules applies.
   */
  readonly sortable = input<string | undefined>(undefined);
  protected readonly own = inject(Injector);
  private readonly device = inject(DeviceSettings);
  private readonly savedOrder = signal<string[] | null>(null);
  private readonly rowInjectors = new Map<string, Injector>();

  protected readonly hasControls =
    (this.own.get(slotToken('list.row.controls'), [], { optional: true }) ?? []).length > 0;

  protected readonly entries = computed(() =>
    [...(this.own.get(slotToken(this.name()), [], { optional: true }) ?? [])]
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => (a.entry.order ?? 100) - (b.entry.order ?? 100) || a.index - b.index)
      .map(({ entry }) => entry),
  );

  /**
   * The entries in the user's order, each with an id (`<module>:<n>`, n counts that module's entries
   * in this slot). Entries that the saved order does not know come last, in the modules' order.
   */
  protected readonly rows = computed(() => {
    const counts = new Map<string, number>();
    const all = this.entries().map((entry) => {
      const n = counts.get(entry.module) ?? 0;
      counts.set(entry.module, n + 1);
      return { ...entry, id: `${entry.module}:${n}` };
    });
    const saved = this.savedOrder() ?? this.read();
    const rank = (id: string): number => {
      const at = saved.indexOf(id);
      return at < 0 ? saved.length : at;
    };
    return all
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => rank(a.entry.id) - rank(b.entry.id) || a.index - b.index)
      .map(({ entry }) => entry);
  });

  /** One injector per row and place, so the contributed components are made once. */
  protected rowInjector(id: string, index: number): Injector {
    const count = this.rows().length;
    const key = `${id}:${index}:${count}`;
    let injector = this.rowInjectors.get(key);
    if (injector === undefined) {
      const row: ListRow = {
        id,
        index,
        count,
        vertical: true,
        move: (toIndex) => {
          this.save(
            moved(
              this.rows().map((entry) => entry.id),
              index,
              toIndex,
            ),
          );
          return Promise.resolve();
        },
      };
      injector = listRowInjector(row, this.own);
      this.rowInjectors.set(key, injector);
    }
    return injector;
  }

  private read(): string[] {
    const key = this.sortable();
    const all = this.device.get<Record<string, unknown>>(ORDER_KEY);
    const ids = key === undefined ? undefined : all?.[key];
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  }

  private save(ids: string[]): void {
    const key = this.sortable();
    this.savedOrder.set(ids);
    if (key === undefined) return;
    this.device.set(ORDER_KEY, {
      ...(this.device.get<Record<string, unknown>>(ORDER_KEY) ?? {}),
      [key]: ids,
    });
  }
}

/** The module id under which the saved orders of sortable slots live (device settings). */
const ORDER_KEY = 'core-slot-order';
