import type { ServerModule } from '@mcrs/core-server';
import type { SettingsProvider } from '@mcrs/shared';

/** What the waiters see: today's special, or null when the admin has not set one. */
export interface DailySpecial {
  dish: string;
  priceCents: number;
}

/**
 * The daily special (the example of docs/module-authors.md): admins set a dish and its price in the
 * settings (global settings of this module, checked against `configSchema` in module.json); waiters
 * get it from `GET /api/daily-special/today`.
 */
const dailySpecial: ServerModule = {
  register(context) {
    // A capability this module lists in `requires`: the core guarantees it is there.
    const settings = context.capabilities.get<SettingsProvider>('settings@1');

    context.routes.add({
      method: 'GET',
      path: '/today',
      access: 'authenticated',
      handler: async (_request, response) => {
        const values = (await settings.get(context.id)) ?? {};
        const dish = typeof values['dish'] === 'string' ? values['dish'].trim() : '';
        const priceCents = typeof values['priceCents'] === 'number' ? values['priceCents'] : 0;
        const special: DailySpecial | null = dish === '' ? null : { dish, priceCents };
        response.json({ special });
      },
    });

    context.log.info('ready');
  },
};

export default dailySpecial;
