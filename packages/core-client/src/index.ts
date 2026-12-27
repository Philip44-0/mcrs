export const CORE_CLIENT_PACKAGE = '@mcrs/core-client';

export { buildRoutes, CLIENT_MODULES, provideClientModules } from './client-module';
export type { ClientModule, ClientModulesOptions, ClientRoute, RouteArea } from './client-module';
export { CLIENT_API, HandshakeService } from './handshake';
export {
  CLEANUP_RELOADED_KEY,
  SERVICE_WORKER_HOST,
  ServiceWorkerCleanup,
} from './service-worker-cleanup';
export type { ServiceWorkerHost } from './service-worker-cleanup';
export { MismatchScreen } from './mismatch-screen';
export { ShellComponent } from './shell';
export {
  SHELL_BOTTOM,
  SHELL_TOPBAR_LEFT,
  SHELL_TOPBAR_RIGHT,
  SlotOutlet,
  slotToken,
} from './slots';
export type { SlotContribution, SlotEntry } from './slots';
export { AREA_ACCESS, AREA_START, AreaHome, areaGuard, areaOfUrl } from './areas';
export type { AreaAccess, GuardedArea } from './areas';
export {
  CURRENT_USER,
  SETTINGS_SECTIONS,
  canSeeSection,
  provideSettingsSection,
} from './settings-sections';
export type { SettingsSection } from './settings-sections';
export { TRANSLATIONS, TranslatePipe, TranslateService, provideTranslations } from './translate';
export type { TranslateParams, Translations } from './translate';
export { DeviceSettings, GlobalSettings, deviceSettingsKey } from './settings-store';
export { PersonalSettings, personalSettingsIds } from './personal-settings';
export { AdminDefaults, DEFAULTS_KEY } from './admin-defaults';
export { FEATURES, FEATURE_CHOICES_ID, FeatureFlags, provideFeature } from './features';
export type { FeatureDef } from './features';
export { DIALOG_DATA, DIALOG_REF, DIALOG_SERVICE } from './dialog';
export { FORM_FIELD_HOST, FormFields } from './form-fields';
export type { FormFieldHost } from './form-fields';
export { LIST_ROW, listRowInjector, moved } from './list-row';
export { ORDER_DRAFT } from './order-draft';
export { BILL_CONTEXT, BILL_LINE, billLineInjector } from './bill-context';
export { TILL_CLOSING, tillClosingInjector } from './till-context';
export { PasswordInput } from './password-input';
export { REQUEST_QUEUE } from './request-queue';
export type { QueuedRequest, QueueResult, RequestQueue } from './request-queue';
export { LIVE_SOURCE, LIVE_URL, LiveService } from './live';
export type { LiveSource, LiveStatus } from './live';
export type { BillContext, BillLineContext } from './bill-context';
export type { DraftItem, OrderDraft } from './order-draft';
export type { ListRow } from './list-row';
