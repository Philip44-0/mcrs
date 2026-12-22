/**
 * The `live@1` capability (spec 10, "Realtime"): pushing changes to the open screens over
 * Server-Sent Events. The core provides it; modules list it in `optional` (or `requires`) and use
 * `ctx.capabilities.tryGet<LiveProvider>('live@1')`, so they still work without it.
 */
export interface LiveProvider {
  /**
   * Sends `payload` (anything JSON can hold) to every connected client under `topic`, for example
   * `stock.changed`. With `roles`, only users with one of these roles get it; with `userIds`, only
   * these users (on every phone they are logged in on). With both, a user has to fit both.
   */
  publish(
    topic: string,
    payload?: unknown,
    options?: { roles?: string[]; userIds?: string[] },
  ): void;
}

/** One message on the wire: the `data` of an SSE event (the event's `id` is sent alongside). */
export interface LiveMessage {
  topic: string;
  payload: unknown;
}

/** The topic of the message that tells a client it missed messages and has to load its data again. */
export const LIVE_RESET = 'live.reset';
