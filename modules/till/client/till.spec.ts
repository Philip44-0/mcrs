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

@Component({
  selector: 'mcrs-test-figures',
  template: '<b class="figures">{{ closing.id }}</b>',
})
class Figures {
  protected readonly closing = inject(TILL_CLOSING);
}
@Component({
  selector: 'mcrs-test-link',
  template: '<a class="link" href="#">{{ closing.from ?? "start" }} – {{ closing.to }}</a>',
})
class Link {
  protected readonly closing = inject(TILL_CLOSING);
}
/** A stand-in for modules that take part (reports, cancellations): figures and a link per closing. */
const period: ClientModule = {
  id: 'period',
  slots: [
    { slot: 'till.closing.figures', component: Figures },
    { slot: 'till.closing.links', component: Link },
  ],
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
  number: 1,
  openBills: 0,
  backup: `mcrs-${id}.db`,
  figures: {},
  ...extra,
});

async function open(modules: ClientModule[] = [till]) {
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
    // Without a module that takes part, the closings link nowhere and show no figures.
    expect(page().querySelector('.mcrs-till-links a')).toBeNull(); // the report downloads are its own
    expect(page().querySelector('.mcrs-till-links')!.children).toHaveLength(0);
  });

  it('says when nothing was closed yet', async () => {
    const { list, text } = await open();
    await list([], null);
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

  it('shows on every closing what other modules add to its slots, for that closing', async () => {
    const { page, list } = await open([till, period]);
    await list(
      [
        closing('c2', '2026-11-29T22:00:00.000Z', '2026-11-30T22:40:00.000Z'),
        closing('c1', null, '2026-11-29T22:00:00.000Z'),
      ],
      '2026-11-30T22:40:00.000Z',
    );

    expect([...page().querySelectorAll('.figures')].map((e) => e.textContent)).toEqual([
      'c2',
      'c1',
    ]);
    const links = [...page().querySelectorAll('.mcrs-till-closing .mcrs-till-links a.link')];
    expect(links.map((e) => e.textContent)).toEqual([
      '2026-11-29T22:00:00.000Z – 2026-11-30T22:40:00.000Z',
      'start – 2026-11-29T22:00:00.000Z', // the first closing has no start
    ]);
  });
});

describe('closing when forcing is not allowed (#248)', () => {
  it('names the open tables and offers no way around them', async () => {
    const { http, render, press, button, text } = await open();
    http
      .expectOne((r) => r.method === 'GET' && r.url === API)
      .flush({ closings: [], since: null, allowForce: false });
    await render();

    await press('Close the till');
    await press('Close the till now');
    http
      .expectOne((r) => r.method === 'POST')
      .flush(
        { error: { code: 'orders.openBills', details: { tables: ['B1'] } } },
        { status: 409, statusText: 'Conflict' },
      );
    await render();

    expect(text('.mcrs-till-open')).toContain('B1');
    expect(text('.mcrs-till-open')).not.toContain('next period');
    expect(button('Close the till anyway')).toBeUndefined();
    expect(text('.mcrs-till-not-allowed')).toContain('paid or noted');
    expect(button('Cancel')).toBeDefined();
  });
});

describe('the closing report on the till page (#230)', () => {
  const numbered = { ...closing('c1', null, '2026-11-30T22:00:00.000Z'), number: 12 };

  async function shown(autoBackup?: object) {
    const app = await open();
    app.http
      .expectOne((r) => r.method === 'GET' && r.url === API)
      .flush({ closings: [numbered], since: numbered.to, autoBackup });
    await app.render();
    return app;
  }

  it('shows the number of each closing', async () => {
    const { text } = await shown();

    expect(text('.mcrs-till-number')).toBe('Closing no. 12');
  });

  it('prints the report on request and says so', async () => {
    const { http, press, render, text } = await shown();

    await press('Print');
    const request = http.expectOne(`${API}/c1/print`);
    expect(request.request.method).toBe('POST');
    request.flush(null, { status: 202, statusText: 'Accepted' });
    await render();

    expect(text('.mcrs-till-notice')).toContain('printers');
  });

  it('offers the report as text, CSV and JSON', async () => {
    const { page } = await shown();

    const links = [...page().querySelectorAll<HTMLAnchorElement>('.mcrs-till-download a')];
    expect(links.map((a) => [a.textContent!.trim(), a.getAttribute('href')])).toEqual([
      ['Text', `${API}/c1/report?format=txt&lang=en`],
      ['CSV', `${API}/c1/report?format=csv&lang=en`],
      ['JSON', `${API}/c1/report?format=json&lang=en`],
    ]);
  });

  it('says when the last automatic backup failed, and when the last good one was', async () => {
    const { text } = await shown({
      at: '03:00',
      lastGood: '2026-11-29T02:00:00.000Z',
      lastError: 'disk full',
    });

    expect(text('.mcrs-till-auto')).toContain('03:00');
    expect(text('.mcrs-till-auto-error')).toContain('disk full');
  });

  it('says nothing about automatic backups when they are off', async () => {
    const { page } = await shown({ at: null, lastGood: null, lastError: null });

    expect(page().querySelector('.mcrs-till-auto')).toBeNull();
  });
});
