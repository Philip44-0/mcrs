import {
  ApiError,
  createId,
  type FeaturesProvider,
  type Orderable,
  type TableInfo,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table = (id: string, label: string): TableInfo => ({
  id,
  label,
  active: true,
  sortOrder: 0,
  rev: 1,
});
const cola: Orderable = {
  id: 'cola',
  name: 'Cola',
  priceCents: 350,
  available: true,
  path: ['Drinks', 'Soft'],
};

/** `features@1` as the settings module gives it, with these features switched off. */
const features = (off: string[]): FeaturesProvider => ({
  allowed: async (id) => !off.includes(id),
  require: async (id) => {
    if (off.includes(id))
      throw new ApiError(403, 'features.off', 'This function is switched off.', { feature: id });
  },
});

async function start(off: string[], withFeatures = true) {
  const app = await startOrders(
    [table('t1', 'B1'), table('t2', 'B2')],
    createMemoryStorage(),
    [cola],
    withFeatures ? { 'features@1': features(off) } : {},
  );
  const sent = (
    await app.call('POST', '/bills/t1/orders', 'waiter', {
      id: createId(),
      lines: [{ itemId: 'cola', qty: 2 }],
    })
  ).body.order as { billId: string };
  const lineId = (await app.call('GET', '/bills/t1', 'waiter')).body.bill.lines[0].id as string;
  const post = (path: string, body: unknown) =>
    app.call('POST', `/bills/${sent.billId}/${path}`, 'waiter', body);
  return { ...app, billId: sent.billId, lineId, post };
}

describe('switched-off features are refused by the server too (#233)', () => {
  it('refuses moving a bill, also in part, and changes nothing', async () => {
    const { post, lineId, call } = await start(['orders.move']);

    for (const body of [{ tableId: 't2' }, { tableId: 't2', lines: [{ lineId, qty: 1 }] }]) {
      const answer = await post('move', body);
      expect(answer.status).toBe(403);
      expect(answer.body.error).toMatchObject({
        code: 'features.off',
        details: { feature: 'orders.move' },
      });
    }
    expect((await call('GET', '/bills/t2', 'waiter')).body.bill).toBeNull();
    expect((await call('GET', '/bills/t1', 'waiter')).body.bill.lines).toHaveLength(1);
  });

  it('refuses paying and noting a part, but not the whole bill', async () => {
    const { post, lineId } = await start(['orders.payPart', 'orders.notePart']);
    const part = { lines: [{ lineId, qty: 1 }] };

    expect((await post('pay', part)).body.error.details).toEqual({ feature: 'orders.payPart' });
    expect((await post('note', { name: 'Anna', ...part })).body.error.details).toEqual({
      feature: 'orders.notePart',
    });
    expect((await post('note', { name: 'Anna' })).status).toBe(200); // the whole bill still works
  });

  it('lets everything through while nothing is switched off, and without the features module', async () => {
    for (const app of [await start([]), await start(['orders.move'], false)]) {
      expect((await app.post('move', { tableId: 't2' })).status).toBe(200);
    }
  });

  it('refuses noting a bill when orders.note is off, but not paying it (#240)', async () => {
    const { post, call } = await start(['orders.note']);

    const noted = await post('note', { name: 'Anna' });

    expect(noted.status).toBe(403);
    expect(noted.body.error).toMatchObject({
      code: 'features.off',
      details: { feature: 'orders.note' },
    });
    expect((await call('GET', '/bills/t1', 'waiter')).body.bill).not.toBeNull();
    expect((await post('pay', {})).status).toBe(200);
  });

  it('stores no tip when orders.payAmounts is off, also when one is sent (#240)', async () => {
    for (const [off, tip] of [
      [['orders.payAmounts'], 0],
      [[], 50],
    ] as const) {
      const { post } = await start([...off]);

      const paid = await post('pay', { tipCents: 50 });

      expect(paid.status).toBe(200);
      expect(paid.body.bill.tipCents ?? 0).toBe(tip);
    }
  });

  it('only refuses the feature that is switched off', async () => {
    const { post, lineId } = await start(['orders.payPart']);

    expect((await post('move', { tableId: 't2', lines: [{ lineId, qty: 1 }] })).status).toBe(200);
  });
});
