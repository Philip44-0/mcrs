import { InjectionToken, type Signal } from '@angular/core';
import type { Observable } from 'rxjs';

/**
 * The offline queue (spec 13.8): idempotent `POST`s that got no answer (no connection, server down)
 * are kept on the device and sent again, with the same body, until the server answers. Provided by the
 * `pwa` module; without it the token is missing and modules keep their own "send again" button.
 */
export interface QueuedRequest {
  /** The request's id, also inside its body (for example the order id): resending stores it once. */
  readonly id: string;
  /** Where it goes, for example `/api/orders/bills/t1/orders`. */
  readonly url: string;
  readonly body: unknown;
  /** What the waiter sees, for example "Order for table B1". */
  readonly label: string;
  /** When it was queued (ISO 8601). */
  readonly queuedAt: string;
  /** How often it was tried again. */
  readonly attempts: number;
}

/** The server's answer to a queued request: accepted (2xx) or refused (4xx, with its error body). */
export interface QueueResult {
  readonly id: string;
  readonly url: string;
  readonly ok: boolean;
  readonly status: number;
  /** The answer's body: the stored record, or `{ error: { code, … } }` for a refusal. */
  readonly body: unknown;
}

export interface RequestQueue {
  /** What is waiting, oldest first. */
  readonly requests: Signal<readonly QueuedRequest[]>;
  /**
   * Whether new requests may be handed over; missing means yes. False when it is switched off (spec
   * 13.8): what waits already is still sent.
   */
  enabled?(): boolean;
  /** Keeps a request and sends it again until the server answers. The same id twice is kept once. */
  enqueue(request: { id: string; url: string; body: unknown; label: string }): Promise<void>;
  /** Answers to queued requests, also to those kept from an earlier visit. */
  readonly results: Observable<QueueResult>;
}

export const REQUEST_QUEUE = new InjectionToken<RequestQueue>('mcrs request queue');
