import { InjectionToken } from '@angular/core';
import type { DialogRef, DialogService } from '@mcrs/shared';

/**
 * The Angular side of the `dialog@1` contract (spec 11.6; the types are in @mcrs/shared). The core has
 * no implementation: the `dialogs` module provides `DIALOG_SERVICE` (anybody may ship their own).
 *
 * - Modules that show dialogs inject `DIALOG_SERVICE` and declare `requires: ["dialog@1"]`.
 * - A component shown in a dialog injects `DIALOG_DATA` (the `data` of the options) and `DIALOG_REF`
 *   (to close itself with a result).
 */
export const DIALOG_SERVICE = new InjectionToken<DialogService>('mcrs dialog@1');
export const DIALOG_DATA = new InjectionToken<unknown>('mcrs dialog data');
export const DIALOG_REF = new InjectionToken<DialogRef>('mcrs dialog ref');
