/**
 * Closing the till (Kassenabschluss, spec 13.10) and the backups it starts. Owned by the module
 * `till`; other modules take part through the guard `till.closing` and the event `till.closed`.
 */

/** One closing of the till: the period from the closing before (or `null`: the start) to `to`. */
export interface TillClosing {
  id: string;
  /** When the period started: the closing before (ISO 8601), or `null` for the first closing. */
  from: string | null;
  /** When the till was closed (ISO 8601). */
  to: string;
  closedBy: { id: string; name: string };
  /** How many bills were still open (they stay open and count in the next period once paid). */
  openBills: number;
  /** The backup made first (its file name), or `null` when the storage cannot make one. */
  backup: string | null;
  /**
   * What modules add for this period (guards on `till.closing` fill `TillClosingCheck.figures`),
   * by module id, for example `{ cancellations: { count: 3, cents: 1250 } }`. Shown through the
   * slot `till.closing.figures`.
   */
  figures: Record<string, unknown>;
}

/** Payload of the guard `till.closing`. A guard throws a `Reject` to refuse (see `force`). */
export interface TillClosingCheck {
  /** The admin chose to close anyway: guards that only warn (open bills) let it pass. */
  force: boolean;
  /** The period that ends now: from the closing before (`null`: the start) to the time of closing. */
  period: { from: string | null; to: string };
  /** Counted by guards, for the record: open bills that stay open. */
  openBills: { count: number };
  /** Guards add what they know about the period, under their module id (kept with the closing). */
  figures: Record<string, unknown>;
}

/**
 * `backup@1`: a consistent copy of the whole database, also while MCRS runs (provided by
 * `storage-sqlite`). Optional: without it, actions that back up first say that they could not.
 */
export interface BackupProvider {
  /** Makes a copy now; resolves with the file name of the copy. */
  backUp(): Promise<{ file: string }>;
}
