import { Component, inject } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { TILL_CLOSING, provideClientModules, type ClientModule } from '@mcrs/core-client';
import type { TillClosing } from '@mcrs/shared';
import till from './index';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const API = '/api/till/closings';

@Component({ template: '<p>reports</p>' })
class Reports {}
/** A stand-in for the reports module: only its page. */
const reports: ClientModule = {
  id: 'reports',
  routes: [{ area: 'admin', path: 'reports', loadComponent: () => Promise.resolve(Reports) }],
};

@Component({ template: '<p>cancellations</p>' })
class CancellationsPage {}
@Component({
  selector: 'mcrs-test-figures',
  template: '<b class="figures">{{ closing.id }}</b>',
})
class Figures {
  protected readonly closing = inject(TILL_CLOSING);
}
/** A stand-in for the cancellations module: its page and its figures in the slot. */
const cancellations: ClientModule = {
  id: 'cancellations',
  routes: [
    {
      area: 'admin',
      path: 'cancellations',
      loadComponent: () => Promise.resolve(CancellationsPage),
    },
  ],
  slots: [{ slot: 'till.closing.figures', component: Figures }],
};

const closing = (
  id: string,
  from: string | null,
  to: string,
  extra: Partial<TillClosing> = {},
) => ({
  id,
  from,
  to,
  closedBy: { id: '1', name: 'Anna' },
  openBills: 0,
  backup: `mcrs-${id}.db`,
  figures: {},
  ...extra,
});

async function open(modules: ClientModule[] = [till, reports]) {
  TestBed.configureTestingModule({
    providers: [provideClientModules(modules), provideHttpClient(), provideHttpClientTesting()],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/admin/till');
  const page = () => harness.routeNativeElement as HTMLElement;
  const render = async () => {
    await settle();
    harness.detectChanges();
    await harness.fixture.whenStable();
  };
  const list = async (closings: unknown[], since: string | null) => {
    http.expectOne((r) => r.method === 'GET' && r.url === API).flush({ closings, since });
    await render();
  };
  const button = (label: string) =>
    [...page().querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent!.trim() === label,
    );
  const press = async (label: string) => {
    button(label)!.click();
    await render();
  };
  const text = (selector: string) => page().querySelector(selector)?.textContent?.trim() ?? null;
  return { http, harness, page, render, list, button, press, text };
}

describe('the till page', () => {
  it('lists the closings, newest first, with their period, who closed and the backup', async () => {
    const { page, list, text } = await open();
    await list(
      [
        closing('c2', '2026-11-29T22:00:00.000Z', '2026-11-30T22:40:00.000Z', {
          openBills: 2,
          backup: null,
        }),
        closing('c1', null, '2026-11-29T22:00:00.000Z'),
      ],
      '2026-11-30T22:40:00.000Z',
    );

    const rows = [...page().querySelectorAll('.mcrs-till-closing')];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Anna');
    expect(rows[0]!.textContent).toContain('Bills that stayed open: 2');
    expect(rows[0]!.textContent).toContain('No backup');
    expect(rows[1]!.textContent).toContain('mcrs-c1.db');
    expect(rows[1]!.textContent).toContain('Until '); // the first closing has no start
    expect(text('.mcrs-till-since')).toContain(
      new Date('2026-11-30T22:40:00.000Z').toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
      }),
    );

    // Each closing links to its report: the exact period (the first one: up to a year back).
    const links = [...page().querySelectorAll<HTMLAnchorElement>('a.mcrs-till-report')];
    const query = (link: HTMLAnchorElement) => new URL(link.href, 'http://x').searchParams;
    expect(query(links[0]!).get('from')).toBe('2026-11-29T22:00:00.000Z');
    expect(query(links[0]!).get('to')).toBe('2026-11-30T22:40:00.000Z');
    const back = new Date('2026-11-29T22:00:00.000Z').getTime() - 365 * 86_400_000;
    expect(query(links[1]!).get('from')).toBe(new Date(back).toISOString());
  });

  it('has no report links without the reports module, and says when nothing was closed yet', async () => {
    const { page, list, text } = await open([till]);
    await list([], null);
    expect(page().querySelector('a.mcrs-till-report')).toBeNull();
    expect(text('.mcrs-till-since')).toBe('The till has not been closed yet.');
    expect(text('.mcrs-till-empty')).toBe('No closings yet.');
  });

  it('asks before closing, then closes and shows the new closing', async () => {
    const { http, list, press, button, page, text } = await open();
    await list([], null);

    await press('Close the till');
    expect(text('.mcrs-till-confirm')).toContain('A backup is made first');
    await press('Cancel');
    expect(page().querySelector('.mcrs-till-confirm')).toBeNull();

    await press('Close the till');
    await press('Close the till now');
    const post = http.expectOne((r) => r.method === 'POST' && r.url === API);
    expect(post.request.body).toEqual({ force: false });
    post.flush(
      { closing: closing('c1', null, '2026-11-30T22:40:00.000Z') },
      { status: 201, statusText: 'Created' },
    );
    await settle();
    await list([closing('c1', null, '2026-11-30T22:40:00.000Z')], '2026-11-30T22:40:00.000Z');

    expect(text('.mcrs-till-notice')).toBe('The till is closed. Backup: mcrs-c1.db');
    expect(page().querySelectorAll('.mcrs-till-closing')).toHaveLength(1);
    expect(button('Close the till now')).toBeUndefined();
  });

  it('names the tables with open bills and closes anyway when asked', async () => {
    const { http, list, press, text, render } = await open();
    await list([], null);

    await press('Close the till');
    await press('Close the till now');
    http
      .expectOne((r) => r.method === 'POST' && r.url === API)
      .flush(
        {
          error: {
            code: 'orders.openBills',
            message: 'The action was refused.',
            details: { count: 2, tables: ['B1', 'B2'] },
          },
        },
        { status: 409, statusText: 'Conflict' },
      );
    await render();
    expect(text('.mcrs-till-open')).toBe(
      'Bills are still open at: B1, B2. They stay open and count in the next period once they are paid.',
    );

    await press('Close the till anyway');
    const forced = http.expectOne((r) => r.method === 'POST' && r.url === API);
    expect(forced.request.body).toEqual({ force: true });
    forced.flush(
      { closing: closing('c1', null, '2026-11-30T22:40:00.000Z', { openBills: 2 }) },
      { status: 201, statusText: 'Created' },
    );
    await settle();
    await list([closing('c1', null, '2026-11-30T22:40:00.000Z', { openBills: 2 })], null);
    expect(text('.mcrs-till-notice')).toBe('The till is closed. Backup: mcrs-c1.db');
  });

  it('says why closing failed (the backup)', async () => {
    const { http, list, press, text, render } = await open();
    await list([], null);
    await press('Close the till');
    await press('Close the till now');
    http
      .expectOne((r) => r.method === 'POST' && r.url === API)
      .flush(
        { error: { code: 'till.backupFailed', message: 'disk full' } },
        { status: 502, statusText: 'Bad Gateway' },
      );
    await render();
    expect(text('.mcrs-till-error')).toBe(
      'The backup failed, so the till was not closed: disk full',
    );
  });

  it('links each closing to its cancellations, and shows what modules add, only when installed', async () => {
    const { page, list } = await open([till, reports, cancellations]);
    await list(
      [
        closing('c2', '2026-11-29T22:00:00.000Z', '2026-11-30T22:40:00.000Z'),
        closing('c1', null, '2026-11-29T22:00:00.000Z'),
      ],
      '2026-11-30T22:40:00.000Z',
    );
    const links = [...page().querySelectorAll<HTMLAnchorElement>('a.mcrs-till-cancellations')];
    expect(links).toHaveLength(2);
    expect(links[0]!.getAttribute('href')).toBe(
      '/admin/cancellations?from=2026-11-29T22:00:00.000Z&to=2026-11-30T22:40:00.000Z',
    );
    expect(links[1]!.getAttribute('href')).toBe(
      '/admin/cancellations?to=2026-11-29T22:00:00.000Z', // the first closing has no start
    );
    expect([...page().querySelectorAll('.figures')].map((e) => e.textContent)).toEqual([
      'c2',
      'c1',
    ]);
  });

  it('shows no cancellations link without the cancellations module', async () => {
    const { page, list } = await open();
    await list([closing('c1', null, '2026-11-29T22:00:00.000Z')], '2026-11-29T22:00:00.000Z');
    expect(page().querySelector('a.mcrs-till-cancellations')).toBeNull();
  });
});
