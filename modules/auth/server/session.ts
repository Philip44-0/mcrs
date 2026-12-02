import type {
  ApiRequest as Request,
  ApiResponse as Response,
  ModuleRoutes,
} from '@mcrs/core-server';
import {
  ApiError,
  type AuthProvider,
  type AuthUser,
  type LoginRequest,
  type Session,
} from '@mcrs/shared';
import { LoginLimiter, type LoginLimits } from './login-limiter';
import { hashPassword, verifyPassword } from './password';
import { signToken, verifyToken } from './token';
import type { UserRecord, Users } from './users';

export const SESSION_COOKIE = 'mcrs_session';

export interface SessionOptions {
  /** How long a session lasts without requests (config `sessionHours`, default 12). */
  lifetimeSeconds: number;
  /** Config `secureCookie`: "auto" (Secure when the request came over HTTPS), true or false. */
  secureCookie: 'auto' | boolean;
  /** Limits for failed logins (see `LoginLimiter`). */
  loginLimits: LoginLimits;
}

const seconds = (): number => Math.floor(Date.now() / 1000);

/**
 * Sessions: a JWT (HS256) in the HttpOnly cookie `mcrs_session`.
 *
 * - The token carries `sub`, `roles`, `tv` (the user's tokenVersion), `iat` and `exp`.
 * - A session is valid while the token is, the user exists and is active, and `tv` equals the user's
 *   current tokenVersion. Raising the tokenVersion therefore ends all of the user's sessions.
 * - The roles that count are the user's current ones from the database.
 * - Sliding: once half of the lifetime has passed, the next request gets a fresh token, so a session only
 *   ends after `lifetimeSeconds` without requests.
 */
export class Sessions {
  private readonly users: Users;
  private readonly key: Buffer;
  private readonly options: SessionOptions;
  private dummyHash: Promise<string> | undefined;
  private readonly limiter: LoginLimiter;

  constructor(users: Users, key: Buffer, options: SessionOptions) {
    this.users = users;
    this.key = key;
    this.options = options;
    this.limiter = new LoginLimiter(options.loginLimits);
  }

  /** The capability `auth@1`: who a request belongs to. */
  readonly provider: AuthProvider = { user: (request) => this.userOf(request as Request) };

  /**
   * Checks username and password. The same error for every reason, so it does not reveal users. After
   * too many failures for the username or from the address (`ip`), every login is refused with 429
   * `auth.tooManyAttempts` until the lockout expired, without looking at the password.
   */
  async login(input: LoginRequest, ip: string): Promise<UserRecord> {
    const locked = this.limiter.start(ip, input.username);
    if (locked !== null)
      throw tooManyAttempts('Too many failed logins. Please wait and try again.', locked);

    let success = false;
    try {
      const user = await this.users.findByUsername(input.username);
      // Unknown users still cost one hash, so the answer time does not tell whether the user exists.
      const valid =
        user === null
          ? await verifyPassword(await this.dummy(), input.password).then(() => false)
          : await this.users.checkPassword(user, input.password);
      if (user === null || !valid || !user.active)
        throw new ApiError(
          401,
          'auth.invalidCredentials',
          'The username or the password is wrong.',
        );
      success = true;
      return user;
    } finally {
      this.limiter.finish(ip, input.username, success);
    }
  }

  /**
   * Whether `password` is the password of a logged-in user who enters it again: to confirm a
   * dangerous action or to change it. A wrong one counts toward the user's login limit (not toward
   * an address), so a session cannot be used to guess the password; a right one forgets the
   * failures, as a login does. While the username is locked it throws 429 `auth.tooManyAttempts`
   * without checking.
   */
  async recheck(user: UserRecord, password: string): Promise<boolean> {
    const locked = this.limiter.start(undefined, user.username);
    if (locked !== null)
      throw tooManyAttempts('Too many wrong passwords. Please wait and try again.', locked);
    let success = false;
    try {
      success = await this.users.checkPassword(user, password);
      return success;
    } finally {
      this.limiter.finish(undefined, user.username, success);
    }
  }

  /** Sets a fresh session cookie for the user. */
  issue(request: Request, response: Response, user: UserRecord): void {
    const iat = seconds();
    const token = signToken(
      {
        sub: user.id,
        roles: [...user.roles],
        tv: user.tokenVersion,
        iat,
        exp: iat + this.options.lifetimeSeconds,
      },
      this.key,
    );
    response.cookie(SESSION_COOKIE, token, {
      ...this.cookieOptions(request),
      maxAge: this.options.lifetimeSeconds * 1000,
    });
  }

  /** Removes the session cookie. */
  clear(request: Request, response: Response): void {
    response.clearCookie(SESSION_COOKIE, this.cookieOptions(request));
  }

  /** The user of a request, or null. Renews the cookie after half of its lifetime. */
  async userOf(request: Request): Promise<AuthUser | null> {
    const user = await this.recordOf(request);
    return user === null ? null : this.users.toAuthUser(user);
  }

  /** The stored user of a request with a valid session, or null. */
  async recordOf(request: Request): Promise<UserRecord | null> {
    const token = readCookie(request.headers?.cookie, SESSION_COOKIE);
    if (token === undefined) return null;
    const now = seconds();
    const claims = verifyToken(token, this.key, now);
    if (claims === null) return null;

    const user = await this.users.get(claims.sub);
    if (user === null || !user.active || user.tokenVersion !== claims.tv) return null;

    // Express hands the response to the request; the route registry only passes the request on.
    const response = request.res;
    if (response !== undefined && now - claims.iat >= this.options.lifetimeSeconds / 2)
      this.issue(request, response, user);
    return user;
  }

  private cookieOptions(request: Request) {
    const secure =
      this.options.secureCookie === 'auto' ? request.secure : this.options.secureCookie;
    return { httpOnly: true, sameSite: 'lax' as const, secure, path: '/' };
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hashPassword('mcrs dummy password that nobody has');
    return this.dummyHash;
  }
}

/** 429 `auth.tooManyAttempts`, with how long to wait in `details.retryAfterSeconds`. */
function tooManyAttempts(message: string, wait: { retryAfterSeconds: number }): ApiError {
  return new ApiError(429, 'auth.tooManyAttempts', message, wait);
}

/** Runs a handler's work; a 429 `auth.tooManyAttempts` also gets the header `Retry-After`. */
export async function withRetryAfter<T>(response: Response, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'auth.tooManyAttempts')
      response.setHeader(
        'Retry-After',
        String((error.details as { retryAfterSeconds: number }).retryAfterSeconds),
      );
    throw error;
  }
}

/** One cookie from a Cookie header, or undefined. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** `POST /login` and `POST /logout` (public), `GET /me` (authenticated). */
export function addSessionRoutes(routes: ModuleRoutes, users: Users, sessions: Sessions): void {
  routes.add({
    method: 'POST',
    path: '/login',
    access: 'public',
    handler: async (request, response) => {
      // request.ip is the address of the connection (a reverse proxy's, if there is one).
      const user = await withRetryAfter(response, () =>
        sessions.login(readLogin(request.body), request.ip ?? 'unknown'),
      );
      sessions.issue(request, response, user);
      const answer: Session = {
        user: users.toAuthUser(user),
        mustChangePassword: user.mustChangePassword,
      };
      response.json(answer);
    },
  });

  routes.add({
    method: 'POST',
    path: '/logout',
    access: 'public',
    handler: (request, response) => {
      sessions.clear(request, response);
      response.status(204).end();
    },
  });

  routes.add({
    method: 'GET',
    path: '/me',
    access: 'authenticated',
    handler: async (request, response) => {
      const user = await users.get((response.locals.user as AuthUser).id);
      if (user === null) throw new ApiError(401, 'auth.required', 'Please log in.');
      const answer: Session = {
        user: users.toAuthUser(user),
        mustChangePassword: user.mustChangePassword,
      };
      response.json(answer);
    },
  });
}

function readLogin(body: unknown): LoginRequest {
  const record = body as Record<string, unknown> | null;
  if (
    typeof record !== 'object' ||
    record === null ||
    Array.isArray(record) ||
    typeof record.username !== 'string' ||
    typeof record.password !== 'string'
  )
    throw new ApiError(
      400,
      'request.invalid',
      'The login needs "username" and "password" as text.',
    );
  return { username: record.username, password: record.password };
}
