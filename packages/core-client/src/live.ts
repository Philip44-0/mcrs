import { DestroyRef, Injectable, InjectionToken, effect, inject, signal } from '@angular/core';
import { LIVE_RESET, type LiveMessage } from '@mcrs/shared';
import { Observable, Subject, filter, map } from 'rxjs';
import { CURRENT_USER } from './settings-sections';

/** What the live service needs of an `EventSource`; tests give it a fake. */
export interface LiveSource {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
}

/**
 * Opens the event stream at `url`. Default: the browser's `EventSource`, with the session cookie.
 * Where there is none (very old browsers, tests in jsdom) the source never opens: the app works
 * without live updates, as it does without a server that sends them.
 */
export const LIVE_SOURCE = new InjectionToken<(url: string) => LiveSource>('mcrs live source', {
  providedIn: 'root',
  factory: () => (url: string) =>
    typeof EventSource === 'undefined'
      ? { onopen: null, onmessage: null, onerror: null, close() {} }
      : new EventSource(url, { withCredentials: true }),
});

/** The connection: `off` (nobody logged in), `connecting`, `open` or `retrying` (after an error). */
export type LiveStatus = 'off' | 'connecting' | 'open' | 'retrying';

export const LIVE_URL = '/api/_core/events';
const FIRST_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

/**
 * The client side of the push channel (spec 10, "Realtime"): one Server-Sent Events connection per
 * app, open while somebody is logged in (`CURRENT_USER`) and closed on logout.
 *
 * - `on(topic)` gives the payloads of one topic, for components and services.
 * - `changes(...topics)` fires for any of the topics and for `live.reset`: the server could not say
 *   what was missed, so whoever shows such data loads it again.
 * - After an error the connection is closed and opened again with a growing delay (1 s, 2 s, 4 s, …
 *   up to 30 s, a little random), resuming after the last event id it got; at once when the browser
 *   reports it is online again.
 */
@Injectable({ providedIn: 'root' })
export class LiveService {
  private readonly open = inject(LIVE_SOURCE);
  private readonly user = inject(CURRENT_USER);
  private readonly messages = new Subject<LiveMessage>();
  private source: LiveSource | null = null;
  private lastEventId: string | null = null;
  private retries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** The state of the connection. */
  readonly status = signal<LiveStatus>('off');

  constructor() {
    effect(() => {
      if (this.user() === null) this.stop();
      else if (this.source === null && this.timer === undefined) this.connect();
    });
    const online = () => {
      if (this.status() === 'retrying') this.reconnectNow();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', online);
      inject(DestroyRef).onDestroy(() => {
        window.removeEventListener('online', online);
        this.stop();
      });
    }
  }

  /** The payloads of `topic`, as they arrive. */
  on<T = unknown>(topic: string): Observable<T> {
    return this.messages.pipe(
      filter((message) => message.topic === topic),
      map((message) => message.payload as T),
    );
  }

  /** Fires (with the topic) for any of `topics` and for `live.reset`: time to load the data again. */
  changes(...topics: string[]): Observable<string> {
    return this.messages.pipe(
      filter((message) => message.topic === LIVE_RESET || topics.includes(message.topic)),
      map((message) => message.topic),
    );
  }

  private connect(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const url =
      this.lastEventId === null
        ? LIVE_URL
        : `${LIVE_URL}?lastEventId=${encodeURIComponent(this.lastEventId)}`;
    this.status.set(this.retries === 0 ? 'connecting' : 'retrying');
    const source = this.open(url);
    this.source = source;
    source.onopen = () => {
      this.retries = 0;
      this.status.set('open');
    };
    source.onmessage = (event) => {
      if (event.lastEventId) this.lastEventId = event.lastEventId;
      let message: LiveMessage;
      try {
        message = JSON.parse(event.data) as LiveMessage;
      } catch {
        return; // not ours
      }
      if (typeof message?.topic === 'string') this.messages.next(message);
    };
    source.onerror = () => {
      // The browser would retry on its own, but not after an HTTP error (a session that ended)
      // and without growing delays: the service takes over.
      source.close();
      if (this.source !== source) return;
      this.source = null;
      this.retries++;
      this.status.set('retrying');
      const delay = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** (this.retries - 1));
      this.timer = setTimeout(() => this.connect(), delay * (0.8 + Math.random() * 0.4));
    };
  }

  private reconnectNow(): void {
    this.source?.close();
    this.source = null;
    this.connect();
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.source?.close();
    this.source = null;
    this.retries = 0;
    this.lastEventId = null;
    this.status.set('off');
  }
}
