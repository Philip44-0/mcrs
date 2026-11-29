import { TestBed } from '@angular/core/testing';
import { DRAFTS_KEY, DraftService, MAX_NOTE, cleanNote, lineKey } from './draft.service';

const cola = { id: 'i1', name: 'Cola', priceCents: 350 };
const water = { id: 'i2', name: 'Water', priceCents: 200 };

function service(): DraftService {
  TestBed.configureTestingModule({ providers: [DraftService] });
  return TestBed.inject(DraftService);
}

describe('the draft bill', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('holds the lines per table; the same item again raises its quantity', () => {
    const draft = service();

    draft.add('t1', cola);
    draft.add('t1', water);
    draft.add('t1', cola);
    draft.add('t2', water);

    expect(draft.lines('t1')).toEqual([
      { itemId: 'i1', name: 'Cola', priceCents: 350, qty: 2 },
      { itemId: 'i2', name: 'Water', priceCents: 200, qty: 1 },
    ]);
    expect(draft.lines('t2')).toEqual([{ itemId: 'i2', name: 'Water', priceCents: 200, qty: 1 }]);
    expect(draft.quantity('t1', 'i1')).toBe(2);
    expect(draft.quantity('t1', 'nope')).toBe(0);
    expect(draft.count('t1')).toBe(3);
    expect(draft.totalCents('t1')).toBe(900);
  });

  it('is mirrored to local storage and restored on load', () => {
    service().add('t1', cola);
    expect(JSON.parse(localStorage.getItem(DRAFTS_KEY)!)).toEqual({
      t1: [{ itemId: 'i1', name: 'Cola', priceCents: 350, qty: 1 }],
    });

    TestBed.resetTestingModule(); // as after a page refresh
    const again = service();

    expect(again.lines('t1')).toEqual([{ itemId: 'i1', name: 'Cola', priceCents: 350, qty: 1 }]);
  });

  it('removes a table from storage when its draft is cleared', () => {
    const draft = service();
    draft.add('t1', cola);
    draft.add('t2', water);

    draft.clear('t1');
    expect(Object.keys(JSON.parse(localStorage.getItem(DRAFTS_KEY)!))).toEqual(['t2']);
    draft.clear('t2');
    expect(localStorage.getItem(DRAFTS_KEY)).toBeNull();
  });

  it('ignores damaged storage instead of breaking', () => {
    localStorage.setItem(DRAFTS_KEY, '{"t1":[{"itemId":"i1","qty":"many"}],"t2":"x"}');
    expect(service().lines('t1')).toEqual([]);

    TestBed.resetTestingModule();
    localStorage.setItem(DRAFTS_KEY, 'not json');
    expect(service().lines('t1')).toEqual([]);
  });

  it('follows changes made in another tab', () => {
    const draft = service();
    const value = JSON.stringify({
      t1: [{ itemId: 'i2', name: 'Water', priceCents: 200, qty: 4 }],
    });

    window.dispatchEvent(new StorageEvent('storage', { key: DRAFTS_KEY, newValue: value }));

    expect(draft.quantity('t1', 'i2')).toBe(4);
  });

  it('keeps notes per line: the same note joins, an empty note removes it', () => {
    const draft = service();
    draft.add('t1', cola);
    draft.add('t1', cola);
    const plain = lineKey({ itemId: 'i1' });

    draft.setNote('t1', plain, 'no ice', true);
    draft.setNote('t1', plain, 'no ice'); // the other piece gets the same note: one line again
    expect(draft.lines('t1')).toEqual([
      { itemId: 'i1', name: 'Cola', priceCents: 350, qty: 2, note: 'no ice' },
    ]);

    draft.setNote('t1', lineKey({ itemId: 'i1', note: 'no ice' }), '   ');
    expect(draft.lines('t1')).toEqual([{ itemId: 'i1', name: 'Cola', priceCents: 350, qty: 2 }]);
  });

  it('changes the quantity of one line only', () => {
    const draft = service();
    draft.add('t1', cola);
    draft.add('t1', cola);
    draft.setNote('t1', lineKey({ itemId: 'i1' }), 'warm', true);

    draft.change('t1', lineKey({ itemId: 'i1', note: 'warm' }), -1);

    expect(draft.lines('t1')).toEqual([{ itemId: 'i1', name: 'Cola', priceCents: 350, qty: 1 }]);
  });

  it('trims notes and cuts them at the maximum length', () => {
    expect(cleanNote('  no onions ')).toBe('no onions');
    expect(cleanNote('')).toBeUndefined();
    expect(cleanNote(null)).toBeUndefined();
    expect([...cleanNote('x'.repeat(MAX_NOTE + 50))!]).toHaveLength(MAX_NOTE);
  });
});
