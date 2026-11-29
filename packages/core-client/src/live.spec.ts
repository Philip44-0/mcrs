import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LIVE_RESET, type AuthUser } from '@mcrs/shared';
import { LIVE_SOURCE, LiveService, type LiveSource } from './live';
import { CURRENT_USER } from './settings-sections';

class FakeSource implements LiveSource {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {}
  close() {
    this.closed = true;
  }
  /** The server accepted the connection. */
  accept() {
    this.onopen?.(new Event('open'));
  }
  /** The server sent an event. */
  send(topic: string, payload: unknown, id?: string) {
    this.onmessage?.(
      new MessageEvent('message', { data: JSON.stringify({ topic, payload }), lastEventId: id }),
    );
  }
  fail() {
    this.onerror?.(new Event('error'));
  }
}

const anna: AuthUser = { id: '1', username: 'anna', displayName: 'Anna', roles: ['waiter'] };

function start(loggedIn = true) {
  const user = signal<AuthUser | null>(loggedIn ? anna : null);
  const sources: FakeSource[] = [];
  TestBed.configureTestingModule({
    providers: [
      { provide: CURRENT_USER, useValue: user },
      {
        provide: LIVE_SOURCE,
        useValue: (url: string) => {
          const source = new FakeSource(url);
          sources.push(source);
          return source;
        },
      },
    ],
  });
  const live = TestBed.inject(LiveService);
  TestBed.tick(); // runs the effect that connects
  const last = () => sources[sources.length - 1]!;
  return { live, user, sources, last };
}

describe('the live service', () => {
  afterEach(() => vi.useRealTimers());

  it('connects while somebody is logged in and gives the payloads of a topic', () => {
    const { live, last } = start();
    expect(last().url).toBe('/api/_core/events');
    expect(live.status()).toBe('connecting');
    const got: unknown[] = [];
    live.on('stock.changed').subscribe((payload) => got.push(payload));

    last().accept();
    last().send('stock.changed', { itemId: 'cola', quantity: 2 }, 'e-1');
    last().send('tables.changed', null, 'e-2');

    expect(live.status()).toBe('open');
    expect(got).toEqual([{ itemId: 'cola', quantity: 2 }]);
  });

  it('fires changes() for its topics and for live.reset', () => {
    const { live, last } = start();
    const fired: string[] = [];
    live.changes('catalog.changed', 'stock.changed').subscribe((topic) => fired.push(topic));

    last().send('catalog.changed', null);
    last().send('tables.changed', null);
    last().send(LIVE_RESET, null);

    expect(fired).toEqual(['catalog.changed', LIVE_RESET]);
  });

  it('does not connect without a user and closes the connection on logout', () => {
    const { live, user, sources } = start(false);
    expect(sources).toHaveLength(0);
    expect(live.status()).toBe('off');

    user.set(anna);
    TestBed.tick();
    expect(sources).toHaveLength(1);

    user.set(null);
    TestBed.tick();
    expect(sources[0]!.closed).toBe(true);
    expect(live.status()).toBe('off');
  });

  it('reconnects with a growing delay and resumes after the last event id', () => {
    vi.useFakeTimers();
    const { live, sources, last } = start();
    last().accept();
    last().send('stock.changed', 1, 'abc-7');

    last().fail();
    expect(sources[0]!.closed).toBe(true);
    expect(live.status()).toBe('retrying');
    vi.advanceTimersByTime(700);
    expect(sources).toHaveLength(1); // about 1 s (0.8 to 1.2 s)
    vi.advanceTimersByTime(600);
    expect(sources).toHaveLength(2);
    expect(last().url).toBe('/api/_core/events?lastEventId=abc-7');

    last().fail(); // second try: about 2 s
    vi.advanceTimersByTime(1500);
    expect(sources).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    expect(sources).toHaveLength(3);

    last().accept(); // back: the delay starts small again
    expect(live.status()).toBe('open');
    last().fail();
    vi.advanceTimersByTime(1300);
    expect(sources).toHaveLength(4);
  });

  it('never waits longer than 30 s', () => {
    vi.useFakeTimers();
    const { sources, last } = start();
    for (let i = 0; i < 8; i++) {
      last().fail();
      vi.advanceTimersByTime(40_000);
    }
    expect(sources).toHaveLength(9);
  });

  it('tries again at once when the browser is online again', () => {
    vi.useFakeTimers();
    const { sources, last } = start();
    last().fail();

    window.dispatchEvent(new Event('online'));

    expect(sources).toHaveLength(2);
  });

  it('stops retrying on logout', () => {
    vi.useFakeTimers();
    const { user, sources, last } = start();
    last().fail();

    user.set(null);
    TestBed.tick();
    vi.advanceTimersByTime(60_000);

    expect(sources).toHaveLength(1);
  });
});
