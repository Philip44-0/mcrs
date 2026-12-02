import { InjectionToken, Injector } from '@angular/core';
import type { TillClosing } from '@mcrs/shared';

/**
 * One closing of the till on the page `/admin/till`, as the components in its slots see it (spec
 * 11.2, 13.10): `till.closing.figures` shows what a module added under its own id in `figures`,
 * `till.closing.links` links to what a module has of the period (`from`, `to`; the first closing
 * has no `from`).
 */
export const TILL_CLOSING = new InjectionToken<TillClosing>('mcrs till closing');

/** An injector for the slots of one closing: `<mcrs-slot [injector]="...">`. */
export function tillClosingInjector(closing: TillClosing, parent: Injector): Injector {
  return Injector.create({ providers: [{ provide: TILL_CLOSING, useValue: closing }], parent });
}
