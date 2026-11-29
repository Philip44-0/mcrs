/** A logged-in user, as the auth module reports it. */
export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  roles: string[];
}

/**
 * The contract of the `auth@1` capability. The route registry asks it who a request belongs to.
 * The roles of a route are checked against `AuthUser.roles`.
 */
export interface AuthProvider {
  /** The user a request belongs to, or null when nobody is logged in. May look at the database. */
  user(request: unknown): AuthUser | null | Promise<AuthUser | null>;
}

/** `GET /api/auth/setup-status`: whether the first-run setup is still needed. */
export interface SetupStatus {
  /** True while no user exists: the client shows the setup screen. */
  needed: boolean;
}

/** `POST /api/auth/setup`: the first admin. Answered with 201 `{ user }`, or 409 `auth.setupDone`. */
export interface SetupRequest {
  username: string;
  displayName: string;
  password: string;
}

/** `POST /api/auth/login`. Answered with 200 `Session` and the session cookie, or 401 `auth.invalidCredentials`. */
export interface LoginRequest {
  username: string;
  password: string;
}

/** The answer of `POST /api/auth/login` and `GET /api/auth/me`. */
export interface Session {
  user: AuthUser;
  /** The user has to choose a new password before working. */
  mustChangePassword: boolean;
}
