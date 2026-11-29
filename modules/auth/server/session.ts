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
import { hashPassword, verifyPassword } from './password';
import { signToken, verifyToken } from './token';
import type { UserRecord, Users } from './users';

export const SESSION_COOKIE = 'mcrs_session';

export interface SessionOptions {
  /** How long a session lasts without requests (config `sessionHours`, default 12). */
  lifetimeSeconds: number;
  /** Config `secureCookie`: "auto" (Secure when the request came over HTTPS), true or false. */
  secureCookie: 'auto' | boolean;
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

  constructor(users: Users, key: Buffer, options: SessionOptions) {
    this.users = users;
    this.key = key;
    this.options = options;
  }

  /** The capability `auth@1`: who a request belongs to. */
  readonly provider: AuthProvider = { user: (request) => this.userOf(request as Request) };

  /** Checks username and password. The same error for every reason, so it does not reveal users. */
  async login(input: LoginRequest): Promise<UserRecord> {
    const user = await this.users.findByUsername(input.username);
    // Unknown users still cost one hash, so the answer time does not tell whether the user exists.
    const valid =
      user === null
        ? await verifyPassword(await this.dummy(), input.password).then(() => false)
        : await this.users.checkPassword(user, input.password);
    if (user === null || !valid || !user.active)
      throw new ApiError(401, 'auth.invalidCredentials', 'The username or the password is wrong.');
    return user;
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
      const user = await sessions.login(readLogin(request.body));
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
