import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  type BaseRecord,
  type CollectionDef,
  type KitchenTicket,
  type LiveProvider,
  type OutputTarget,
  type StorageProvider,
} from '@mcrs/shared';

/**
 * The open tickets. A ticket that is done is deleted for good (`purge`), so the collection only ever
 * holds the tickets on the screen.
 */
export const TICKETS: CollectionDef = {
  name: 'kitchen-display_tickets',
  schemaVersion: 2, // 2: movedFrom (the storage adds the empty column)
  migrations: { 2: async () => {} },
  fields: {
    tableId: 'string',
    tableLabel: 'string',
    movedFrom: 'string',
    orderId: 'string',
    lines: 'json',
    sentAt: 'datetime',
  },
};

interface TicketRecord extends BaseRecord {
  tableId: string;
  tableLabel: string;
  movedFrom?: string | null;
  orderId: string | null;
  lines: KitchenTicket['lines'];
  sentAt: string;
}

const view = (record: TicketRecord): KitchenTicket => ({
  id: record.id,
  table: { id: record.tableId, label: record.tableLabel },
  ...(record.movedFrom ? { movedFrom: record.movedFrom } : {}),
  orderId: record.orderId ?? null,
  lines: record.lines,
  createdAt: record.sentAt,
});

/** Who may see the display and mark tickets done. */
const screens = { roles: ['display', 'admin'] };

/**
 * The kitchen display (spec 13.5): an output target (`output.target@1`, id `kitchen-display`, order
 * tickets only) that keeps the tickets it gets and shows them on `/display`, a page for the role
 * `display` (a wall screen). Routing rules of `output` decide which lines it gets, for example only
 * "Food".
 *
 * - `GET /api/kitchen-display/tickets`: the open tickets, oldest first.
 * - `POST /api/kitchen-display/tickets/:id/done`: the ticket is done and leaves the screen.
 *
 * With `live@1` every change is pushed as `kitchen-display.changed` to the roles `display` and
 * `admin`, so the screen updates by itself. When the till is closed (event `till.closed`, spec
 * 13.10), all tickets leave the screen. Cancelled pieces (event `orders.order.cancelled`) are marked
 * on their ticket.
 */
const kitchenDisplay: ServerModule = {
  /**
   * Up to version 1.1.0 a ticket that was done was only removed (soft delete) and stayed in the
   * collection for ever. Those are deleted now, all in one transaction; afterwards this reads only
   * the open tickets.
   */
  async start(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const tickets = storage.collection<TicketRecord>(TICKETS.name);
    const removed = (await tickets.list({ includeDeleted: true })).filter(
      (ticket) => ticket.deletedAt !== null,
    );
    if (removed.length === 0) return;
    await storage.transaction(async (tx) => {
      for (const ticket of removed) await tickets.purge(ticket.id, { tx });
    });
    context.log.info(`deleted ${removed.length} tickets that were done before`);
  },

  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const live = context.capabilities.tryGet<LiveProvider>('live@1');
    await storage.defineCollection(TICKETS);
    const tickets = () => storage.collection<TicketRecord>(TICKETS.name);
    const changed = () => live?.publish('kitchen-display.changed', null, screens);

    context.capabilities.provide<OutputTarget>('output.target@1', {
      id: 'kitchen-display',
      kind: 'display',
      accepts: ['order-ticket'],
      send: async (job) => {
        await tickets().insert({
          tableId: job.table.id,
          tableLabel: job.table.label,
          orderId: job.orderId ?? null,
          lines: job.lines.map((line) => ({
            lineId: line.lineId,
            name: line.name,
            qty: line.qty,
            note: line.note,
          })),
          sentAt: job.createdAt,
        });
        changed();
      },
    });

    // Cancelled pieces stay on their ticket, crossed out (spec 13.5a). A ticket that is done is gone
    // and stays gone.
    context.events.on('orders.order.cancelled', async (cancelled) => {
      const gone = new Map(cancelled.lines.map((line) => [line.lineId, line.qty]));
      const orderIds = [...new Set(cancelled.lines.map((line) => line.orderId))];
      const marked = await storage.transaction(async (tx) => {
        let any = false;
        const found = await tickets().list({ where: { orderId: { in: orderIds } } }, { tx });
        for (const ticket of found) {
          if (!ticket.lines.some((line) => gone.has(line.lineId ?? ''))) continue;
          const lines = ticket.lines.map((line) => {
            const qty = gone.get(line.lineId ?? '');
            return qty === undefined ? line : { ...line, cancelled: (line.cancelled ?? 0) + qty };
          });
          await tickets().update(ticket.id, { lines }, { tx });
          any = true;
        }
        return any;
      });
      if (marked) changed();
    });

    // The bill moved to another table (spec 13.3, step 8): its open tickets show the new table.
    context.events.on('orders.bill.moved', async (moved) => {
      const changedAny = await storage.transaction(async (tx) => {
        const found = await tickets().list({ where: { orderId: { in: moved.orderIds } } }, { tx });
        for (const ticket of found)
          await tickets().update(
            ticket.id,
            {
              tableId: moved.toTable.id,
              tableLabel: moved.toTable.label,
              movedFrom: moved.fromTable.label,
            },
            { tx },
          );
        return found.length > 0;
      });
      if (changedAny) changed();
    });

    context.events.on('till.closed', async () => {
      await storage.transaction(async (tx) => {
        for (const ticket of await tickets().list({}, { tx }))
          await tickets().purge(ticket.id, { tx });
      });
      changed();
    });

    context.routes.add({
      method: 'GET',
      path: '/tickets',
      access: screens,
      handler: async (_request, response) => {
        const open = await tickets().list({ orderBy: [['sentAt', 'asc']] });
        response.json({ tickets: open.map(view) });
      },
    });

    context.routes.add({
      method: 'POST',
      path: '/tickets/:id/done',
      access: screens,
      handler: async (request, response) => {
        const id = String(request.params.id);
        // In one transaction, so of two screens marking the same ticket done one gets 404.
        const done = await storage.transaction(async (tx) => {
          if ((await tickets().get(id, { tx })) === null) return false;
          await tickets().purge(id, { tx });
          return true;
        });
        if (!done)
          throw new ApiError(404, 'kitchen-display.notFound', 'There is no such open ticket.');
        changed();
        response.status(204).end();
      },
    });
  },
};

export default kitchenDisplay;
