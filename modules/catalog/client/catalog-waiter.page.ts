import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@mcrs/core-client';
import type { CatalogCategory, Orderable } from '@mcrs/shared';
import { CatalogApi } from './catalog-api';
import { formatPrice } from './price';

/** One tile of the waiter screens: a category to open or an item to order. */
interface WaiterTile {
  id: string;
  name: string;
  /** Where a category tile leads; null for items. */
  link: string | null;
  /** "3.50" for items. */
  price: string | null;
  available: boolean;
  /** Translation key of the reason shown on an unavailable tile. */
  note: string | null;
}

type Step = { name: string; link: string };

/**
 * The waiter screens of the catalog (spec 11.3, 13.1): the categories of a table at
 * `/waiter/t/:tableId`, a category's sub-categories at `…/c/:categoryId` and the items at
 * `…/c/:categoryId/s/:subId`. Every level is its own address, so the browser's back button goes one
 * level up and a refresh keeps the place. Switched-off entries are greyed out and cannot be tapped.
 */
@Component({
  selector: 'mcrs-catalog-waiter',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-catalog-waiter" data-mcrs-module="catalog">
      @if (path().length > 0) {
        <nav class="mcrs-catalog-path" [attr.aria-label]="'catalog.path' | t">
          @for (step of path(); track step.link) {
            <a [routerLink]="step.link">{{ step.name }}</a>
            <span aria-hidden="true">›</span>
          }
        </nav>
      }
      <h1>{{ title() }}</h1>
      @if (inheritedOff(); as name) {
        <p class="mcrs-catalog-inherited">{{ 'catalog.inheritedOff' | t: { name } }}</p>
      }
      @if (failed()) {
        <p class="mcrs-catalog-error" role="alert">{{ 'catalog.loadFailed' | t }}</p>
        <button type="button" class="mcrs-catalog-retry" (click)="load()">
          {{ 'catalog.retry' | t }}
        </button>
      } @else if (tiles(); as tiles) {
        @if (tiles.length === 0) {
          <p class="mcrs-catalog-empty">{{ 'catalog.nothingHere' | t }}</p>
        }
        <div class="mcrs-catalog-tiles">
          @for (tile of tiles; track tile.id) {
            @if (tile.link === null) {
              <button
                type="button"
                class="mcrs-catalog-tile mcrs-catalog-item"
                [class.mcrs-catalog-off]="!tile.available"
                [disabled]="!tile.available"
              >
                <span class="mcrs-catalog-name">{{ tile.name }}</span>
                <span class="mcrs-catalog-price">{{ tile.price }}</span>
                @if (tile.note; as note) {
                  <span class="mcrs-catalog-note">{{ note | t }}</span>
                }
              </button>
            } @else if (tile.available) {
              <a class="mcrs-catalog-tile" [routerLink]="tile.link">
                <span class="mcrs-catalog-name">{{ tile.name }}</span>
              </a>
            } @else {
              <span class="mcrs-catalog-tile mcrs-catalog-off" aria-disabled="true">
                <span class="mcrs-catalog-name">{{ tile.name }}</span>
                <span class="mcrs-catalog-note">{{ 'catalog.item.unavailable' | t }}</span>
              </span>
            }
          }
        </div>
      } @else {
        <p class="mcrs-catalog-empty">{{ 'catalog.loading' | t }}</p>
      }
    </div>
  `,
  styles: `
    .mcrs-catalog-waiter {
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
      display: grid;
      align-content: center;
      justify-items: center;
      gap: var(--mcrs-space-1);
      min-height: 5rem;
      padding: var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      text-align: center;
      text-decoration: none;
    }
    .mcrs-catalog-name {
      font-size: 1.125rem;
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .mcrs-catalog-price {
      color: var(--mcrs-color-muted);
    }
    .mcrs-catalog-off {
      color: var(--mcrs-color-muted);
      background: var(--mcrs-color-bg);
    }
    .mcrs-catalog-off .mcrs-catalog-name {
      text-decoration: line-through;
    }
    .mcrs-catalog-note {
      font-size: 0.875rem;
    }
    .mcrs-catalog-inherited,
    .mcrs-catalog-empty {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-catalog-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-catalog-retry {
      justify-self: start;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
  `,
})
export class CatalogWaiterPage {
  private readonly api = inject(CatalogApi);
  private readonly translate = inject(TranslateService);

  protected readonly title = signal('');
  protected readonly path = signal<Step[]>([]);
  protected readonly tiles = signal<WaiterTile[] | null>(null);
  protected readonly failed = signal(false);
  /** The name of a switched-off category above this list, if any. */
  protected readonly inheritedOff = signal<string | null>(null);

  private tableId = '';
  private categoryId: string | null = null;
  private subId: string | null = null;
  /** Counts the loads, so an answer for an older address never replaces a newer one. */
  private loads = 0;

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((params) => {
        this.tableId = params.get('tableId') ?? '';
        this.categoryId = params.get('categoryId');
        this.subId = params.get('subId');
        void this.load();
      });
  }

  async load(): Promise<void> {
    const load = ++this.loads;
    this.tiles.set(null);
    this.failed.set(false);
    const base = `/waiter/t/${this.tableId}`;
    const menu = this.translate.t('catalog.menu');
    try {
      if (this.categoryId === null) {
        const categories = await this.api.categories(null);
        if (load !== this.loads) return;
        const tiles = categories.map((c) => this.categoryTile(c, `${base}/c/${c.id}`, true));
        this.show(menu, [], null, tiles);
      } else if (this.subId === null) {
        const [category, subs] = await Promise.all([
          this.api.category(this.categoryId),
          this.api.categories(this.categoryId),
        ]);
        if (load !== this.loads) return;
        const tiles = subs.map((s) =>
          this.categoryTile(s, `${base}/c/${category.id}/s/${s.id}`, category.active),
        );
        this.show(
          category.name,
          [{ name: menu, link: base }],
          category.active ? null : category.name,
          tiles,
        );
      } else {
        const [category, sub, orderables] = await Promise.all([
          this.api.category(this.categoryId),
          this.api.category(this.subId),
          this.api.orderables(this.subId),
        ]);
        if (load !== this.loads) return;
        const off = !category.active ? category.name : !sub.active ? sub.name : null;
        const path = [
          { name: menu, link: base },
          { name: category.name, link: `${base}/c/${category.id}` },
        ];
        this.show(
          sub.name,
          path,
          off,
          orderables.map((o) => this.itemTile(o)),
        );
      }
    } catch {
      if (load === this.loads) this.failed.set(true);
    }
  }

  private show(title: string, path: Step[], inheritedOff: string | null, tiles: WaiterTile[]) {
    this.title.set(title);
    this.path.set(path);
    this.inheritedOff.set(inheritedOff);
    this.tiles.set(tiles);
  }

  private categoryTile(category: CatalogCategory, link: string, parentOn: boolean): WaiterTile {
    return {
      id: category.id,
      name: category.name,
      link,
      price: null,
      available: parentOn && category.active,
      note: null,
    };
  }

  private itemTile(orderable: Orderable): WaiterTile {
    let note: string | null = null;
    if (!orderable.available)
      note =
        orderable.unavailableReason === 'sold-out'
          ? 'catalog.item.soldOut'
          : 'catalog.item.unavailable';
    return {
      id: orderable.id,
      name: orderable.name,
      link: null,
      price: formatPrice(orderable.priceCents),
      available: orderable.available,
      note,
    };
  }
}
