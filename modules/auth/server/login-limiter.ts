import { normalizeUsername } from './users';

export interface LoginLimits {
  /** Failed logins for one username before it is locked (config `loginAttemptsPerUser`, default 5). */
  perUser: number;
  /** Failed logins from one address before it is locked (config `loginAttemptsPerIp`, default 20). */
  perIp: number;
  /** Failures older than this do not count (config `loginWindowMinutes`, default 15). */
  windowMinutes: number;
  /** How long a lock lasts (config `loginLockoutMinutes`, default 15). */
  lockoutMinutes: number;
}

export const DEFAULT_LOGIN_LIMITS: LoginLimits = {
  perUser: 5,
  perIp: 20,
  windowMinutes: 15,
  lockoutMinutes: 15,
};

interface Entry {
  /** Times of the failures inside the window, oldest first. */
  failures: number[];
  /** Logins that were let through and are still being checked. They count as failures until they end. */
  pending: number;
  /** Locked until this time (0: not locked). */
  lockedUntil: number;
}

/**
 * Counts failed logins per username and per address, in memory. When one of them reaches its limit
 * inside the window, it is locked for the lockout time: every login for that username, or from that
 * address, is then refused without checking the password. Unknown usernames are counted like known
 * ones, so a lock does not reveal whether a user exists. A successful login forgets the failures of its
 * username (not of its address). Without an address (`ip` undefined: a password that a logged-in user
 * enters again) only the username counts. The counts are lost on a restart.
 */
export class LoginLimiter {
  private readonly limits: LoginLimits;
  private readonly now: () => number;
  private readonly entries = new Map<string, Entry>();

  constructor(limits: LoginLimits, now: () => number = () => Date.now()) {
    this.limits = limits;
    this.now = now;
  }

  /** How many usernames and addresses are remembered. */
  get size(): number {
    return this.entries.size;
  }

  /**
   * Null when a login may be tried, and then the attempt counts until `finish()`; otherwise how long to
   * wait. Attempts that are still running count as failures, so many guesses sent at the same moment
   * cannot all get through before the first one failed.
   */
  start(ip: string | undefined, username: string): { retryAfterSeconds: number } | null {
    const locked = this.locked(ip, username);
    if (locked !== null) return locked;
    const now = this.now();
    const user = this.entry(userKey(username), now);
    const address = ip === undefined ? undefined : this.entry(ipKey(ip), now);
    if (
      user.failures.length + user.pending >= this.limits.perUser ||
      (address !== undefined && address.failures.length + address.pending >= this.limits.perIp)
    )
      return { retryAfterSeconds: 1 }; // the attempts that are running decide
    user.pending++;
    if (address !== undefined) address.pending++;
    return null;
  }

  /** Whether the username or the address is locked, and for how long; changes nothing. */
  locked(ip: string | undefined, username: string): { retryAfterSeconds: number } | null {
    const now = this.now();
    const until = Math.max(
      this.entries.get(userKey(username))?.lockedUntil ?? 0,
      ip === undefined ? 0 : (this.entries.get(ipKey(ip))?.lockedUntil ?? 0),
    );
    return until > now ? { retryAfterSeconds: Math.ceil((until - now) / 1000) } : null;
  }

  /** Ends an attempt that `start()` let through. A failure counts; a success forgets the username's. */
  finish(ip: string | undefined, username: string, success: boolean): void {
    const now = this.now();
    const user = this.entry(userKey(username), now);
    const address = ip === undefined ? undefined : this.entry(ipKey(ip), now);
    user.pending = Math.max(0, user.pending - 1);
    if (address !== undefined) address.pending = Math.max(0, address.pending - 1);
    if (success) {
      user.failures = [];
      return;
    }
    this.forgetOld(now);
    this.count(userKey(username), user, this.limits.perUser, now);
    if (ip !== undefined && address !== undefined)
      this.count(ipKey(ip), address, this.limits.perIp, now);
  }

  /** The entry of a key with only the failures inside the window (made when missing). */
  private entry(key: string, now: number): Entry {
    let entry = this.entries.get(key);
    if (entry === undefined) {
      entry = { failures: [], pending: 0, lockedUntil: 0 };
      this.entries.set(key, entry);
    }
    entry.failures = entry.failures.filter((time) => time > now - this.window);
    return entry;
  }

  private count(key: string, entry: Entry, limit: number, now: number): void {
    entry.failures.push(now);
    if (entry.failures.length >= limit) {
      entry.lockedUntil = now + this.limits.lockoutMinutes * 60_000;
      entry.failures = [];
    }
    this.entries.set(key, entry);
  }

  /** Drops entries whose failures are all outside the window and whose lock has expired. */
  private forgetOld(now: number): void {
    for (const [key, entry] of this.entries) {
      const last = entry.failures[entry.failures.length - 1] ?? 0;
      if (entry.pending === 0 && entry.lockedUntil <= now && last <= now - this.window)
        this.entries.delete(key);
    }
  }

  private get window(): number {
    return this.limits.windowMinutes * 60_000;
  }
}

const userKey = (username: string): string => `user:${normalizeUsername(username)}`;
const ipKey = (ip: string): string => `ip:${ip}`;
