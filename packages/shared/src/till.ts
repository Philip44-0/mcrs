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
}

/** Payload of the guard `till.closing`. A guard throws a `Reject` to refuse (see `force`). */
export interface TillClosingCheck {
  /** The admin chose to close anyway: guards that only warn (open bills) let it pass. */
  force: boolean;
  /** Counted by guards, for the record: open bills that stay open. */
  openBills: { count: number };
}

/**
 * `backup@1`: a consistent copy of the whole database, also while MCRS runs (provided by
 * `storage-sqlite`). Optional: without it, actions that back up first say that they could not.
 */
export interface BackupProvider {
  /** Makes a copy now; resolves with the file name of the copy. */
  backUp(): Promise<{ file: string }>;
}
