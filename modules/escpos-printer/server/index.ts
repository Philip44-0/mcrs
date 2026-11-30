import type { ServerModule } from '@mcrs/core-server';
import { ApiError, type OutputTarget, type SettingsProvider } from '@mcrs/shared';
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

/** The printer's settings (global setting of `escpos-printer`, edited in the settings page). */
export interface PrinterSettings {
  host: string;
  port: number;
  paperWidth: PaperWidth;
  language: PrintLanguage;
}

export function settingsOf(values: Record<string, unknown> | null): PrinterSettings {
  const width = Number(values?.['paperWidth']);
  return {
    host: typeof values?.['host'] === 'string' ? values['host'].trim() : '',
    port: typeof values?.['port'] === 'number' ? values['port'] : 9100,
    paperWidth: width in COLUMNS ? (width as PaperWidth) : 80,
    language: values?.['language'] === 'de' ? 'de' : 'en',
  };
}

/** Raised when no printer address is set yet. */
export const NO_ADDRESS = 'no printer address set (settings: ESC/POS printer)';

/**
 * A reference driver for ESC/POS network printers (spec 13.5): an output target
 * (`output.target@1`, id `printer`, kind `printer`) for order tickets and receipts. The address,
 * port, paper width (58 or 80 mm) and the language of the printed words are global settings. The
 * bytes go to the printer's raw port (usually 9100).
 *
 * A failure (no address, not reachable, no answer within 5 s) rejects the job: `output` logs it and
 * lists it for the admins, and the order is never held up.
 *
 * `POST /api/escpos-printer/test` (admin) prints a short test page with the saved settings.
 */
const escposPrinter: ServerModule = {
  register(context) {
    const settings = context.capabilities.get<SettingsProvider>('settings@1');

    const print = async (lines: (options: PrinterSettings) => PrintLine[]): Promise<void> => {
      const options = settingsOf(await settings.get(context.id));
      if (options.host === '') throw new Error(NO_ADDRESS);
      await sendRaw(options.host, options.port, encode(lines(options)));
    };

    context.capabilities.provide<OutputTarget>('output.target@1', {
      id: 'printer',
      kind: 'printer',
      accepts: ['order-ticket', 'receipt'],
      send: (job) => print((options) => layout(job, options)),
    });

    context.routes.add({
      method: 'POST',
      path: '/test',
      access: { roles: ['admin'] },
      handler: async (_request, response) => {
        try {
          await print(testPage);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message === NO_ADDRESS)
            throw new ApiError(409, 'escpos-printer.noAddress', 'Set the printer address first.');
          context.log.warn(`test print failed: ${message}`);
          throw new ApiError(502, 'escpos-printer.failed', message);
        }
        response.status(204).end();
      },
    });
  },
};

export default escposPrinter;
