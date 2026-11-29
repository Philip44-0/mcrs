import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DIALOG_SERVICE, TranslatePipe, TranslateService } from '@mcrs/core-client';
import type { CatalogCategory, CatalogItem } from '@mcrs/shared';
import { CatalogApi } from './catalog-api';
import { ItemForm, type ItemFormData } from './item-form';
import { NameDialog } from './name-dialog';
import { formatPrice } from './price';

/** One tile: a category or sub-category (leads one level down) or an item. */
interface Tile {
  id: string;
  name: string;
  /** Where tapping leads; null for items. */
  link: string | null;
  price: string | null;
}

/**
 * The admin catalog (spec 13.1), one page for the three levels:
 * `/admin/catalog` (categories), `/admin/catalog/:categoryId` (its sub-categories) and
 * `/admin/catalog/:categoryId/:subCategoryId` (the items). Tapping an entry opens the next level; the
 * "+" tile, always the last, opens a dialog for a new entry. Big tiles in two columns on a phone, and
 * the dialogs are sheets at the bottom, so it works with one thumb.
 */
@Component({
  selector: 'mcrs-catalog-admin',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-catalog" data-mcrs-module="catalog">
      @if (path().length > 0) {
        <nav class="mcrs-catalog-path" [attr.aria-label]="'catalog.path' | t">
          @for (step of path(); track step.link) {
            <a [routerLink]="step.link">{{ step.name }}</a>
            <span aria-hidden="true">›</span>
          }
        </nav>
      }
      <h1>{{ title() }}</h1>

      @if (failed()) {
        <p class="mcrs-catalog-error" role="alert">{{ 'catalog.loadFailed' | t }}</p>
      } @else if (tiles(); as tiles) {
        <div class="mcrs-catalog-tiles">
          @for (tile of tiles; track tile.id) {
            @if (tile.link !== null) {
              <a class="mcrs-catalog-tile" [routerLink]="tile.link">
                <span class="mcrs-catalog-name">{{ tile.name }}</span>
              </a>
            } @else {
              <button type="button" class="mcrs-catalog-tile" (click)="edit(tile.id)">
                <span class="mcrs-catalog-name">{{ tile.name }}</span>
                <span class="mcrs-catalog-price">{{ tile.price }}</span>
              </button>
            }
          }
          <button type="button" class="mcrs-catalog-tile mcrs-catalog-add" (click)="add()">
            <span aria-hidden="true">+</span> {{ addKey() | t }}
          </button>
        </div>
      } @else {
        <p class="mcrs-catalog-muted">{{ 'catalog.loading' | t }}</p>
      }
    </div>
  `,
  styles: `
    .mcrs-catalog {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    h1 {
      margin: 0;
      font-size: 1.5rem;
    }
    .mcrs-catalog-path {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--mcrs-space-1);
      color: var(--mcrs-color-muted);
    }
    .mcrs-catalog-path a {
      display: inline-flex;
      align-items: center;
      min-height: var(--mcrs-tap-target);
      color: var(--mcrs-color-accent);
    }
    .mcrs-catalog-tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(10rem, 45%), 1fr));
      gap: var(--mcrs-space-2);
    }
    .mcrs-catalog-tile {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: var(--mcrs-space-1);
      min-height: 5rem;
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-weight: 600;
      text-align: left;
      text-decoration: none;
    }
    .mcrs-catalog-tile:active,
    .mcrs-catalog-add:active {
      background: var(--mcrs-color-bg);
    }
    .mcrs-catalog-price {
      color: var(--mcrs-color-muted);
      font-weight: 400;
    }
    .mcrs-catalog-add {
      flex-direction: row;
      align-items: center;
      justify-content: center;
      border-style: dashed;
      color: var(--mcrs-color-accent);
    }
    .mcrs-catalog-add span {
      font-size: 1.5rem;
      line-height: 1;
    }
    .mcrs-catalog-muted {
      color: var(--mcrs-color-muted);
    }
    .mcrs-catalog-error {
      color: var(--mcrs-color-danger);
    }
  `,
})
export class CatalogAdminPage {
  private readonly api = inject(CatalogApi);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly translate = inject(TranslateService);

  private categoryId: string | null = null;
  private subCategoryId: string | null = null;

  protected readonly title = signal('');
  protected readonly path = signal<Array<{ name: string; link: string }>>([]);
  protected readonly tiles = signal<Tile[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly addKey = signal('catalog.newCategory');

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((params) => {
        this.categoryId = params.get('categoryId');
        this.subCategoryId = params.get('subCategoryId');
        void this.load();
      });
  }

  private async load(): Promise<void> {
    this.tiles.set(null);
    this.failed.set(false);
    const catalog = this.translate.t('catalog.title');
    try {
      if (this.categoryId === null) {
        this.title.set(catalog);
        this.path.set([]);
        this.addKey.set('catalog.newCategory');
        this.tiles.set((await this.api.categories(null)).map((c) => this.categoryTile(c)));
      } else if (this.subCategoryId === null) {
        const [category, children] = await Promise.all([
          this.api.category(this.categoryId),
          this.api.categories(this.categoryId),
        ]);
        this.title.set(category.name);
        this.path.set([{ name: catalog, link: '/admin/catalog' }]);
        this.addKey.set('catalog.newSubCategory');
        this.tiles.set(children.map((c) => this.categoryTile(c)));
      } else {
        const [category, sub, items] = await Promise.all([
          this.api.category(this.categoryId),
          this.api.category(this.subCategoryId),
          this.api.items(this.subCategoryId),
        ]);
        this.title.set(sub.name);
        this.path.set([
          { name: catalog, link: '/admin/catalog' },
          { name: category.name, link: `/admin/catalog/${category.id}` },
        ]);
        this.addKey.set('catalog.newItem');
        this.tiles.set(items.map((item) => this.itemTile(item)));
      }
    } catch {
      this.failed.set(true);
    }
  }

  /** The "+" tile: asks for the new entry and adds it to the end of the list. */
  async add(): Promise<void> {
    const title = this.translate.t(this.addKey());
    if (this.subCategoryId !== null) {
      const item = await this.dialogs.open<CatalogItem, ItemFormData>(ItemForm, {
        title,
        size: 'small',
        data: { categoryId: this.subCategoryId },
      }).closed;
      if (item === undefined) return;
      this.tiles.update((tiles) => [...(tiles ?? []), this.itemTile(item)]);
    } else {
      const input = await this.dialogs.open<{ name: string }>(NameDialog, { title, size: 'small' })
        .closed;
      if (input === undefined) return;
      const category = await this.api.createCategory(input.name, this.categoryId);
      this.tiles.update((tiles) => [...(tiles ?? []), this.categoryTile(category)]);
    }
  }

  /** Tapping an item opens the same form, filled in. */
  async edit(itemId: string): Promise<void> {
    if (this.subCategoryId === null) return;
    const current = this.items.get(itemId);
    if (current === undefined) return;
    const item = await this.dialogs.open<CatalogItem, ItemFormData>(ItemForm, {
      title: this.translate.t('catalog.editItem'),
      size: 'small',
      data: { categoryId: this.subCategoryId, item: current },
    }).closed;
    if (item === undefined) return;
    this.tiles.update((tiles) =>
      (tiles ?? []).map((tile) => (tile.id === item.id ? this.itemTile(item) : tile)),
    );
  }

  private categoryTile(category: CatalogCategory): Tile {
    const link =
      category.parentId === null
        ? `/admin/catalog/${category.id}`
        : `/admin/catalog/${category.parentId}/${category.id}`;
    return { id: category.id, name: category.name, link, price: null };
  }

  /** The items of the shown sub-category, for editing. */
  private readonly items = new Map<string, CatalogItem>();

  private itemTile(item: CatalogItem): Tile {
    this.items.set(item.id, item);
    return { id: item.id, name: item.name, link: null, price: formatPrice(item.priceCents) };
  }
}
