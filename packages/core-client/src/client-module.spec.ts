import { Component, InjectionToken, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  buildRoutes,
  CLIENT_MODULES,
  provideClientModules,
  type ClientModule,
} from './client-module';

@Component({ template: '<p>catalog admin</p>' })
class CatalogAdmin {}

@Component({ template: '<p>tables</p>' })
class WaiterTables {}

@Component({ template: '<p>login</p>' })
class Login {}

@Component({ template: '<p>kitchen board</p>' })
class Board {}

const catalog: ClientModule = {
  id: 'catalog',
  routes: [
    {
      area: 'admin',
      path: 'catalog',
      loadComponent: () => Promise.resolve(CatalogAdmin),
      data: { title: 'Catalog' },
    },
  ],
};
const tables: ClientModule = {
  id: 'tables',
  routes: [{ area: 'waiter', path: 'tables', loadComponent: () => Promise.resolve(WaiterTables) }],
};
const auth: ClientModule = {
  id: 'auth',
  routes: [{ area: 'public', path: 'login', loadComponent: () => Promise.resolve(Login) }],
};

describe('client modules', () => {
  it('put their routes into the areas', async () => {
    const board: ClientModule = {
      id: 'board',
      routes: [{ area: 'display', path: '', loadComponent: () => Promise.resolve(Board) }],
    };
    TestBed.configureTestingModule({
      providers: [provideClientModules([catalog, tables, auth, board])],
    });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/admin/catalog');
    expect(harness.routeNativeElement?.textContent).toContain('catalog admin');
    await harness.navigateByUrl('/waiter/tables');
    expect(harness.routeNativeElement?.textContent).toContain('tables');
    await harness.navigateByUrl('/login');
    expect(harness.routeNativeElement?.textContent).toContain('login');
    await harness.navigateByUrl('/display');
    expect(harness.routeNativeElement?.textContent).toContain('kitchen board');
  });

  it('pass data on and remember which module a route belongs to', () => {
    const routes = buildRoutes([catalog]);
    const admin = routes.find((route) => route.path === 'admin')!;

    expect(admin.children?.[0]).toMatchObject({
      path: 'catalog',
      data: { title: 'Catalog', module: 'catalog' },
    });
  });

  it('send unknown addresses to the start page', async () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([auth])] });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/does/not/exist');

    expect(TestBed.inject(Router).url).toBe('/');
    expect(harness.routeNativeElement?.textContent).toContain('MCRS is running.');
  });

  it('refuse two modules with the same route, and two modules with the same id', () => {
    const copy: ClientModule = { ...tables, id: 'tables-copy' };

    expect(() => buildRoutes([tables, copy])).toThrow(
      'route "waiter/tables" of module "tables-copy" is taken by module "tables"',
    );
    expect(() => provideClientModules([tables, tables])).toThrow(
      'client module "tables" is listed twice',
    );
  });

  it('add the providers of the modules, and list the modules', () => {
    const GREETING = new InjectionToken<string>('greeting');
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([{ id: 'hello', providers: [{ provide: GREETING, useValue: 'hi' }] }]),
      ],
    });

    expect(TestBed.inject(GREETING)).toBe('hi');
    expect(TestBed.runInInjectionContext(() => inject(CLIENT_MODULES)).map((m) => m.id)).toEqual([
      'hello',
    ]);
  });

  it('add the styles of the modules to the page, once', () => {
    TestBed.configureTestingModule({
      providers: [provideClientModules([{ id: 'theme', styles: ['.x { color: red; }'] }])],
    });
    TestBed.inject(Router); // starts the environment

    const styles = [...document.head.querySelectorAll('style[data-mcrs-module="theme"]')];
    expect(styles.map((style) => style.textContent)).toEqual(['.x { color: red; }']);
  });
});
