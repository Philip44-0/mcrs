import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  InjectionToken,
  computed,
  inject,
  input,
  Injector,
  type Type,
} from '@angular/core';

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
  imports: [NgComponentOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.name]': 'name()' },
  styles: `
    .mcrs-slot-entry {
      display: contents;
    }
  `,
  template: `
    @for (entry of entries(); track $index) {
      <span class="mcrs-slot-entry" [attr.data-mcrs-module]="entry.module">
        <ng-container *ngComponentOutlet="entry.component; injector: injector() ?? own" />
      </span>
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
  protected readonly own = inject(Injector);

  protected readonly entries = computed(() =>
    [...(this.own.get(slotToken(this.name()), [], { optional: true }) ?? [])]
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => (a.entry.order ?? 100) - (b.entry.order ?? 100) || a.index - b.index)
      .map(({ entry }) => entry),
  );
}
