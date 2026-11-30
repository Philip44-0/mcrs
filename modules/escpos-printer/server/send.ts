import { createConnection } from 'node:net';

/** How long the printer has to take the job. */
export const SEND_TIMEOUT_MS = 5000;

/**
 * Sends raw bytes to a network printer (the usual "raw" or JetDirect port, 9100). Resolves once the
 * bytes are handed over and the connection is closed; rejects with a readable message when the printer
 * is not reachable or does not answer in time.
 */
export function sendRaw(
  host: string,
  port: number,
  bytes: Buffer,
  timeoutMs = SEND_TIMEOUT_MS,
): Promise<void> {
  const where = `${host}:${port}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };
    const socket = createConnection({ host, port });
    socket.setTimeout(timeoutMs, () =>
      finish(new Error(`printer ${where} did not answer within ${timeoutMs / 1000} s`)),
    );
    socket.on('error', (error: NodeJS.ErrnoException) =>
      finish(new Error(`printer ${where} is not reachable (${error.code ?? error.message})`)),
    );
    socket.on('connect', () => socket.end(bytes, () => finish()));
  });
}
