import {
  ChangeDetectionStrategy,
  Component,
  EnvironmentInjector,
  InjectionToken,
  Injector,
  computed,
  inject,
  runInInjectionContext,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  type ActivatedRouteSnapshot,
  type CanActivateFn,
  type GuardResult,
  type RouterStateSnapshot,
} from '@angular/router';
import { firstValueFrom, isObservable } from 'rxjs';
import { SlotOutlet, slotToken } from './slots';
import { TranslatePipe } from './translate';

/** The areas that can be guarded: everything under /admin, /waiter or /display (wall screens). */
export type GuardedArea = 'admin' | 'waiter' | 'display';

/**
 * Who may enter an area, contributed by a module (the auth module) with
 * `{ provide: AREA_ACCESS, useValue: { area, canActivate }, multi: true }`. The guard runs for the area
 * and every page in it. Without contributions an area is open in the client; the server checks every
 * request anyway.
 */
export interface AreaAccess {
  area: GuardedArea;
  canActivate: CanActivateFn;
}

export const AREA_ACCESS = new InjectionToken<AreaAccess[]>('mcrs area access');

/**
 * The start page of each area, where the "MCRS" title in the top bar leads (for example the waiter's
 * table list). Contributed by a module (auth) with `{ provide: AREA_START, useValue: { … } }`;
 * without it, an area starts at `/<area>`.
 */
export const AREA_START = new InjectionToken<Partial<Record<GuardedArea, string>>>(
  'mcrs area start',
);

/** The area of an address: `/admin/catalog` → `admin`; null outside the areas. */
export function areaOfUrl(url: string): GuardedArea | null {
  const match = /^\/(admin|waiter|display)(?:[/?#]|$)/.exec(url);
  return match ? (match[1] as GuardedArea) : null;
}

/** Runs the contributed guards of an area, one after another; the first one that says no wins. */
export function areaGuard(area: GuardedArea): CanActivateFn {
  return async (route: ActivatedRouteSnapshot, state: RouterStateSnapshot) => {
    const injector = inject(EnvironmentInjector);
    const entries = (inject(AREA_ACCESS, { optional: true }) ?? []).filter(
      (entry) => entry.area === area,
    );
    for (const entry of entries) {
      // After an await the injection context is gone, so every guard gets its own.
      const result = runInInjectionContext(injector, () => entry.canActivate(route, state));
      const answer: GuardResult = isObservable(result)
        ? await firstValueFrom(result)
        : await result;
      if (answer !== true) return answer;
    }
    return true;
  };
}

/**
 * The page at /admin and at /waiter: the entries that modules put into `area.menu.admin` or
 * `area.menu.waiter`, or a note while no installed module has a page there. An admin can move the
 * entries of the admin page (one column) when a module such as `reorder` offers the controls; the
 * order is kept in this browser.
 */
@Component({
  selector: 'mcrs-area-home',
  imports: [SlotOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>{{ title() | t }}</h1>
    <nav class="mcrs-area-menu">
      <mcrs-slot
        [name]="'area.menu.' + area()"
        [sortable]="area() === 'admin' ? 'admin' : undefined"
      />
    </nav>
    @if (empty()) {
      <p class="mcrs-area-empty">{{ 'core.area.empty' | t }}</p>
    }
  `,
  styles: `
    h1 {
      font-size: 1.25rem;
    }
    .mcrs-area-menu,
    .mcrs-area-menu > mcrs-slot {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-area-empty {
      color: var(--mcrs-color-muted);
    }
  `,
})
export class AreaHome {
  private readonly data = toSignal(inject(ActivatedRoute).data);
  protected readonly area = computed(() => (this.data()?.['area'] as GuardedArea) ?? 'admin');
  protected readonly title = computed(() => `core.area.${this.area()}`);
  private readonly injector = inject(Injector);
  protected readonly empty = computed(
    () =>
      this.injector.get(slotToken(`area.menu.${this.area()}`), [], { optional: true })?.length ===
      0,
  );
}
