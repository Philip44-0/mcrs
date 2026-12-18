import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LiveService, ORDER_DRAFT, TranslatePipe, TranslateService } from '@mcrs/core-client';
import type { CatalogCategory, Orderable } from '@mcrs/shared';
import { debounceTime } from 'rxjs';
import { CatalogApi } from './catalog-api';
import { formatPrice } from './price';

/** One tile of the waiter screens: a category to open or an item to order. */
interface WaiterTile {
  id: string;
  name: string;
  /** Where a category tile or an item with choices leads; null for items to order. */
  link: string | null;
  /** The ids of an item's choices. */
  choiceIds?: string[];
  /** "3.50" for items. */
  price: string | null;
  priceCents: number;
  available: boolean;
  /** Translation key of the reason shown on an unavailable tile. */
  note: string | null;
}

type Step = { name: string; link: string };

/**
 * The waiter screens of the catalog (spec 11.3, 13.1): the categories of a table at
 * `/waiter/t/:tableId`, a category's sub-categories at `…/c/:categoryId` and the items at
 * `…/c/:categoryId/s/:subId`; the choices of an item at `…/s/:subId/i/:itemId`. Every level is its own address, so the browser's back button goes one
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
                [class.mcrs-catalog-bump]="bumped() === tile.id"
                [disabled]="!tile.available || draft === null"
                (click)="pick(tile)"
              >
                @if (inDraft(tile.id); as count) {
                  <span
                    class="mcrs-catalog-count"
                    [attr.aria-label]="'catalog.inDraft' | t: { count }"
                    >{{ count }}</span
                  >
                }
                <span class="mcrs-catalog-name">{{ tile.name }}</span>
                <span class="mcrs-catalog-price">{{ tile.price }}</span>
                @if (tile.note; as note) {
                  <span class="mcrs-catalog-note">{{ note | t }}</span>
                }
              </button>
            } @else if (tile.available) {
              <a class="mcrs-catalog-tile" [routerLink]="tile.link">
                @if (inChoices(tile); as count) {
                  <span
                    class="mcrs-catalog-count"
                    [attr.aria-label]="'catalog.inDraft' | t: { count }"
                    >{{ count }}</span
                  >
                }
                <span class="mcrs-catalog-name">{{ tile.name }}</span>
              </a>
            } @else {
              <span class="mcrs-catalog-tile mcrs-catalog-off" aria-disabled="true">
                <span class="mcrs-catalog-name">{{ tile.name }}</span>
                <span class="mcrs-catalog-note">{{
                  tile.note ?? 'catalog.item.unavailable' | t
                }}</span>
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
      position: relative;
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
    .mcrs-catalog-item:not(:disabled):active {
      background: var(--mcrs-color-bg);
    }
    .mcrs-catalog-bump {
      animation: mcrs-catalog-bump 0.3s ease-out;
    }
    @keyframes mcrs-catalog-bump {
      0% {
        transform: scale(1);
        box-shadow: 0 0 0 0 var(--mcrs-color-accent);
      }
      40% {
        transform: scale(0.96);
      }
      100% {
        transform: scale(1);
        box-shadow: 0 0 0 0.5rem transparent;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .mcrs-catalog-bump {
        animation: none;
        outline: 2px solid var(--mcrs-color-accent);
      }
    }
    .mcrs-catalog-count {
      position: absolute;
      top: var(--mcrs-space-1);
      right: var(--mcrs-space-1);
      min-width: 1.5rem;
      padding: 0 var(--mcrs-space-1);
      border-radius: 999px;
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-size: 0.875rem;
      font-weight: 700;
      line-height: 1.5rem;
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
  /** The draft bill (orders module); without it, items cannot be tapped. */
  protected readonly draft = inject(ORDER_DRAFT, { optional: true });
  /** The item tapped last, for a short visual feedback. */
  protected readonly bumped = signal<string | null>(null);
  private bumpTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly title = signal('');
  protected readonly path = signal<Step[]>([]);
  protected readonly tiles = signal<WaiterTile[] | null>(null);
  protected readonly failed = signal(false);
  /** The name of a switched-off category above this list, if any. */
  protected readonly inheritedOff = signal<string | null>(null);

  private tableId = '';
  private categoryId: string | null = null;
  private subId: string | null = null;
  private itemId: string | null = null;
  /** Counts the loads, so an answer for an older address never replaces a newer one. */
  private loads = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(destroyRef))
      .subscribe((params) => {
        this.tableId = params.get('tableId') ?? '';
        this.categoryId = params.get('categoryId');
        this.subId = params.get('subId');
        this.itemId = params.get('itemId');
        void this.load();
      });
    // Live updates (spec 10): another phone sold the last piece, an admin switched something off. The
    // list is loaded again quietly (no "Loading…"); bursts of messages cause one load.
    inject(LiveService)
      .changes('catalog.changed', 'stock.changed')
      .pipe(debounceTime(150), takeUntilDestroyed(destroyRef))
      .subscribe(() => void this.load(true));
  }

  /** Loads what this address shows. `quietly`: keep showing the old tiles until the new ones are there. */
  async load(quietly = false): Promise<void> {
    if (quietly && this.tiles() === null) return; // the first load is still running
    const load = ++this.loads;
    if (!quietly) {
      this.tiles.set(null);
      this.failed.set(false);
    }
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
        const subLink = `${base}/c/${category.id}/s/${sub.id}`;
        if (this.itemId === null) {
          const tiles = orderables.map((o) => this.itemTile(o, `${subLink}/i/${o.id}`));
          this.show(sub.name, path, off, tiles);
        } else {
          // Gone or without choices meanwhile: nothing to choose here.
          const item = orderables.find((o) => o.id === this.itemId);
          this.show(
            item?.name ?? sub.name,
            [...path, { name: sub.name, link: subLink }],
            off,
            (item?.choices ?? []).map((o) => this.itemTile(o, '')),
          );
        }
      }
    } catch {
      if (load === this.loads && !quietly) this.failed.set(true);
    }
  }

  /** Adds one of the item to the table's draft and lets the tile pulse. */
  protected pick(tile: WaiterTile): void {
    if (this.draft === null || !tile.available || tile.link !== null) return;
    this.draft.add(this.tableId, {
      id: tile.id,
      name: tile.name,
      priceCents: tile.priceCents,
      ...(this.categoryId === null ? {} : { categoryId: this.categoryId }),
    });
    this.bumped.set(null); // restarts the animation when the same tile is tapped again quickly
    queueMicrotask(() => this.bumped.set(tile.id));
    clearTimeout(this.bumpTimer);
    this.bumpTimer = setTimeout(() => this.bumped.set(null), 300);
  }

  protected inChoices(tile: WaiterTile): number {
    return (tile.choiceIds ?? []).reduce((sum, id) => sum + this.inDraft(id), 0);
  }

  /** How many of the item are in the table's draft (0 without the orders module). */
  protected inDraft(itemId: string): number {
    return this.draft?.quantity(this.tableId, itemId) ?? 0;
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
      priceCents: 0,
      available: parentOn && category.active,
      note: null,
    };
  }

  /** `choicesLink`: where an item with choices leads. */
  private itemTile(orderable: Orderable, choicesLink: string): WaiterTile {
    let note: string | null = null;
    if (!orderable.available)
      note =
        orderable.unavailableReason === 'sold-out'
          ? 'catalog.item.soldOut'
          : 'catalog.item.unavailable';
    const choiceIds = orderable.choices?.map((choice) => choice.id);
    return {
      id: orderable.id,
      name: orderable.name,
      link: choiceIds ? choicesLink : null,
      choiceIds,
      price: choiceIds ? null : formatPrice(orderable.priceCents),
      priceCents: orderable.priceCents,
      available: orderable.available,
      note,
    };
  }
}
