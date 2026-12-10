import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { CatalogCategory, CatalogItem, CategoryContents, Orderable } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** The catalog API of the server part (`/api/catalog`). */
@Injectable({ providedIn: 'root' })
export class CatalogApi {
  private readonly http = inject(HttpClient);

  /** The top-level categories (null) or the sub-categories of a category. */
  async categories(parentId: string | null): Promise<CatalogCategory[]> {
    const options = parentId === null ? {} : { params: { parentId } };
    const answer = await firstValueFrom(
      this.http.get<{ categories: CatalogCategory[] }>('/api/catalog/categories', options),
    );
    return answer.categories;
  }

  async category(id: string): Promise<CatalogCategory> {
    const answer = await firstValueFrom(
      this.http.get<{ category: CatalogCategory }>(`/api/catalog/categories/${id}`),
    );
    return answer.category;
  }

  async items(subCategoryId: string): Promise<CatalogItem[]> {
    const answer = await firstValueFrom(
      this.http.get<{ items: CatalogItem[] }>(`/api/catalog/categories/${subCategoryId}/items`),
    );
    return answer.items;
  }

  async createCategory(name: string, parentId: string | null): Promise<CatalogCategory> {
    const answer = await firstValueFrom(
      this.http.post<{ category: CatalogCategory }>('/api/catalog/categories', { name, parentId }),
    );
    return answer.category;
  }

  /** With `parentId`, a choice of that item. */
  async createItem(
    categoryId: string,
    name: string,
    priceCents: number | null,
    parentId?: string,
  ): Promise<CatalogItem> {
    const answer = await firstValueFrom(
      this.http.post<{ item: CatalogItem }>('/api/catalog/items', {
        categoryId,
        name,
        priceCents,
        ...(parentId === undefined ? {} : { parentId }),
      }),
    );
    return answer.item;
  }

  async updateItem(
    id: string,
    changes: Partial<Pick<CatalogItem, 'name' | 'priceCents' | 'active' | 'categoryId'>> & {
      ifRev?: number;
    },
  ): Promise<CatalogItem> {
    const answer = await firstValueFrom(
      this.http.patch<{ item: CatalogItem }>(`/api/catalog/items/${id}`, changes),
    );
    return answer.item;
  }

  async updateCategory(
    id: string,
    changes: Partial<Pick<CatalogCategory, 'name' | 'active'>> & { ifRev?: number },
  ): Promise<CatalogCategory> {
    const answer = await firstValueFrom(
      this.http.patch<{ category: CatalogCategory }>(`/api/catalog/categories/${id}`, changes),
    );
    return answer.category;
  }

  async contents(id: string): Promise<CategoryContents> {
    return firstValueFrom(
      this.http.get<CategoryContents>(`/api/catalog/categories/${id}/contents`),
    );
  }

  /** Soft-deletes a category; with `withContents` its sub-categories and items too. */
  async removeCategory(id: string, withContents: boolean): Promise<void> {
    await firstValueFrom(
      this.http.delete(`/api/catalog/categories/${id}`, {
        params: withContents ? { withContents: 'true' } : {},
      }),
    );
  }

  async removeItem(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`/api/catalog/items/${id}`));
  }

  /** The order of the children of `parentId` (null: the top-level categories). */
  async reorder(parentId: string | null, orderedIds: string[]): Promise<void> {
    await firstValueFrom(this.http.post('/api/catalog/reorder', { parentId, orderedIds }));
  }

  /** What waiters see of a sub-category: its items with availability (`catalog.items.list`). */
  async orderables(subCategoryId: string): Promise<Orderable[]> {
    const answer = await firstValueFrom(
      this.http.get<{ orderables: Orderable[] }>(
        `/api/catalog/categories/${subCategoryId}/orderables`,
      ),
    );
    return answer.orderables;
  }
}
