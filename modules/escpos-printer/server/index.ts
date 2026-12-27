import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  type OutputTarget,
  type OutputTargetSource,
  type SettingsProvider,
} from '@mcrs/shared';
import {
  COLUMNS,
  encode,
  layout,
  testPage,
  type PaperWidth,
  type PrintLanguage,
  type PrintLine,
} from './escpos';
import { sendRaw } from './send';

/** One printer (an entry of the global setting `printers` of `escpos-printer`). */
export interface PrinterSettings {
  /** The printer's name, and its target id in the routing rules of `output` (for example "bar"). */
  name: string;
  host: string;
  port: number;
  paperWidth: PaperWidth;
  language: PrintLanguage;
}

/** Letters, digits and "-", up to 32: the same rule as the `name` in `module.json`. */
export const NAME = /^[A-Za-z0-9-]{1,32}$/;

function printerOf(name: string, values: Record<string, unknown>): PrinterSettings {
  const width = Number(values['paperWidth']);
  return {
    name,
    host: typeof values['host'] === 'string' ? values['host'].trim() : '',
    port: typeof values['port'] === 'number' ? values['port'] : 9100,
    paperWidth: width in COLUMNS ? (width as PaperWidth) : 80,
    language: values['language'] === 'de' ? 'de' : 'en',
  };
}

/**
 * The printers from the settings. The list `printers` wins; without it, the fields of the earlier
 * single printer (`host`, `port`, ...) are one printer named "printer", so its routing rules keep
 * working. Entries without a valid name, and a second entry with the same name, are left out.
 */
export function printersOf(values: Record<string, unknown> | null): PrinterSettings[] {
  if (values === null) return [];
  if (!Array.isArray(values['printers'])) {
    const single = printerOf('printer', values);
    return single.host === '' ? [] : [single];
  }
  const printers: PrinterSettings[] = [];
  for (const entry of values['printers'] as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const name = (entry as Record<string, unknown>)['name'];
    if (typeof name !== 'string' || !NAME.test(name)) continue;
    if (printers.some((printer) => printer.name === name)) continue;
    printers.push(printerOf(name, entry as Record<string, unknown>));
  }
  return printers;
}

/** The reason when a printer has no address yet. */
export const noAddress = (name: string) =>
  `no address set for printer "${name}" (settings: receipt printers)`;

/**
 * A reference driver for ESC/POS network printers (spec 13.5b), for as many printers as the
 * settings list. Every printer is an output target (id = its name, kind `printer`, order tickets and
 * receipts), so the routing rules of `output` can send drinks to "bar" and food to "kitchen". As a
 * module provides a capability only once, it provides the list (`output.targets@1`), read anew for
 * every job: printers added on the settings page work at once.
 *
 * The bytes go to the printer's raw port (usually 9100). A failure (no address, not reachable, no
 * answer within 5 s) rejects the job: `output` logs it and lists it for the admins, and the order
 * is never held up.
 *
 * `POST /api/escpos-printer/test/:name` (admin) prints a short test page on one printer.
 */
const escposPrinter: ServerModule = {
  register(context) {
    const settings = context.capabilities.get<SettingsProvider>('settings@1');
    const printers = async () => printersOf(await settings.get(context.id));

    /** Prints on the printer `name` with its settings as they are now. */
    const print = async (
      name: string,
      lines: (options: PrinterSettings) => PrintLine[],
    ): Promise<void> => {
      const options = (await printers()).find((printer) => printer.name === name);
      if (options === undefined) throw new Error(`there is no printer "${name}" any more`);
      if (options.host === '') throw new Error(noAddress(name));
      await sendRaw(options.host, options.port, encode(lines(options)));
    };

    const targetOf = ({ name }: PrinterSettings): OutputTarget => ({
      id: name,
      kind: 'printer',
      accepts: ['order-ticket', 'receipt', 'closing-report'],
      send: (job) => print(name, (options) => layout(job, options)),
    });

    context.capabilities.provide<OutputTargetSource>('output.targets@1', {
      targets: async () => (await printers()).map(targetOf),
    });

    context.routes.add({
      method: 'POST',
      path: '/test/:name',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const name = String(request.params['name']);
        const printer = (await printers()).find((entry) => entry.name === name);
        if (printer === undefined)
          throw new ApiError(404, 'escpos-printer.unknown', `There is no printer "${name}".`);
        if (printer.host === '')
          throw new ApiError(409, 'escpos-printer.noAddress', 'Set the printer address first.');
        try {
          await print(name, testPage);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          context.log.warn(`test print on "${name}" failed: ${message}`);
          throw new ApiError(502, 'escpos-printer.failed', message);
        }
        response.status(204).end();
      },
    });
  },
};

export default escposPrinter;
