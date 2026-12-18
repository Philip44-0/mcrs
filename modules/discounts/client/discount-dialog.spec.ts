import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DIALOG_REF, provideClientModules } from '@mcrs/core-client';
import type { DiscountConfig } from '@mcrs/shared';
import discounts from './index';
import { DiscountDialog, type DiscountDialogData } from './discount-dialog';

const config: DiscountConfig = {
  mayGive: true,
  maxPercent: null,
  onlyQuickReasons: false,
  quickReasons: ['Staff', 'Helper'],
};

function render(data: Partial<DiscountDialogData> = {}) {
  const closed: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([discounts]),
      {
        provide: DIALOG_DATA,
        useValue: {
          name: 'Schnitzel',
          unitCents: 900,
          maxQty: 3,
          billCents: null,
          config,
          ...data,
        } satisfies DiscountDialogData,
      },
      {
        provide: DIALOG_REF,
        useValue: { closed: Promise.resolve(), close: (r: unknown) => closed.push(r) },
      },
    ],
  });
  const fixture = TestBed.createComponent(DiscountDialog);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement>(selector: string) => element.querySelector<T>(selector)!;
  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const type = async (selector: string, value: string) => {
    q<HTMLInputElement>(selector).value = value;
    q<HTMLInputElement>(selector).dispatchEvent(new Event('input'));
    await settle();
  };
  const click = async (selector: string, index = 0) => {
    element.querySelectorAll<HTMLElement>(selector)[index]!.click();
    await settle();
  };
  const confirm = () => q<HTMLButtonElement>('.mcrs-discount-confirm');
  return { element, closed, q, type, click, confirm, settle };
}

describe('the discount dialog (#228)', () => {
  it('asks for a percent first, shows what it comes to, and closes with it', async () => {
    const { q, type, click, confirm, closed } = render();
    expect(confirm().disabled).toBe(true); // nothing typed yet

    await click('.mcrs-discount-chip'); // Staff
    await type('.mcrs-discount-value', '50');
    expect(q('.mcrs-discount-preview').textContent).toContain('-13.50'); // of 3 pieces = 27.00
    confirm().click();

    expect(closed).toEqual([{ qty: 3, percent: 50, reason: 'Staff' }]);
  });

  it('takes an amount instead, with a point or a comma, for some pieces only', async () => {
    const { q, type, click, confirm, closed } = render();
    await click('.mcrs-discount-less'); // 2 pieces
    await click('.mcrs-discount-kind-amount');
    await type('.mcrs-discount-value', '3,5');
    await type('.mcrs-discount-reason', 'Birthday');

    expect(q('.mcrs-discount-preview').textContent).toContain('-3.50');
    confirm().click();

    expect(closed).toEqual([{ qty: 2, amountCents: 350, reason: 'Birthday' }]);
  });

  it('refuses more than the pieces cost, and what is not a number', async () => {
    const { q, type, click, confirm } = render({ maxQty: 1 });
    await click('.mcrs-discount-kind-amount');
    await click('.mcrs-discount-chip');

    await type('.mcrs-discount-value', '9.01');
    expect(confirm().disabled).toBe(true);
    expect(q('.mcrs-discount-error')).not.toBeNull();
    await type('.mcrs-discount-value', 'abc');
    expect(confirm().disabled).toBe(true);
    await type('.mcrs-discount-value', '9');
    expect(confirm().disabled).toBe(false);
    await click('.mcrs-discount-kind-percent');
    await type('.mcrs-discount-value', '101');
    expect(confirm().disabled).toBe(true);
  });

  it('never takes a negative number, zero, more than 100 percent, or parts of a percent (#228)', async () => {
    const { type, click, confirm } = render({ maxQty: 1 });
    await click('.mcrs-discount-chip');

    for (const text of ['-6', '+6', '0', '101', '1000', '2.5', '6%', '- 6']) {
      await type('.mcrs-discount-value', text);
      expect(confirm().disabled, `percent "${text}"`).toBe(true);
    }
    await type('.mcrs-discount-value', '100');
    expect(confirm().disabled).toBe(false);
    await type('.mcrs-discount-value', '1');
    expect(confirm().disabled).toBe(false);
  });

  it('takes an amount as a total in money, never negative or zero or more than it costs (#228)', async () => {
    const { type, click, confirm, closed } = render({ maxQty: 1 });
    await click('.mcrs-discount-chip');
    await click('.mcrs-discount-kind-amount');

    for (const text of ['-6', '-0.50', '0', '0.00', '9.01', '10', '1.234', 'abc']) {
      await type('.mcrs-discount-value', text);
      expect(confirm().disabled, `amount "${text}"`).toBe(true);
    }
    await type('.mcrs-discount-value', '6');
    expect(confirm().disabled).toBe(false);
    confirm().click();

    expect(closed).toEqual([{ qty: 1, amountCents: 600, reason: 'Staff' }]);
  });

  it('stays within the limit for waiters, also for an amount', async () => {
    const { type, click, confirm, q } = render({
      maxQty: 1,
      config: { ...config, maxPercent: 50 },
    });
    await click('.mcrs-discount-chip');

    await type('.mcrs-discount-value', '51');
    expect(confirm().disabled).toBe(true);
    expect(q('.mcrs-discount-error').textContent).toContain('50');
    await type('.mcrs-discount-value', '50');
    expect(confirm().disabled).toBe(false);
    await click('.mcrs-discount-kind-amount');
    await type('.mcrs-discount-value', '4.51');
    expect(confirm().disabled).toBe(true);
    await type('.mcrs-discount-value', '4.5');
    expect(confirm().disabled).toBe(false);
  });

  it('offers only the quick reasons when the admin says so', async () => {
    const { element, type, click, confirm } = render({
      maxQty: 1,
      config: { ...config, onlyQuickReasons: true },
    });

    expect(element.querySelector('.mcrs-discount-reason')).toBeNull(); // no free text
    await type('.mcrs-discount-value', '10');
    expect(confirm().disabled).toBe(true); // a reason has to be chosen
    await click('.mcrs-discount-chip', 1);
    expect(confirm().disabled).toBe(false);
  });

  it('takes a percent of the bill, with no pieces to choose', async () => {
    const { element, q, type, click, confirm, closed } = render({
      name: 'B1',
      unitCents: null,
      maxQty: 1,
      billCents: 3050,
    });

    expect(element.querySelector('.mcrs-discount-count')).toBeNull();
    await click('.mcrs-discount-chip');
    await type('.mcrs-discount-value', '10');
    expect(q('.mcrs-discount-preview').textContent).toContain('-3.05');
    expect(q('.mcrs-discount-preview').textContent).toContain('27.45');
    confirm().click();

    expect(closed).toEqual([{ percent: 10, reason: 'Staff' }]);
  });

  it('chooses a quick reason again to take it back, and trims what is typed', async () => {
    const { q, type, click, confirm, closed } = render({ maxQty: 1 });
    await click('.mcrs-discount-chip');
    await click('.mcrs-discount-chip'); // again: not chosen any more
    expect(q<HTMLInputElement>('.mcrs-discount-reason').value).toBe('');

    await type('.mcrs-discount-reason', '  Helper of the day  ');
    await type('.mcrs-discount-value', '10');
    confirm().click();

    expect(closed).toEqual([{ qty: 1, percent: 10, reason: 'Helper of the day' }]);
  });
});
