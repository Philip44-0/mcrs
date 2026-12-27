import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  REPORT_MAX_DAYS,
  Reject,
  type AuthProvider,
  type CatalogProvider,
  type ClosingFiguresProvider,
  type ClosingRevenue,
  type OrdersProvider,
  type Report,
} from '@mcrs/shared';
import { buildReport, toCsv } from './report';

const admin = { roles: ['admin'] };
const DAY_MS = 86_400_000;

interface Query {
  from: string;
  to: string;
  timeZone: string;
}

function invalid(message: string): ApiError {
  return new ApiError(400, 'reports.invalidRange', message);
}

/** `from`, `to` (ISO 8601, to exclusive) and `tz` (an IANA time zone, default UTC). */
export function parseQuery(query: Record<string, unknown>): Query {
  const from = typeof query['from'] === 'string' ? query['from'] : '';
  const to = typeof query['to'] === 'string' ? query['to'] : '';
  const timeZone = typeof query['tz'] === 'string' && query['tz'] !== '' ? query['tz'] : 'UTC';
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (Number.isNaN(start) || Number.isNaN(end)) throw invalid('from and to have to be dates.');
  if (end <= start) throw invalid('to has to be after from.');
  if (end - start > (REPORT_MAX_DAYS + 1) * DAY_MS)
    throw invalid(`A report covers at most ${REPORT_MAX_DAYS} days.`);
  try {
    new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    throw invalid('Unknown time zone.');
  }
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString(), timeZone };
}

/**
 * Reports (spec 13.6): what was sold, from the paid bills of `orders@1` only (it never reads the
 * orders collections). Revenue and pieces per day, item, category, waiter and table. Admins only.
 *
 * - `GET /api/reports/summary?from&to&tz` → `{ report }`
 * - `GET /api/reports/export?from&to&tz&format=json|csv` → the report as a file
 *
 * Categories come from `catalog@1`, waiter names from `auth@1` (`findUser`). Removing the module
 * changes nothing else.
 */
const reports: ServerModule = {
  register(context) {
    // What the configSchema cannot say (spec 13.6): the zone has to be one the platform knows.
    context.hooks.guard('settings.values.saving', ({ moduleId, values }) => {
      const zone = values['timeZone'];
      if (moduleId !== 'reports' || typeof zone !== 'string' || zone === '') return;
      try {
        new Intl.DateTimeFormat('en', { timeZone: zone });
      } catch {
        throw new Reject('reports.timeZone.invalid', { zone }, 'Unknown time zone.');
      }
    });
    const orders = context.capabilities.get<OrdersProvider>('orders@1');
    const catalog = context.capabilities.get<CatalogProvider>('catalog@1');
    const auth = context.capabilities.get<AuthProvider>('auth@1');

    const report = async (query: Query): Promise<Report> => {
      const range = { from: query.from, to: query.to };
      const bills = await orders.listPaidBills(range);
      const noted = await orders.listNotedBills(range);
      const itemIds = new Set(bills.flatMap((bill) => bill.lines.map((line) => line.itemId)));
      const userIds = new Set(
        bills.flatMap((bill) => [
          ...bill.lines.map((line) => line.sentBy),
          ...(bill.tipCents ? [bill.paidBy] : []),
        ]),
      );
      const categories = new Map<string, string | null>();
      for (const itemId of itemIds) {
        const item = await catalog.getOrderable(itemId).catch(() => null);
        categories.set(itemId, item?.path[0] ?? null);
      }
      const names = new Map<string, string | null>();
      for (const userId of userIds) {
        const user = await auth.findUser?.(userId).catch(() => null);
        names.set(userId, user?.displayName ?? null);
      }
      const options = {
        ...query,
        categoryOf: (itemId: string) => categories.get(itemId) ?? null,
        userName: (userId: string) => names.get(userId) ?? null,
      };
      return buildReport(bills, options, noted);
    };

    // The figures of a closing of the till (spec 13.10): the sales of its period as they are then.
    context.capabilities.provide<ClosingFiguresProvider>('till.figures@1', {
      id: 'reports',
      async figures({ from, to }): Promise<ClosingRevenue> {
        const range = { from: from ?? new Date(0).toISOString(), to };
        const sales = await report({ ...range, timeZone: 'UTC' });
        const taken = new Map<string, number>();
        for (const bill of await orders.listPaidBills(range))
          taken.set(bill.paidBy, (taken.get(bill.paidBy) ?? 0) + bill.totalCents);
        const takers = await Promise.all(
          [...taken].map(async ([id, cents]) => ({
            name: (await auth.findUser?.(id).catch(() => null))?.displayName ?? null,
            cents,
          })),
        );
        return {
          bills: sales.bills,
          pieces: sales.pieces,
          revenueCents: sales.revenueCents,
          categories: sales.categories.map((row) => ({ name: row.name, cents: row.revenueCents })),
          takers: takers.sort((a, b) => b.cents - a.cents),
          tips: {
            totalCents: sales.tips.totalCents,
            waiters: sales.tips.waiters.map((row) => ({ name: row.name, cents: row.tipCents })),
          },
          notedCents: sales.noted.reduce((sum, row) => sum + row.totalCents, 0),
        };
      },
    });

    context.routes.add({
      method: 'GET',
      path: '/summary',
      access: admin,
      handler: async (request, response) => {
        response.json({ report: await report(parseQuery(request.query)) });
      },
    });

    context.routes.add({
      method: 'GET',
      path: '/export',
      access: admin,
      handler: async (request, response) => {
        const format = request.query['format'] === 'csv' ? 'csv' : 'json';
        const query = parseQuery(request.query);
        const result = await report(query);
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: query.timeZone }).format(
          new Date(query.from),
        );
        const name = `mcrs-report-${day}.${format}`;
        if (format === 'csv')
          response.attachment(name).type('text/csv; charset=utf-8').send(toCsv(result));
        else
          response
            .attachment(name)
            .type('application/json')
            .send(JSON.stringify(result, null, 2));
      },
    });
  },
};

export default reports;
