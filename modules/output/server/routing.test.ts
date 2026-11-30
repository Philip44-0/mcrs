import { describe, expect, it } from 'vitest';
import type { OutputLine, OutputRule, OutputTarget } from '@mcrs/shared';
import { route, rulesOf } from './routing';

const line = (name: string, path: string[]): OutputLine => ({
  itemId: name,
  name,
  qty: 1,
  priceCents: 100,
  note: null,
  path,
});
const beer = line('Beer', ['Drinks', 'Beer']);
const cola = line('Cola', ['Drinks', 'Soft drinks']);
const soup = line('Soup', ['Food', 'Starters']);
const lines = [beer, cola, soup];

const target = (id: string, accepts: OutputTarget['accepts'] = ['order-ticket', 'receipt']) =>
  ({ id, kind: 'printer', accepts, send: async () => {} }) as OutputTarget;
const bar = target('bar');
const kitchen = target('kitchen', ['order-ticket']);
const till = target('till', ['receipt']);

const names = (routes: ReturnType<typeof route>) =>
  Object.fromEntries(routes.map((r) => [r.target.id, r.lines.map((l) => l.name)]));

describe('routing jobs to targets', () => {
  it('sends everything to every target that accepts it while there are no rules', () => {
    expect(names(route('order-ticket', lines, [], [bar, kitchen, till]))).toEqual({
      bar: ['Beer', 'Cola', 'Soup'],
      kitchen: ['Beer', 'Cola', 'Soup'],
    });
    expect(names(route('receipt', lines, [], [bar, kitchen, till]))).toEqual({
      bar: ['Beer', 'Cola', 'Soup'],
      till: ['Beer', 'Cola', 'Soup'],
    });
  });

  it('splits an order by category: drinks to the bar, everything else as the rules say', () => {
    const rules: OutputRule[] = [
      { target: 'bar', job: 'order-ticket', category: 'drinks' },
      { target: 'kitchen', job: 'order-ticket', category: 'Food' },
      { target: 'till', job: 'receipt' },
    ];
    expect(names(route('order-ticket', lines, rules, [bar, kitchen, till]))).toEqual({
      bar: ['Beer', 'Cola'],
      kitchen: ['Soup'],
    });
    expect(names(route('receipt', lines, rules, [bar, kitchen, till]))).toEqual({
      till: ['Beer', 'Cola', 'Soup'],
    });
  });

  it('matches sub-categories, and a rule without category sends every line', () => {
    const rules: OutputRule[] = [
      { target: 'bar', job: 'order-ticket', category: 'Soft drinks' },
      { target: 'kitchen', job: 'order-ticket' },
    ];
    expect(names(route('order-ticket', lines, rules, [bar, kitchen]))).toEqual({
      bar: ['Cola'],
      kitchen: ['Beer', 'Cola', 'Soup'],
    });
  });

  it('gives nothing to a target without matching lines, or one that does not accept the job', () => {
    const rules: OutputRule[] = [
      { target: 'bar', job: 'order-ticket', category: 'Desserts' },
      { target: 'kitchen', job: 'receipt' },
    ];
    expect(route('order-ticket', lines, rules, [bar, kitchen])).toEqual([]);
    expect(route('receipt', lines, rules, [bar, kitchen])).toEqual([]);
  });

  it('reads only well-formed rules from the settings', () => {
    expect(
      rulesOf({
        rules: [
          { target: 'bar', job: 'order-ticket', category: 'Drinks' },
          { target: 'till', job: 'receipt' },
          { target: 'x', job: 'other' },
          { job: 'receipt' },
          'nonsense',
        ],
      }),
    ).toEqual([
      { target: 'bar', job: 'order-ticket', category: 'Drinks' },
      { target: 'till', job: 'receipt' },
    ]);
    expect(rulesOf(null)).toEqual([]);
    expect(rulesOf({})).toEqual([]);
  });
});
