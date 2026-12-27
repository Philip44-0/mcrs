import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injectable,
  InjectionToken,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  TranslatePipe,
  type QueueResult,
  type QueuedRequest,
  type RequestQueue,
  FeatureFlags,
} from '@mcrs/core-client';
import { Subject, firstValueFrom } from 'rxjs';

/** Where the queue keeps its requests (IndexedDB in the browser; a token so tests can swap it). */
export interface QueueStore {
  all(): Promise<QueuedRequest[]>;
  put(request: QueuedRequest): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Keeps the requests in memory only (tests, or a browser without IndexedDB). */
export class MemoryQueueStore implements QueueStore {
  private readonly requests = new Map<string, QueuedRequest>();
  async all() {
    return [...this.requests.values()];
  }
  async put(request: QueuedRequest) {
    this.requests.set(request.id, request);
  }
  async remove(id: string) {
    this.requests.delete(id);
  }
}

const DB = 'mcrs-pwa';
const STORE = 'queue';

/** IndexedDB database `mcrs-pwa`, object store `queue` (key: the request id). */
export class IndexedDbQueueStore implements QueueStore {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly indexedDb: IDBFactory) {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const request = this.indexedDb.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.db;
  }

  private async run<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest,
  ): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
    });
  }

  async all() {
    const requests = await this.run<QueuedRequest[]>('readonly', (store) => store.getAll());
    return requests.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  }
  async put(request: QueuedRequest) {
    await this.run('readwrite', (store) => store.put(request));
  }
  async remove(id: string) {
    await this.run('readwrite', (store) => store.delete(id));
  }
}

export const QUEUE_STORE = new InjectionToken<QueueStore>('mcrs pwa queue store', {
  providedIn: 'root',
  factory: () => {
    const indexedDb = inject(DOCUMENT).defaultView?.indexedDB;
    return indexedDb ? new IndexedDbQueueStore(indexedDb) : new MemoryQueueStore();
  },
});

/** The wait before the next try: 5 s, 10 s, 20 s, 40 s, then every minute. */
export function retryDelay(attempts: number): number {
  return Math.min(60_000, 5_000 * 2 ** Math.max(0, attempts));
}

/** A refusal: the server answered and will answer the same again (not a timeout, limit or login). */
function refused(status: number): boolean {
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status);
}

/**
 * The offline queue (spec 13.8, `REQUEST_QUEUE`): requests that got no answer are kept in IndexedDB
 * and sent again, oldest first, when the connection comes back (`online`), when the app is shown
 * again, and on a timer (5 s doubling up to a minute). An accepted or refused request leaves the
 * queue and its answer goes to `results`; while there is no answer it stays. Resending uses the same
 * body, so the server stores an order only once (spec 13.3).
 */
@Injectable()
export class OfflineQueue implements RequestQueue {
  private readonly http = inject(HttpClient);
  private readonly store = inject(QUEUE_STORE);
  private readonly document = inject(DOCUMENT);
  private readonly list = signal<readonly QueuedRequest[]>([]);
  private readonly answers = new Subject<QueueResult>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  readonly requests = this.list.asReadonly();
  readonly results = this.answers.asObservable();
  private readonly flags = inject(FeatureFlags);

  /** The feature `pwa.offlineQueue` (spec 11.7): off, nothing new is taken. */
  enabled(): boolean {
    return this.flags.on('pwa.offlineQueue');
  }

  constructor() {
    const window = this.document.defaultView;
    const online = () => void this.flush();
    const visible = () => {
      if (this.document.visibilityState === 'visible') void this.flush();
    };
    window?.addEventListener('online', online);
    this.document.addEventListener('visibilitychange', visible);
    inject(DestroyRef).onDestroy(() => {
      window?.removeEventListener('online', online);
      this.document.removeEventListener('visibilitychange', visible);
      if (this.timer !== null) clearTimeout(this.timer);
    });
  }

  /** Loads what an earlier visit left and tries it again soon. */
  async start(): Promise<void> {
    this.list.set(await this.store.all().catch(() => []));
    if (this.list().length > 0) this.schedule(2_000);
  }

  async enqueue(request: { id: string; url: string; body: unknown; label: string }): Promise<void> {
    if (this.list().some((known) => known.id === request.id)) return;
    const queued: QueuedRequest = { ...request, queuedAt: new Date().toISOString(), attempts: 0 };
    await this.store.put(queued).catch(() => undefined); // still kept in memory for this visit
    this.list.update((list) => [...list, queued]);
    this.schedule(retryDelay(0));
  }

  /** Sends what is waiting, oldest first, and stops at the first one that gets no answer. */
  async flush(): Promise<void> {
    if (this.running) return;
    this.running = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    try {
      for (const request of [...this.list()]) {
        const answer = await this.attempt(request);
        if (answer === null) {
          const again = { ...request, attempts: request.attempts + 1 };
          await this.store.put(again).catch(() => undefined);
          this.list.update((list) => list.map((item) => (item.id === again.id ? again : item)));
          this.schedule(retryDelay(again.attempts));
          return;
        }
        await this.store.remove(request.id).catch(() => undefined);
        this.list.update((list) => list.filter((item) => item.id !== request.id));
        this.answers.next(answer);
      }
    } finally {
      this.running = false;
    }
  }

  /** The server's answer, or null when there is none (offline, server error, timeout, logged out). */
  private async attempt(request: QueuedRequest): Promise<QueueResult | null> {
    try {
      const body = await firstValueFrom(this.http.post(request.url, request.body));
      return { id: request.id, url: request.url, ok: true, status: 200, body };
    } catch (error) {
      if (error instanceof HttpErrorResponse && refused(error.status))
        return {
          id: request.id,
          url: request.url,
          ok: false,
          status: error.status,
          body: error.error,
        };
      return null;
    }
  }

  private schedule(delay: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delay);
  }
}

/**
 * In the top bar while requests wait (spec 13.8): how many, and a tap sends them now. Hidden when the
 * queue is empty.
 */
@Component({
  selector: 'mcrs-pwa-queue-indicator',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (count() > 0) {
      <button
        type="button"
        class="mcrs-pwa-queue"
        [title]="'pwa.queue.title' | t: { count: count() }"
        [attr.aria-label]="'pwa.queue.title' | t: { count: count() }"
        (click)="queue.flush()"
      >
        <span aria-hidden="true">⟳</span> {{ count() }}
      </button>
    }
  `,
  styles: `
    .mcrs-pwa-queue {
      display: inline-flex;
      align-items: center;
      gap: var(--mcrs-space-1);
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-danger);
      border-radius: var(--mcrs-radius);
      background: transparent;
      color: var(--mcrs-color-danger);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
  `,
})
export class QueueIndicator {
  protected readonly queue = inject(OfflineQueue);
  protected readonly count = computed(() => this.queue.requests().length);
}
