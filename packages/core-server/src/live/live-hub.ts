import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LIVE_RESET, type AuthUser, type LiveMessage, type LiveProvider } from '@mcrs/shared';
import type { Logger } from '../common';

export interface LiveHubOptions {
  log: Logger;
  /** A comment line to every client this often, so proxies and phones keep the connection. Default 25 s. */
  heartbeatMs?: number;
  /** How many recent messages are kept for clients that reconnect. Default 200. */
  bufferSize?: number;
}

interface Entry {
  seq: number;
  id: string;
  message: LiveMessage;
  roles: string[] | null;
  userIds: string[] | null;
}

interface Client {
  user: AuthUser;
  response: ServerResponse;
}

const TOPIC = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/;

/**
 * The push channel of the core (spec 10, "Realtime"): Server-Sent Events at `GET /api/_core/events`
 * and the `live@1` capability for the modules.
 *
 * - Every message gets an id `<epoch>-<seq>`; the epoch is new for every server start.
 * - The last messages stay in a ring buffer. A client that reconnects with `Last-Event-ID` gets what it
 *   missed; if its id is unknown (another server start, or too old) it gets `live.reset` instead and
 *   has to load its data again.
 * - `roles` and `userIds` limit who gets a message (both must fit when both are given), also when it
 *   is sent again on a reconnect. `userIds` is for what belongs to one person, on all their phones.
 * - A comment line every 25 s keeps idle connections open.
 */
export class LiveHub implements LiveProvider {
  private readonly epoch = randomBytes(4).toString('hex');
  private seq = 0;
  private buffer: Entry[] = [];
  private readonly clients = new Set<Client>();
  private readonly bufferSize: number;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private readonly options: LiveHubOptions) {
    this.bufferSize = options.bufferSize ?? 200;
    this.timer = setInterval(() => this.heartbeat(), options.heartbeatMs ?? 25_000);
    this.timer.unref();
  }

  /** How many clients are connected now. */
  get connections(): number {
    return this.clients.size;
  }

  publish(
    topic: string,
    payload: unknown = null,
    options: { roles?: string[]; userIds?: string[] } = {},
  ): void {
    if (!TOPIC.test(topic))
      throw new Error(`live topic "${topic}" has to look like "module.what" (lowercase, dots)`);
    const seq = ++this.seq;
    const entry: Entry = {
      seq,
      id: `${this.epoch}-${seq}`,
      message: { topic, payload },
      roles: options.roles && options.roles.length > 0 ? [...options.roles] : null,
      userIds: options.userIds && options.userIds.length > 0 ? [...options.userIds] : null,
    };
    this.buffer.push(entry);
    if (this.buffer.length > this.bufferSize) this.buffer.shift();
    for (const client of this.clients) if (allowed(entry, client.user)) send(client, entry);
  }

  /**
   * Turns a request into an event stream for `user` (who passed the access check). `lastEventId` is the
   * `Last-Event-ID` header or the `lastEventId` query parameter of a reconnect.
   */
  connect(
    request: IncomingMessage,
    response: ServerResponse,
    user: AuthUser,
    lastEventId?: string,
  ): void {
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no', // nginx and similar: do not hold the events back
    });
    response.write('retry: 3000\n\n');
    const client: Client = { user, response };

    if (lastEventId !== undefined && lastEventId !== '') {
      const missed = this.since(lastEventId);
      if (missed === null) {
        response.write(`data: ${JSON.stringify({ topic: LIVE_RESET, payload: null })}\n\n`);
      } else {
        for (const entry of missed) if (allowed(entry, user)) send(client, entry);
      }
    }

    this.clients.add(client);
    const forget = () => this.clients.delete(client);
    request.on('close', forget);
    response.on('error', forget);
  }

  /** Ends every stream (before the server shuts down) and stops the heartbeat. */
  close(): void {
    clearInterval(this.timer);
    for (const client of this.clients) client.response.end();
    this.clients.clear();
  }

  /** The messages after `lastEventId`, or null when they cannot be known any more. */
  private since(lastEventId: string): Entry[] | null {
    const [epoch, raw] = lastEventId.split('-');
    const seq = Number(raw);
    if (epoch !== this.epoch || !Number.isInteger(seq) || seq < 0 || seq > this.seq) return null;
    const oldest = this.buffer[0]?.seq ?? this.seq + 1;
    if (seq < oldest - 1) return null; // some were dropped from the buffer meanwhile
    return this.buffer.filter((entry) => entry.seq > seq);
  }

  private heartbeat(): void {
    for (const client of this.clients) {
      try {
        client.response.write(': ping\n\n');
      } catch (error) {
        this.options.log.debug('a live connection could not be written to', error);
        this.clients.delete(client);
      }
    }
  }
}

function allowed(entry: Entry, user: AuthUser): boolean {
  if (entry.userIds !== null && !entry.userIds.includes(user.id)) return false;
  return entry.roles === null || entry.roles.some((role) => user.roles.includes(role));
}

function send(client: Client, entry: Entry): void {
  client.response.write(`id: ${entry.id}\ndata: ${JSON.stringify(entry.message)}\n\n`);
}
