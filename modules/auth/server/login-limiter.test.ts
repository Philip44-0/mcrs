import { describe, expect, it } from 'vitest';
import { LoginLimiter } from './login-limiter';

const MINUTE = 60_000;

/** A limiter with a clock the test moves by hand. */
function limiter(perUser = 3, perIp = 5) {
  let now = 1_000_000;
  const limits = new LoginLimiter(
    { perUser, perIp, windowMinutes: 15, lockoutMinutes: 10 },
    () => now,
  );
  /** One whole attempt: let through, then failed or succeeded. */
  const attempt = (ip: string, username: string, success: boolean) => {
    expect(limits.start(ip, username)).toBeNull();
    limits.finish(ip, username, success);
  };
  const fail = (ip: string, username: string) => attempt(ip, username, false);
  return { limits, fail, attempt, later: (ms: number) => void (now += ms) };
}

describe('the login limiter', () => {
  it('locks a username after the allowed failures, for the lockout time', () => {
    const { limits, fail, later } = limiter();

    for (let i = 0; i < 3; i++) fail('1.1.1.1', 'anna');

    expect(limits.locked('2.2.2.2', 'anna')).toEqual({ retryAfterSeconds: 600 }); // any address
    expect(limits.locked('1.1.1.1', 'bert')).toBeNull(); // other users are fine
    later(10 * MINUTE - 1000);
    expect(limits.locked('1.1.1.1', 'anna')).toEqual({ retryAfterSeconds: 1 });
    later(1000);
    expect(limits.locked('1.1.1.1', 'anna')).toBeNull(); // the lockout expired
  });

  it('locks an address that tries many usernames', () => {
    const { limits, fail, later } = limiter();

    for (const name of ['a1', 'a2', 'a3', 'a4', 'a5']) fail('1.1.1.1', name);

    expect(limits.locked('1.1.1.1', 'anna')).toEqual({ retryAfterSeconds: 600 });
    expect(limits.locked('2.2.2.2', 'anna')).toBeNull();
    later(10 * MINUTE);
    expect(limits.locked('1.1.1.1', 'anna')).toBeNull();
  });

  it('only counts failures inside the window', () => {
    const { limits, fail, later } = limiter();

    fail('1.1.1.1', 'anna');
    fail('1.1.1.1', 'anna');
    later(15 * MINUTE);
    fail('1.1.1.1', 'anna');

    expect(limits.locked('1.1.1.1', 'anna')).toBeNull();
  });

  it('forgets the failures of a username after a successful login', () => {
    const { limits, fail, attempt } = limiter();

    fail('1.1.1.1', 'anna');
    fail('1.1.1.1', 'anna');
    attempt('1.1.1.1', 'anna', true);
    fail('1.1.1.1', 'anna');

    expect(limits.locked('1.1.1.1', 'anna')).toBeNull();
  });

  it('treats usernames in any case and with spaces as the same', () => {
    const { limits, fail, attempt } = limiter();

    fail('1.1.1.1', 'Anna');
    fail('1.1.1.1', ' anna');
    fail('1.1.1.1', 'ANNA ');

    expect(limits.locked('1.1.1.1', 'anna')).not.toBeNull();
  });

  it('counts attempts that are still running, so parallel guesses cannot all get through', () => {
    const { limits } = limiter();

    const allowed = Array.from({ length: 10 }, () => limits.start('1.1.1.1', 'anna')).filter(
      (answer) => answer === null,
    );
    expect(allowed).toHaveLength(3);

    for (let i = 0; i < 3; i++) limits.finish('1.1.1.1', 'anna', false);
    expect(limits.locked('1.1.1.1', 'anna')).toEqual({ retryAfterSeconds: 600 });
  });

  it('forgets old entries, so the memory does not grow without end', () => {
    const { limits, fail, later } = limiter();

    for (let i = 0; i < 2000; i++) fail(`10.0.${i >> 8}.${i & 255}`, `user${i}`);
    expect(limits.size).toBe(4000);
    later(30 * MINUTE);
    fail('1.1.1.1', 'anna');

    expect(limits.size).toBe(2);
  });
});
