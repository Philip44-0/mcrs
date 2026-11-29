import { randomBytes, timingSafeEqual } from 'node:crypto';
import { ApiError } from '@mcrs/shared';
import type { RequestHandler } from 'express';

/**
 * CSRF protection for the whole API (double-submit token and Origin check).
 *
 * The session lives in a cookie, and browsers attach cookies to requests that other websites trigger.
 * So every API answer makes sure the client has the readable cookie `mcrs_csrf` (a random token), and
 * every POST, PUT, PATCH and DELETE has to send the same value in the header `X-CSRF-Token`. Another
 * website can make a browser send the cookie, but it cannot read it, and it cannot set the header without
 * a CORS preflight, which MCRS does not allow. In addition, a request with an `Origin` header that is not
 * this server is refused.
 *
 * It runs for every module's routes, public ones (login, setup) included, before the body is read.
 */

export const CSRF_COOKIE = 'mcrs_csrf';
export const CSRF_HEADER = 'x-csrf-token';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * Requests that need no token: `POST /api/_core/handshake` is the first call of a client, before it has
 * the cookie, and it changes nothing.
 */
const EXEMPT = new Set(['POST /_core/handshake']);

/** Mount under /api. */
export function csrfProtection(): RequestHandler {
  return (request, response, next) => {
    let token = readCookie(request.headers.cookie, CSRF_COOKIE);
    if (token === undefined || !TOKEN.test(token)) {
      token = undefined;
      response.cookie(CSRF_COOKIE, randomBytes(32).toString('base64url'), {
        httpOnly: false, // the client reads it and sends it back in the header
        sameSite: 'lax',
        secure: request.secure,
        path: '/',
      });
    }

    if (!UNSAFE.has(request.method) || EXEMPT.has(`${request.method} ${request.path}`)) {
      next();
      return;
    }

    if (!originAllowed(request.headers.origin, request.headers.host)) {
      next(
        new ApiError(
          403,
          'csrf.badOrigin',
          'The request came from another website and was refused.',
        ),
      );
      return;
    }

    const sent = request.headers[CSRF_HEADER];
    if (token === undefined || typeof sent !== 'string' || !same(sent, token)) {
      next(
        new ApiError(
          403,
          'csrf.badToken',
          'The security token is missing or wrong. Reload the page and try again.',
        ),
      );
      return;
    }
    next();
  };
}

/** No Origin (not a browser, or an old one): the token decides. Otherwise it has to be this host. */
function originAllowed(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.host === host;
  } catch {
    return false; // "null" and anything that is not a URL
  }
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const index = part.indexOf('=');
    if (index !== -1 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}
