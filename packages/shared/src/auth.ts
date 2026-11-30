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
  /**
   * Whether `password` is the password of the user with this id (an inactive or unknown user: false).
   * For modules that ask for the password again before a dangerous action. Optional: without it,
   * such actions are refused.
   */
  checkPassword?(userId: string, password: string): Promise<boolean>;
  /**
   * The user with this id, also when deactivated or deleted (for names in reports); null when there
   * never was one. Optional: without it, modules show the id.
   */
  findUser?(userId: string): Promise<AuthUser | null>;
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

/** A user as the admin API (`/api/auth/users`) shows it: no password hash, no token version. */
export interface UserSummary extends AuthUser {
  active: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `POST /api/auth/users`. `mustChangePassword` defaults to true: the password is a temporary one. */
export interface CreateUserRequest {
  username: string;
  displayName: string;
  password: string;
  roles: string[];
  mustChangePassword?: boolean;
}

/**
 * `PATCH /api/auth/users/:id`: only the fields to change. Deactivating (`active: false`) needs
 * `adminPassword`, the password of the admin who asks.
 */
export interface UpdateUserRequest {
  displayName?: string;
  roles?: string[];
  active?: boolean;
  mustChangePassword?: boolean;
  adminPassword?: string;
}

/** `POST /api/auth/users/:id/reset-password`: a new temporary password, confirmed with the admin's. */
export interface ResetPasswordRequest {
  password: string;
  adminPassword: string;
}

/** `POST /api/auth/change-password`: the logged-in user changes their own password. */
export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}
