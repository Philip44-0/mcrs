import { DOCUMENT } from '@angular/common';
import {
  InjectionToken,
  inject,
  makeEnvironmentProviders,
  provideAppInitializer,
  provideEnvironmentInitializer,
  type EnvironmentProviders,
  type Provider,
} from '@angular/core';
import { provideRouter, type CanActivateFn, type Routes } from '@angular/router';
import type { ModuleVersion } from '@mcrs/shared';
import coreEn from '../i18n/en.json';
import { provideTranslations } from './translate';
import { AreaHome, areaGuard, type GuardedArea } from './areas';
import { HandshakeService } from './handshake';
import { PersonalSettings } from './personal-settings';
import { slotToken, type SlotContribution, type SlotEntry } from './slots';
import { StartPage } from './start-page';

/** The router areas: `/…` for everybody, `/admin/…`, `/waiter/…` and `/display/…` (wall screens). */
export type RouteArea = 'public' | 'admin' | 'waiter' | 'display';

export interface ClientRoute {
  area: RouteArea;
  /** Relative to the area, for example `catalog` (becomes `/admin/catalog`) or `catalog/:id`. */
  path: string;
  loadComponent: () => Promise<unknown>;
  data?: Record<string, unknown>;
  /** Guards of this route, in addition to the guards of its area (see `AREA_ACCESS`). */
  canActivate?: CanActivateFn[];
}

/** The client part of a module (spec 11.1). Everything except the id is optional. */
export interface ClientModule {
  id: string;
  routes?: ClientRoute[];
  slots?: SlotContribution[];
  /** Providers, also environment providers such as `provideAppInitializer()`. */
  providers?: Array<Provider | EnvironmentProviders>;
  /** CSS that is added to the page. Scope it with `[data-mcrs-module="<id>"]`. */
  styles?: string[];
}

/** The installed client modules, in the order of `mcrs.config.json`. */
export const CLIENT_MODULES = new InjectionToken<readonly ClientModule[]>('mcrs client modules');

const AREA_PATH: Record<RouteArea, string> = {
  public: '',
  admin: 'admin',
  waiter: 'waiter',
  display: 'display',
};

/**
 * The routes of the app: one parent route per area with the modules' routes as children, a start
 * page at `/` when no module provides one, and a fallback to `/` for unknown addresses. `/admin`,
 * `/waiter` and `/display` are guarded by the `AREA_ACCESS` the modules contribute, have a home page listing their
 * menu slot, and send unknown addresses to it. Every route gets `data.module`, the id of its module.
 * Two modules with the same route are refused.
 */
export function buildRoutes(modules: readonly ClientModule[]): Routes {
  const children: Record<RouteArea, Routes> = { public: [], admin: [], waiter: [], display: [] };
  const owners = new Map<string, string>();

  for (const module of modules) {
    for (const route of module.routes ?? []) {
      const key = `${AREA_PATH[route.area] === '' ? '' : `${AREA_PATH[route.area]}/`}${route.path}`;
      const owner = owners.get(key);
      if (owner !== undefined)
        throw new Error(`route "${key}" of module "${module.id}" is taken by module "${owner}"`);
      owners.set(key, module.id);
      children[route.area].push({
        path: route.path,
        ...(route.path === '' ? { pathMatch: 'full' as const } : {}),
        loadComponent: route.loadComponent as () => Promise<never>,
        data: { ...route.data, module: module.id },
        ...(route.canActivate === undefined ? {} : { canActivate: route.canActivate }),
      });
    }
  }

  const hasStart = children.public.some((route) => route.path === '');
  return [
    area('admin', children.admin),
    area('waiter', children.waiter),
    area('display', children.display),
    ...children.public,
    ...(hasStart ? [] : [{ path: '', pathMatch: 'full' as const, component: StartPage }]),
    { path: '**', redirectTo: '' },
  ];
}

export interface ClientModulesOptions {
  /**
   * Id and version of the modules this build contains (`clientModuleVersions` of the generated list).
   * When given, the handshake with the server runs on startup (spec 9). It needs `provideHttpClient()`.
   */
  versions?: readonly ModuleVersion[];
}

/** An area: its guard, its pages, a home page (unless a module has one) and a fallback to it. */
function area(name: GuardedArea, pages: Routes): Routes[number] {
  const hasHome = pages.some((route) => route.path === '');
  return {
    path: name,
    canActivate: [areaGuard(name)],
    canActivateChild: [areaGuard(name)],
    children: [
      ...pages,
      ...(hasHome
        ? []
        : [{ path: '', pathMatch: 'full' as const, component: AreaHome, data: { area: name } }]),
      { path: '**', redirectTo: '' },
    ],
  };
}

/**
 * Everything the app needs from the installed modules: their routes (with the router), their slot
 * contributions, their providers and their styles, and the handshake on startup. Call it once, with
 * the generated module list.
 */
export function provideClientModules(
  modules: readonly ClientModule[],
  options: ClientModulesOptions = {},
): EnvironmentProviders {
  const seen = new Set<string>();
  for (const module of modules) {
    if (seen.has(module.id)) throw new Error(`client module "${module.id}" is listed twice`);
    seen.add(module.id);
  }

  const slots: Provider[] = modules.flatMap((module) =>
    (module.slots ?? []).map((contribution) => ({
      provide: slotToken(contribution.slot),
      useValue: { ...contribution, module: module.id } satisfies SlotEntry,
      multi: true,
    })),
  );

  return makeEnvironmentProviders([
    { provide: CLIENT_MODULES, useValue: modules },
    provideTranslations(coreEn), // the core's own texts (start page, area home, mismatch screen)
    provideRouter(buildRoutes(modules)),
    ...slots,
    ...modules.flatMap((module) => module.providers ?? []),
    provideEnvironmentInitializer(() => addStyles(inject(DOCUMENT), modules)),
    // Personal settings follow the person to every phone (spec 12.2, #237): ready before anybody logs in.
    provideEnvironmentInitializer(() => void inject(PersonalSettings)),
    ...(options.versions === undefined
      ? []
      : [provideAppInitializer(() => inject(HandshakeService).run(options.versions ?? []))]),
  ]);
}

function addStyles(document: Document, modules: readonly ClientModule[]): void {
  for (const module of modules) {
    if (document.head.querySelector(`style[data-mcrs-module="${CSS.escape(module.id)}"]`)) continue;
    for (const css of module.styles ?? []) {
      const style = document.createElement('style');
      style.setAttribute('data-mcrs-module', module.id);
      style.textContent = css;
      document.head.appendChild(style);
    }
  }
}
