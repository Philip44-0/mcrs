import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, type CanActivateFn } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AREA_ACCESS, type AreaAccess } from './areas';
import { provideClientModules, type ClientModule } from './client-module';

@Component({ selector: 'test-menu-entry', template: '<a>Catalog</a>' })
class CatalogEntry {}

@Component({ template: '<p>catalog page</p>' })
class CatalogPage {}

@Component({ template: '<p>login page</p>' })
class LoginPage {}

const catalog: ClientModule = {
  id: 'catalog',
  routes: [{ area: 'admin', path: 'catalog', loadComponent: () => Promise.resolve(CatalogPage) }],
  slots: [{ slot: 'area.menu.admin', component: CatalogEntry }],
};

/** An auth stand-in: the area guard sends everybody who is not "allowed" to /login. */
function access(area: 'admin' | 'waiter', allowed: () => boolean): AreaAccess {
  const canActivate: CanActivateFn = () => allowed() || inject(Router).parseUrl('/login');
  return { area, canActivate };
}

async function start(modules: ClientModule[], areaAccess: AreaAccess[] = []) {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([
        ...modules,
        {
          id: 'auth-standin',
          routes: [
            { area: 'public', path: 'login', loadComponent: () => Promise.resolve(LoginPage) },
          ],
          providers: areaAccess.map((entry) => ({
            provide: AREA_ACCESS,
            useValue: entry,
            multi: true,
          })),
        },
      ]),
    ],
  });
  const harness = await RouterTestingHarness.create();
  return { harness, url: () => TestBed.inject(Router).url };
}

describe('areas', () => {
  it('have a home page that lists the entries of their menu slot', async () => {
    const { harness } = await start([catalog]);

    await harness.navigateByUrl('/admin');

    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Admin');
    expect(
      harness.routeNativeElement?.querySelector('mcrs-slot[name="area.menu.admin"]')?.textContent,
    ).toContain('Catalog');
    expect(harness.routeNativeElement?.textContent).not.toContain('Nothing here yet');
  });

  it('say so when no installed module has a page there yet', async () => {
    const { harness } = await start([]);

    await harness.navigateByUrl('/waiter');

    expect(harness.routeNativeElement?.textContent).toContain('Nothing here yet');
  });

  it('send unknown addresses inside an area to the area home', async () => {
    const { harness, url } = await start([]);

    await harness.navigateByUrl('/waiter/tables');

    expect(url()).toBe('/waiter');
  });

  it('are open when no module guards them (the server still checks every request)', async () => {
    const { harness } = await start([catalog]);

    await harness.navigateByUrl('/admin/catalog');

    expect(harness.routeNativeElement?.textContent).toContain('catalog page');
  });

  it('run the guards that modules contribute, for the area and all of its pages', async () => {
    let admin = false;
    const { harness, url } = await start([catalog], [access('admin', () => admin)]);

    await harness.navigateByUrl('/admin/catalog');
    expect(url()).toBe('/login');
    await harness.navigateByUrl('/admin');
    expect(url()).toBe('/login');
    await harness.navigateByUrl('/waiter'); // only admin is guarded here
    expect(url()).toBe('/waiter');

    admin = true;
    await harness.navigateByUrl('/admin/catalog');
    expect(url()).toBe('/admin/catalog');
  });

  it('let a module guard one of its own routes', async () => {
    const guarded: ClientModule = {
      id: 'secret',
      routes: [
        {
          area: 'public',
          path: 'secret',
          loadComponent: () => Promise.resolve(CatalogPage),
          canActivate: [() => inject(Router).parseUrl('/login')],
        },
      ],
    };
    const { harness, url } = await start([guarded]);

    await harness.navigateByUrl('/secret');

    expect(url()).toBe('/login');
  });
});
