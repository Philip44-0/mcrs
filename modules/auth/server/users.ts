import {
  ApiError,
  StorageError,
  type AuthUser,
  type BaseRecord,
  type CollectionDef,
  type Options,
  type StorageProvider,
  type UserSummary,
} from '@mcrs/shared';
import { hashPassword, verifyPassword } from './password';

/**
 * The users (collection `auth_users`). Usernames are stored in lowercase, so that they are unique
 * without minding upper and lower case: "Anna" and "anna" are the same user.
 */
export const USERS: CollectionDef = {
  name: 'auth_users',
  schemaVersion: 1,
  fields: {
    username: 'string',
    displayName: 'string',
    passwordHash: 'string',
    roles: 'json',
    active: 'boolean',
    tokenVersion: 'number',
    mustChangePassword: 'boolean',
  },
  unique: [['username']],
};

export interface UserRecord extends BaseRecord {
  username: string;
  displayName: string;
  passwordHash: string;
  roles: string[];
  active: boolean;
  /** Raising it logs the user out everywhere (it is part of every session token). */
  tokenVersion: number;
  mustChangePassword: boolean;
}

export interface NewUser {
  username: string;
  displayName: string;
  password: string;
  roles: string[];
  mustChangePassword?: boolean;
}

/** A new user, checked and with the password hashed, ready to be stored (see `Users.prepare`). */
export interface PreparedUser {
  username: string;
  displayName: string;
  passwordHash: string;
  roles: string[];
  mustChangePassword: boolean;
}

export interface UserRules {
  /** Passwords need at least this many characters (config `minPasswordLength`, default 8). */
  minPasswordLength: number;
}

/** 3 to 32 letters, digits, ".", "_" and "-"; starting with a letter or digit. */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
/** Roles are an open set: lowercase letters, digits and "-", starting with a letter. */
const ROLE = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_PASSWORD_LENGTH = 1024;
const MAX_DISPLAY_NAME_LENGTH = 100;

/** The same spelling for storing and for looking up: trimmed and in lowercase. */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

/** Characters as people count them (code points), not UTF-16 units. */
const lengthOf = (text: string): number => [...text].length;

export class Users {
  private readonly storage: StorageProvider;
  private readonly rules: UserRules;

  constructor(storage: StorageProvider, rules: UserRules) {
    this.storage = storage;
    this.rules = rules;
  }

  private get collection() {
    return this.storage.collection<UserRecord>(USERS.name);
  }

  /** How many users exist (also inactive ones). */
  async count(options?: Options): Promise<number> {
    return (await this.collection.list({}, options)).length;
  }

  /** Whether any user exists (also an inactive one). Reads one record at most. */
  async exists(options?: Options): Promise<boolean> {
    return (await this.collection.list({ limit: 1 }, options)).length > 0;
  }

  async get(
    id: string,
    options?: Options & { includeDeleted?: boolean },
  ): Promise<UserRecord | null> {
    return this.collection.get(id, options);
  }

  /** The user with this username, in any case; null when there is none. */
  async findByUsername(username: string, options?: Options): Promise<UserRecord | null> {
    const [user] = await this.collection.list(
      { where: { username: normalizeUsername(username) }, limit: 1 },
      options,
    );
    return user ?? null;
  }

  /**
   * Checks the input and stores the user (`prepare`, then `insert`). Hashes the password, so it
   * does not belong inside a transaction.
   */
  async create(input: NewUser): Promise<UserRecord> {
    return this.insert(await this.prepare(input));
  }

  /**
   * Checks the input and hashes the password. Throws `ApiError` 400 for input that breaks the rules
   * and 409 `auth.usernameTaken` when the username exists (in any case), before hashing. Call it
   * outside of transactions: a hash takes a while (argon2id), and transactions run one after
   * another, so every other change, an order for example, would wait for it.
   */
  async prepare(input: NewUser): Promise<PreparedUser> {
    const username = this.checkUsername(input.username);
    const displayName = this.checkDisplayName(input.displayName);
    const roles = this.checkRoles(input.roles);
    this.checkNewPassword(input.password);
    if ((await this.findByUsername(username)) !== null) throw taken(username);
    return {
      username,
      displayName,
      passwordHash: await hashPassword(input.password),
      roles,
      mustChangePassword: input.mustChangePassword ?? false,
    };
  }

  /** Stores a prepared user. Throws 409 `auth.usernameTaken` when the username exists by now. */
  async insert(user: PreparedUser, options?: Options): Promise<UserRecord> {
    if ((await this.findByUsername(user.username, options)) !== null) throw taken(user.username);
    try {
      return await this.collection.insert({ ...user, active: true, tokenVersion: 0 }, options);
    } catch (error) {
      // Somebody else took it at the same moment.
      if (error instanceof StorageError && error.code === 'unique-violation')
        throw taken(user.username);
      throw error;
    }
  }

  /** Whether the password is the user's. */
  checkPassword(user: UserRecord, password: string): Promise<boolean> {
    return verifyPassword(user.passwordHash, password);
  }

  /** The rules for a new password: at least `minPasswordLength`, at most 1024 characters. */
  checkNewPassword(password: unknown): void {
    const length = typeof password === 'string' ? lengthOf(password) : 0;
    if (length < this.rules.minPasswordLength)
      throw new ApiError(
        400,
        'auth.passwordTooShort',
        `The password needs at least ${this.rules.minPasswordLength} characters.`,
        { minLength: this.rules.minPasswordLength },
      );
    if (length > MAX_PASSWORD_LENGTH)
      throw new ApiError(
        400,
        'auth.passwordTooLong',
        `The password can have at most ${MAX_PASSWORD_LENGTH} characters.`,
        { maxLength: MAX_PASSWORD_LENGTH },
      );
  }

  /** All users (not the removed ones), oldest first. */
  list(options?: Options): Promise<UserRecord[]> {
    return this.collection.list({}, options);
  }

  /** How many users are active and have the role `admin`. */
  async activeAdmins(options?: Options): Promise<number> {
    const active = await this.collection.list({ where: { active: true } }, options);
    return active.filter((user) => user.roles.includes('admin')).length;
  }

  /**
   * Changes fields of a user. `displayName` and `roles` are checked with the usual rules. Does not
   * check who may do it, nor the last admin: the caller does.
   */
  async update(
    id: string,
    change: Partial<
      Pick<UserRecord, 'displayName' | 'roles' | 'active' | 'mustChangePassword' | 'tokenVersion'>
    >,
    options?: Options,
  ): Promise<UserRecord> {
    const patch: Partial<UserRecord> = { ...change };
    if (change.displayName !== undefined)
      patch.displayName = this.checkDisplayName(change.displayName);
    if (change.roles !== undefined) patch.roles = this.checkRoles(change.roles);
    return this.collection.update(id, patch, options);
  }

  /**
   * Checks a new password with the rules and hashes it, for `setPasswordHash`. Call it outside of
   * transactions (see `prepare`).
   */
  async hashNewPassword(password: string): Promise<string> {
    this.checkNewPassword(password);
    return hashPassword(password);
  }

  /**
   * Gives the user a new password (hashed with `hashNewPassword`) and raises the tokenVersion, so
   * every session of the user ends.
   */
  async setPasswordHash(
    user: UserRecord,
    passwordHash: string,
    mustChangePassword: boolean,
    options?: Options,
  ): Promise<UserRecord> {
    return this.collection.update(
      user.id,
      { passwordHash, mustChangePassword, tokenVersion: user.tokenVersion + 1 },
      options,
    );
  }

  /** Removes the user (soft delete) after raising the tokenVersion. The username is free again. */
  async remove(user: UserRecord, options?: Options): Promise<void> {
    await this.collection.update(user.id, { tokenVersion: user.tokenVersion + 1 }, options);
    await this.collection.remove(user.id, options);
  }

  /** The user as the admin API shows it. */
  toSummary(user: UserRecord): UserSummary {
    return {
      ...this.toAuthUser(user),
      active: user.active,
      mustChangePassword: user.mustChangePassword,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  /** The user as the `auth@1` contract describes it: no hash, no internal fields. */
  toAuthUser(user: UserRecord): AuthUser {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      roles: [...user.roles],
    };
  }

  private checkUsername(value: unknown): string {
    const username = typeof value === 'string' ? normalizeUsername(value) : '';
    if (!USERNAME.test(username))
      throw new ApiError(
        400,
        'auth.invalidUsername',
        'A username has 3 to 32 characters: letters a to z, digits, ".", "_" and "-", starting with a letter or digit.',
      );
    return username;
  }

  checkDisplayName(value: unknown): string {
    const displayName = typeof value === 'string' ? value.trim() : '';
    if (displayName === '' || lengthOf(displayName) > MAX_DISPLAY_NAME_LENGTH)
      throw new ApiError(
        400,
        'auth.invalidDisplayName',
        `A display name has 1 to ${MAX_DISPLAY_NAME_LENGTH} characters.`,
      );
    return displayName;
  }

  checkRoles(value: unknown): string[] {
    const roles = Array.isArray(value) ? value : [];
    if (
      roles.length === 0 ||
      !roles.every((role) => typeof role === 'string' && ROLE.test(role)) ||
      new Set(roles).size !== roles.length
    )
      throw new ApiError(
        400,
        'auth.invalidRoles',
        'A user needs at least one role, each one only once: lowercase letters, digits and "-".',
      );
    return [...roles] as string[];
  }
}

function taken(username: string): ApiError {
  return new ApiError(409, 'auth.usernameTaken', 'This username is taken.', { username });
}
