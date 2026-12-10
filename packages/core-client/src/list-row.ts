import { InjectionToken, Injector } from '@angular/core';

/**
 * A row of an admin list, as the components in its slot `list.row.controls` see it (spec 11.2). The
 * list provides one per row; a module such as `reorder` uses it for up/down buttons or drag and drop.
 * Without such a module the slot stays empty and the list keeps its stored order.
 */
export interface ListRow {
  /** The id of the entry in this row. */
  readonly id: string;
  /** Its position in the list, from 0. */
  readonly index: number;
  /** How many entries the list has. */
  readonly count: number;
  /**
   * True when the entries are stacked in one column (so up and down are the directions), false or
   * missing when they are tiles in a grid read left to right.
   */
  readonly vertical?: boolean;
  /** Moves the entry to another position (0 … count-1) and saves the new order. */
  move(toIndex: number): Promise<void>;
}

export const LIST_ROW = new InjectionToken<ListRow>('mcrs list row');

/** An injector for one row's `list.row.controls` slot: `<mcrs-slot [injector]="rowInjector(...)">`. */
export function listRowInjector(row: ListRow, parent: Injector): Injector {
  return Injector.create({ providers: [{ provide: LIST_ROW, useValue: row }], parent });
}

/** The ids in their new order after moving one entry from `from` to `to` (both clamped). */
export function moved(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  const target = Math.max(0, Math.min(next.length - 1, to));
  const [id] = next.splice(from, 1);
  if (id !== undefined) next.splice(target, 0, id);
  return next;
}
