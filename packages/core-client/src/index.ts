export const CORE_CLIENT_PACKAGE = '@mcrs/core-client';

export { buildRoutes, CLIENT_MODULES, provideClientModules } from './client-module';
export type { ClientModule, ClientRoute, RouteArea } from './client-module';
export { ShellComponent } from './shell';
export { SHELL_TOPBAR_LEFT, SHELL_TOPBAR_RIGHT, SlotOutlet, slotToken } from './slots';
export type { SlotContribution, SlotEntry } from './slots';
