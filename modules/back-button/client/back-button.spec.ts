import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideClientModules, type ClientModule } from '@mcrs/core-client';
import { BackButton } from './back-button';
import backButton from './index';

@Component({ template: `<p>page</p>` })
class Page {}
const page = () => Promise.resolve(Page);

/** Pages like those of the catalog, with the parents they declare. */
const pages: ClientModule = {
  id: 'pages',
  routes: [
    { area: 'waiter', path: 'tables', loadComponent: page, data: { parent: '/waiter' } },
    { area: 'waiter', path: 't/:tableId', loadComponent: page, data: { parent: '/waiter/tables' } },
    {
      area: 'waiter',
      path: 't/:tableId/c/:categoryId',
      loadComponent: page,
      data: { parent: '/waiter/t/:tableId' },
    },
    {
      area: 'waiter',
      path: 't/:tableId/bill',
      loadComponent: page,
      data: { parent: '/waiter/t/:tableId', back: 'history' },
    },
    { area: 'admin', path: 'tables', loadComponent: page }, // no parent: the area's home
    { area: 'public', path: 'settings', loadComponent: page }, // no parent, not in an area
  ],
};

async function start(first: string) {
  TestBed.configureTestingModule({
    providers: [provideClientModules([backButton, pages]), provideLocationMocks()],
  });
  const harness = await RouterTestingHarness.create();
  TestBed.inject(Router).setUpLocationChangeListener();
  const button = TestBed.createComponent(BackButton);
  await harness.navigateByUrl(first);
  const render = async () => {
    await harness.fixture.whenStable();
    button.detectChanges();
  };
  await render();
  const element = () =>
    (button.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button');
  const url = () => TestBed.inject(Router).url;
  const tap = async () => {
    element()!.click();
    await new Promise((resolve) => setTimeout(resolve));
    await render();
  };
  return { harness, element, url, tap, render };
}

describe('the back button', () => {
  it('is not shown on start pages', async () => {
    const { element, harness, render } = await start('/waiter');
    expect(element()).toBeNull();
    await harness.navigateByUrl('/admin');
    await render();
    expect(element()).toBeNull();
  });

  it('goes to the parent page after a direct open, with the values of the address', async () => {
    const { element, tap, url } = await start('/waiter/t/t1/c/c2');
    expect(element()!.getAttribute('aria-label')).toBe('Back');

    await tap();
    expect(url()).toBe('/waiter/t/t1');
    await tap();
    expect(url()).toBe('/waiter/tables');
    await tap();
    expect(url()).toBe('/waiter');
  });

  it('goes to the parent page, not to the page before, also after a jump', async () => {
    const { harness, tap, url, render } = await start('/waiter/t/t1/c/c2');
    await harness.navigateByUrl('/waiter/t/t1'); // the "Menu" link of the path bar
    await render();
    await tap();
    expect(url()).toBe('/waiter/tables'); // not back into the category

    await harness.navigateByUrl('/waiter/t/t1/c/c2'); // a jump from the table list
    await render();
    await tap();
    expect(url()).toBe('/waiter/t/t1');
  });

  it('goes back in the history on pages that ask for it (the bill), else to their parent', async () => {
    const { harness, tap, url, render } = await start('/waiter/t/t1/c/c2');
    await harness.navigateByUrl('/waiter/t/t1/bill'); // opened from the category
    await render();
    await tap();
    expect(url()).toBe('/waiter/t/t1/c/c2');

    TestBed.resetTestingModule();
    const direct = await start('/waiter/t/t1/bill'); // opened directly: no history
    await direct.tap();
    expect(direct.url()).toBe('/waiter/t/t1');
  });

  it('never leaves the app: after the browser went back to the first page, it uses the parent', async () => {
    const { harness, tap, url, render } = await start('/waiter/t/t1');
    await harness.navigateByUrl('/waiter/t/t1/c/c2');
    TestBed.inject(Location).back(); // the browser's own back button
    await new Promise((resolve) => setTimeout(resolve));
    await render();
    expect(url()).toBe('/waiter/t/t1');

    await tap();

    expect(url()).toBe('/waiter/tables');
  });

  it('uses the home page of the area without a parent, and goes back from outside an area', async () => {
    const { harness, tap, url, render } = await start('/admin/tables');
    await tap();
    expect(url()).toBe('/admin');

    await harness.navigateByUrl('/settings');
    await render();
    await tap(); // history lies behind: back
    expect(url()).toBe('/admin');
  });

  it('is hidden outside an area when there is nowhere to go', async () => {
    const { element } = await start('/settings');
    expect(element()).toBeNull();
  });
});
