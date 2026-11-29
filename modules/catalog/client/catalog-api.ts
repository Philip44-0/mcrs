import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { CatalogCategory, CatalogItem } from '@mcrs/shared';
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

  async createItem(categoryId: string, name: string, priceCents: number): Promise<CatalogItem> {
    const answer = await firstValueFrom(
      this.http.post<{ item: CatalogItem }>('/api/catalog/items', { categoryId, name, priceCents }),
    );
    return answer.item;
  }

  async updateItem(
    id: string,
    changes: Partial<Pick<CatalogItem, 'name' | 'priceCents' | 'active' | 'categoryId'>>,
  ): Promise<CatalogItem> {
    const answer = await firstValueFrom(
      this.http.patch<{ item: CatalogItem }>(`/api/catalog/items/${id}`, changes),
    );
    return answer.item;
  }

  async updateCategory(
    id: string,
    changes: Partial<Pick<CatalogCategory, 'name' | 'active'>>,
  ): Promise<CatalogCategory> {
    const answer = await firstValueFrom(
      this.http.patch<{ category: CatalogCategory }>(`/api/catalog/categories/${id}`, changes),
    );
    return answer.category;
  }
}
