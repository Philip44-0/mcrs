import { randomUUID } from 'node:crypto';
import type { ServerModule } from '@mcrs/core-server';
import type {
  BillLine,
  CatalogProvider,
  LiveProvider,
  OutputDelivery,
  OutputJob,
  OutputJobType,
  OutputLine,
  OutputTarget,
  OutputTargetInfo,
  OutputTargetSource,
  SettingsProvider,
  TablesProvider,
} from '@mcrs/shared';
import { route, rulesOf } from './routing';

/** How many deliveries the admin page can look back on. */
export const KEEP_DELIVERIES = 100;

const admin = { roles: ['admin'] };

/**
 * The output module (spec 13.5). It listens to `orders.order.sent` (an `order-ticket`) and
 * `orders.bill.paid` or `orders.bill.noted` (a `receipt`), makes a job per target according to the routing rules (global
 * setting `rules`) and hands it to the targets (`output.target@1`, several allowed, and the lists of
 * `output.targets@1`, read anew for every job). Delivery runs
 * after the order is saved and never holds it up. Whether paying or noting prints a receipt, and how
 * many copies, are the settings `receiptOnPay`, `receiptOnNote` and `receiptCopies`. Delivery: a target that fails is logged and listed for the
 * admins, the others still get their jobs.
 *
 * Admin routes: `GET /api/output/targets` (the registered targets) and `GET /api/output/deliveries`
 * (the latest deliveries, newest first, with failures). With `live@1`, admins get `output.changed`
 * after each delivery.
 */
const output: ServerModule = {
  register(context) {
    const settings = context.capabilities.get<SettingsProvider>('settings@1');
    const tables = context.capabilities.get<TablesProvider>('tables@1');
    const catalog = context.capabilities.get<CatalogProvider>('catalog@1');
    const live = context.capabilities.tryGet<LiveProvider>('live@1');
    /** The single targets and those of the sources (several printers), as they are right now. */
    const targets = async (): Promise<OutputTarget[]> => {
      const sources = context.capabilities.getAll<OutputTargetSource>('output.targets@1');
      const listed = await Promise.all(
        sources.map((source) =>
          source.targets().catch((error: unknown): OutputTarget[] => {
            context.log.warn(`a list of targets could not be read: ${String(error)}`);
            return [];
          }),
        ),
      );
      return [...context.capabilities.getAll<OutputTarget>('output.target@1'), ...listed.flat()];
    };
    const deliveries: OutputDelivery[] = [];

    /** The lines with the names of their category and sub-category. */
    const withPaths = async (lines: readonly BillLine[]): Promise<OutputLine[]> => {
      const paths = new Map<string, string[]>();
      for (const itemId of new Set(
        lines.filter((line) => line.kind !== 'discount').map((line) => line.itemId),
      )) {
        const item = await catalog.getOrderable(itemId).catch(() => null);
        paths.set(itemId, item?.path ?? []);
      }
      return lines.map((line) => ({
        lineId: line.id,
        itemId: line.itemId,
        name: line.name,
        qty: line.qty,
        priceCents: line.priceCents,
        note: line.note,
        ...(line.kind === 'discount' ? { kind: 'discount' as const } : {}),
        path: paths.get(line.itemId) ?? [],
      }));
    };

    /** Hands a job to its target and keeps how that went for the admins. */
    const deliver = async (target: OutputTarget, job: OutputJob, lineCount: number) => {
      const delivery: OutputDelivery = {
        jobId: job.id,
        type: job.type,
        target: target.id,
        tableLabel: job.table.label,
        lineCount,
        createdAt: job.createdAt,
        status: 'sent',
      };
      try {
        await target.send(job);
      } catch (error) {
        delivery.status = 'failed';
        delivery.error = error instanceof Error ? error.message : String(error);
        context.log.warn(
          `${job.type} for table ${job.table.label} to "${target.id}" failed: ${delivery.error}`,
        );
      }
      deliveries.unshift(delivery);
      deliveries.splice(KEEP_DELIVERIES);
    };

    const dispatch = async (
      type: OutputJobType,
      base: {
        tableId: string;
        billId: string;
        orderId?: string;
        totalCents?: number;
        paidAt?: string;
        payer?: string;
      },
      billLines: readonly BillLine[],
    ): Promise<void> => {
      const available = await targets();
      if (available.length === 0) return;
      const values = await settings.get(context.id);
      let copies = 1;
      if (type === 'receipt') {
        // A bill that is paid or noted (spec 13.5): the admin may want no receipt, or several.
        const wanted = base.payer === undefined ? 'receiptOnPay' : 'receiptOnNote';
        if (values?.[wanted] === false) return;
        copies = Number(values?.['receiptCopies'] ?? 1);
        if (!Number.isInteger(copies) || copies < 1 || copies > 5) copies = 1;
      }
      const lines = await withPaths(billLines);
      const routes = route(type, lines, rulesOf(values), available);
      if (routes.length === 0) return;
      const table = await tables.getTable(base.tableId).catch(() => null);
      const createdAt = new Date().toISOString();

      // Every copy is a job of its own; the copies for one target are sent one after the other.
      await Promise.all(
        routes.map(async ({ target, lines: chosen }) => {
          for (let copy = 0; copy < copies; copy++) {
            const job: OutputJob = {
              id: randomUUID(),
              type,
              createdAt,
              table: { id: base.tableId, label: table?.label ?? base.tableId },
              billId: base.billId,
              ...(base.orderId === undefined ? {} : { orderId: base.orderId }),
              lines: chosen,
              ...(base.totalCents === undefined ? {} : { totalCents: base.totalCents }),
              ...(base.paidAt === undefined ? {} : { paidAt: base.paidAt }),
              ...(base.payer === undefined ? {} : { payer: base.payer }),
            };
            await deliver(target, job, chosen.length);
          }
        }),
      );
      live?.publish('output.changed', null, { roles: ['admin'] });
    };

    context.events.on('orders.order.sent', (order) =>
      dispatch(
        'order-ticket',
        { tableId: order.tableId, billId: order.billId, orderId: order.id },
        order.lines,
      ),
    );
    context.events.on('orders.bill.paid', (bill) =>
      dispatch(
        'receipt',
        {
          tableId: bill.tableId,
          billId: bill.id,
          totalCents: bill.totalCents,
          paidAt: bill.paidAt,
        },
        bill.lines,
      ),
    );

    context.events.on('orders.bill.noted', (bill) =>
      dispatch(
        'receipt',
        {
          tableId: bill.tableId,
          billId: bill.id,
          totalCents: bill.totalCents,
          payer: bill.name,
        },
        bill.lines,
      ),
    );

    // The report of a closing of the till (spec 13.5, 13.10). Rules for this job choose the
    // printers; without any, every target that accepts it gets it, also when other jobs have rules.
    context.events.on('till.report.requested', async (closing) => {
      const accepting = (await targets()).filter((t) => t.accepts.includes('closing-report'));
      if (accepting.length === 0) return;
      const rules = rulesOf(await settings.get(context.id)).filter(
        (rule) => rule.job === 'closing-report',
      );
      const chosen =
        rules.length === 0
          ? accepting
          : accepting.filter((t) => rules.some((rule) => rule.target === t.id));
      const createdAt = new Date().toISOString();
      await Promise.all(
        chosen.map((target) =>
          deliver(
            target,
            {
              id: randomUUID(),
              type: 'closing-report',
              createdAt,
              table: { id: '', label: `#${closing.number}` },
              billId: '',
              lines: [],
              closing,
            },
            0,
          ),
        ),
      );
      live?.publish('output.changed', null, { roles: ['admin'] });
    });

    context.routes.add({
      method: 'GET',
      path: '/targets',
      access: admin,
      handler: async (_request, response) => {
        const list: OutputTargetInfo[] = (await targets()).map((target) => ({
          id: target.id,
          kind: target.kind,
          accepts: [...target.accepts],
        }));
        response.json({ targets: list });
      },
    });

    context.routes.add({
      method: 'GET',
      path: '/deliveries',
      access: admin,
      handler: (_request, response) => void response.json({ deliveries }),
    });
  },
};

export default output;
