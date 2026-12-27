import {
  collectionSection,
  type ApiRequest,
  type ModuleRoutes,
  type ServerModule,
} from '@mcrs/core-server';
import {
  ApiError,
  type CatalogProvider,
  type FeaturesProvider,
  type LiveProvider,
  type StorageProvider,
} from '@mcrs/shared';
import { CATEGORIES, Catalog, ITEMS } from './catalog';

const admin = { roles: ['admin'] };

/** The JSON body as an object, or 400. */
function body(request: ApiRequest): Record<string, unknown> {
  const value = request.body as unknown;
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new ApiError(400, 'request.invalid', 'The body has to be a JSON object.');
  return value as Record<string, unknown>;
}

const id = (request: ApiRequest): string => String(request.params.id);

/**
 * The catalog module (spec 13.1, contract 7.3): categories, sub-categories and items under
 * /api/catalog, and the capability `catalog@1`. Logged-in users read; only admins write.
 */
const catalog: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    await storage.defineCollection(CATEGORIES);
    await storage.defineCollection(ITEMS);
    // Its part of the export file (spec 15).
    context.capabilities.provide(
      'export.section@1',
      collectionSection(context.id, storage, [CATEGORIES, ITEMS], {
        schema: 2,
        // 1 had no choices: nothing to add to its records.
        migrate: (data) => data,
      }),
    );
    const store = new Catalog(storage, context.events, context.hooks);
    // Every change that succeeded is pushed as `catalog.changed` (spec 10): the open waiter screens
    // load what they show again. Without live@1 nothing is pushed; screens load on navigation.
    const live = context.capabilities.tryGet<LiveProvider>('live@1');
    const features = context.capabilities.tryGet<FeaturesProvider>('features@1');
    const routes: ModuleRoutes = {
      add: (route) =>
        context.routes.add(
          route.method === 'GET'
            ? route
            : {
                ...route,
                handler: async (request, response) => {
                  await route.handler(request, response);
                  if (response.statusCode < 400) live?.publish('catalog.changed');
                },
              },
        ),
    };

    // Categories: ?parentId=<id> lists the sub-categories of a category; without it, the top level.
    routes.add({
      method: 'GET',
      path: '/categories',
      access: 'authenticated',
      handler: async (request, response) => {
        const parentId = typeof request.query.parentId === 'string' ? request.query.parentId : null;
        response.json({ categories: await store.listCategories(parentId) });
      },
    });
    routes.add({
      method: 'GET',
      path: '/categories/:id',
      access: 'authenticated',
      handler: async (request, response) =>
        void response.json({ category: await store.getCategory(id(request)) }),
    });
    routes.add({
      method: 'GET',
      path: '/categories/:id/items',
      access: 'authenticated',
      handler: async (request, response) =>
        void response.json({ items: await store.listItems(id(request)) }),
    });
    // What waiters see of a sub-category: its items with availability, through the filters.
    routes.add({
      method: 'GET',
      path: '/categories/:id/orderables',
      access: 'authenticated',
      handler: async (request, response) => {
        await store.getCategory(id(request)); // 404 for an unknown category
        response.json({ orderables: await store.listOrderables(id(request), request) });
      },
    });
    routes.add({
      method: 'POST',
      path: '/categories',
      access: admin,
      handler: async (request, response) => {
        const input = body(request);
        response.status(201).json({ category: await store.createCategory(input) });
      },
    });
    routes.add({
      method: 'PATCH',
      path: '/categories/:id',
      access: admin,
      handler: async (request, response) =>
        void response.json({ category: await store.updateCategory(id(request), body(request)) }),
    });
    routes.add({
      method: 'GET',
      path: '/categories/:id/contents',
      access: admin,
      handler: async (request, response) => void response.json(await store.contents(id(request))),
    });
    // ?withContents=true removes the sub-categories and items too; without it a non-empty category
    // is refused (409 catalog.notEmpty with its contents).
    routes.add({
      method: 'DELETE',
      path: '/categories/:id',
      access: admin,
      handler: async (request, response) => {
        await store.removeCategory(id(request), request.query.withContents === 'true');
        response.status(204).end();
      },
    });

    // Items.
    routes.add({
      method: 'GET',
      path: '/items/:id',
      access: 'authenticated',
      handler: async (request, response) =>
        void response.json({ item: await store.getItem(id(request)) }),
    });
    routes.add({
      method: 'POST',
      path: '/items',
      access: admin,
      handler: async (request, response) => {
        const input = body(request);
        // A choice is an item under an item (spec 13.1); an admin can switch making new ones off.
        if (input.parentId !== undefined && input.parentId !== null)
          await features?.require('catalog.choices');
        response.status(201).json({ item: await store.createItem(input) });
      },
    });
    routes.add({
      method: 'PATCH',
      path: '/items/:id',
      access: admin,
      handler: async (request, response) =>
        void response.json({ item: await store.updateItem(id(request), body(request)) }),
    });
    routes.add({
      method: 'DELETE',
      path: '/items/:id',
      access: admin,
      handler: async (request, response) => {
        await store.removeItem(id(request));
        response.status(204).end();
      },
    });

    // Order: { parentId: null | <category>, orderedIds: [...] }.
    routes.add({
      method: 'POST',
      path: '/reorder',
      access: admin,
      handler: async (request, response) => {
        const input = body(request);
        const parentId =
          input.parentId === null || input.parentId === undefined ? null : String(input.parentId);
        await store.reorder(parentId, input.orderedIds);
        response.status(204).end();
      },
    });

    const provider: CatalogProvider = {
      getOrderable: (itemId, tx) => store.getOrderable(itemId, tx),
      listOrderables: (subCategoryId, request) => store.listOrderables(subCategoryId, request),
      reorder: (parentId, orderedIds) => store.reorder(parentId, orderedIds),
    };
    context.capabilities.provide<CatalogProvider>('catalog@1', provider);
  },
};

export default catalog;
