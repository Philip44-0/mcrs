import { InjectionToken, Injector } from '@angular/core';
import type { TillClosing } from '@mcrs/shared';

/**
 * One closing of the till on the page `/admin/till`, as the components in the slot
 * `till.closing.figures` see it (spec 11.2, 13.10): they show what their module added under
 * its own id in `figures`.
 */
export const TILL_CLOSING = new InjectionToken<TillClosing>('mcrs till closing');

/** An injector for one closing's `till.closing.figures` slot: `<mcrs-slot [injector]="...">`. */
export function tillClosingInjector(closing: TillClosing, parent: Injector): Injector {
  return Injector.create({ providers: [{ provide: TILL_CLOSING, useValue: closing }], parent });
}
