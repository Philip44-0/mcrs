import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  DIALOG_SERVICE,
  SlotOutlet,
  TranslatePipe,
  TranslateService,
  listRowInjector,
  moved,
  FeatureFlags,
} from '@mcrs/core-client';
import { HttpErrorResponse } from '@angular/common/http';
import type { CatalogCategory, CatalogItem } from '@mcrs/shared';
import { CatalogApi } from './catalog-api';
import { ItemForm, type ItemFormData } from './item-form';
import { NameDialog } from './name-dialog';
import { formatPrice } from './price';

/** One tile: a category or sub-category (leads one level down) or an item. */
interface Tile {
  id: string;
  kind: 'category' | 'item';
  name: string;
  /** Where tapping leads; null for items. */
  link: string | null;
  price: string | null;
  /** Nothing is saved that gives it a price: waiters cannot order it. */
  noPrice: boolean;
  /** How many choices an item has; null where there can be none. */
  choices: number | null;
  /** The entry's own switch. */
  active: boolean;
  /** Can be ordered: it and every category above it are switched on. */
  available: boolean;
  /** The revision the page knows, sent back as `ifRev`. */
  rev: number;
}

/**
 * The admin catalog (spec 13.1), one page for the three levels:
 * `/admin/catalog` (categories), `/admin/catalog/:categoryId` (its sub-categories) and
 * `/admin/catalog/:categoryId/:subCategoryId` (the items). The choices of an item ("Schnitzel with
 * chips") have the same page at `…/:subCategoryId/:itemId`. Tapping an entry opens the next level; the
 * "+" tile, always the last, opens a dialog for a new entry. Big tiles in two columns on a phone, and
 * the dialogs are sheets at the bottom, so it works with one thumb.
 */
@Component({
  selector: 'mcrs-catalog-admin',
  imports: [RouterLink, SlotOutlet, TranslatePipe],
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
      @if (inheritedOff(); as name) {
        <p class="mcrs-catalog-inherited">{{ 'catalog.inheritedOff' | t: { name } }}</p>
      }

      @if (notice(); as key) {
        <p class="mcrs-catalog-error" role="alert">{{ key | t }}</p>
      }
      @if (failed()) {
        <p class="mcrs-catalog-error" role="alert">{{ 'catalog.loadFailed' | t }}</p>
      } @else if (choicesScreen() && !flags.on('catalog.choices')) {
        <p class="mcrs-catalog-off">{{ 'catalog.choicesOff' | t }}</p>
      } @else if (tiles(); as tiles) {
        <div class="mcrs-catalog-tiles">
          @for (tile of tiles; track tile.id; let index = $index) {
            <div class="mcrs-catalog-entry" [class.mcrs-catalog-unavailable]="!tile.available">
              @if (tile.link !== null) {
                <a class="mcrs-catalog-tile" [routerLink]="tile.link">
                  <span class="mcrs-catalog-name">{{ tile.name }}</span>
                  @if (!tile.available) {
                    <span class="mcrs-catalog-note">{{ 'catalog.item.unavailable' | t }}</span>
                  }
                </a>
              } @else {
                <button type="button" class="mcrs-catalog-tile" (click)="edit(tile.id)">
                  <span class="mcrs-catalog-name">{{ tile.name }}</span>
                  @if (tile.price; as price) {
                    <span class="mcrs-catalog-price">{{ price }}</span>
                  }
                  @if (tile.noPrice) {
                    <span class="mcrs-catalog-note">{{ 'catalog.noPrice' | t }}</span>
                  }
                  @if (!tile.available) {
                    <span class="mcrs-catalog-note">{{ 'catalog.item.unavailable' | t }}</span>
                  }
                </button>
              }
              @if (tile.choices !== null && flags.on('catalog.choices')) {
                <a class="mcrs-catalog-choices" [routerLink]="tile.id">{{
                  tile.choices === 0
                    ? ('catalog.addChoices' | t)
                    : ('catalog.choices' | t: { count: tile.choices })
                }}</a>
              }
              <!-- list.row.controls (spec 11.2): its own row, so it fits next to nothing on a phone -->
              <mcrs-slot
                class="mcrs-catalog-row-controls"
                name="list.row.controls"
                [injector]="rowInjector(tile.id, index, tiles.length)"
              />
              <div class="mcrs-catalog-actions">
                <button
                  type="button"
                  role="switch"
                  class="mcrs-catalog-switch"
                  [attr.aria-checked]="tile.active"
                  [attr.aria-label]="('catalog.available' | t) + ': ' + tile.name"
                  (click)="toggle(tile)"
                >
                  <span class="mcrs-catalog-switch-track" aria-hidden="true"></span>
                  <span class="mcrs-catalog-switch-label">{{ 'catalog.available' | t }}</span>
                </button>
                <button
                  type="button"
                  class="mcrs-catalog-icon mcrs-catalog-edit"
                  [attr.aria-label]="('catalog.edit' | t) + ': ' + tile.name"
                  [title]="'catalog.edit' | t"
                  (click)="editTile(tile)"
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="20"
                    height="20"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path
                      fill="currentColor"
                      d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25Zm17.71-10.21a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83Z"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  class="mcrs-catalog-icon mcrs-catalog-delete"
                  [attr.aria-label]="('catalog.delete' | t) + ': ' + tile.name"
                  [title]="'catalog.delete' | t"
                  (click)="remove(tile)"
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="20"
                    height="20"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path
                      fill="currentColor"
                      d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12Zm13-15h-3.5l-1-1h-5l-1 1H5v2h14V4Z"
                    />
                  </svg>
                </button>
              </div>
            </div>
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
    .mcrs-catalog-off {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-catalog-tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(10rem, 45%), 1fr));
      gap: var(--mcrs-space-2);
    }
    .mcrs-catalog-entry {
      container-type: inline-size;
      display: grid;
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      overflow: hidden;
    }
    .mcrs-catalog-entry > .mcrs-catalog-tile {
      border: 0;
      border-radius: 0;
    }
    .mcrs-catalog-unavailable .mcrs-catalog-tile {
      color: var(--mcrs-color-muted);
      background: var(--mcrs-color-bg);
    }
    .mcrs-catalog-unavailable .mcrs-catalog-name {
      text-decoration: line-through;
    }
    .mcrs-catalog-note {
      font-size: 0.875rem;
      font-weight: 400;
    }
    .mcrs-catalog-inherited {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-catalog-choices {
      display: flex;
      align-items: center;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border-top: 1px solid var(--mcrs-color-border);
      color: var(--mcrs-color-accent);
      font-size: 0.875rem;
    }
    .mcrs-catalog-name {
      overflow-wrap: anywhere;
    }
    .mcrs-catalog-actions {
      display: flex;
      border-top: 1px solid var(--mcrs-color-border);
    }
    .mcrs-catalog-row-controls {
      display: flex;
      border-top: 1px solid var(--mcrs-color-border);
    }
    .mcrs-catalog-row-controls:empty {
      display: none;
    }
    .mcrs-catalog-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: var(--mcrs-tap-target);
      height: var(--mcrs-tap-target);
      border: 0;
      border-left: 1px solid var(--mcrs-color-border);
      background: transparent;
      color: var(--mcrs-color-muted);
    }
    .mcrs-catalog-delete {
      color: var(--mcrs-color-danger);
    }
    /* Narrow tiles: the switch keeps its track, the word goes. */
    @container (max-width: 13rem) {
      .mcrs-catalog-switch-label {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
      }
    }
    .mcrs-catalog-switch {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      flex: 1;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 0;
      background: transparent;
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: 0.875rem;
    }
    .mcrs-catalog-switch-track {
      position: relative;
      width: 2.25rem;
      height: 1.25rem;
      border-radius: 999px;
      background: var(--mcrs-color-border);
      transition: background 0.15s;
    }
    .mcrs-catalog-switch-track::after {
      content: '';
      position: absolute;
      top: 0.125rem;
      left: 0.125rem;
      width: 1rem;
      height: 1rem;
      border-radius: 50%;
      background: var(--mcrs-color-surface);
      transition: transform 0.15s;
    }
    .mcrs-catalog-switch[aria-checked='true'] .mcrs-catalog-switch-track {
      background: var(--mcrs-color-accent);
    }
    .mcrs-catalog-switch[aria-checked='true'] .mcrs-catalog-switch-track::after {
      transform: translateX(1rem);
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
  protected readonly flags = inject(FeatureFlags);
  /** On the fourth level, where the choices of an item are. */
  protected readonly choicesScreen = signal(false);

  private categoryId: string | null = null;
  private subCategoryId: string | null = null;
  /** The item whose choices are shown, on the fourth level. */
  private parent: CatalogItem | null = null;
  private itemId: string | null = null;

  protected readonly title = signal('');
  protected readonly path = signal<Array<{ name: string; link: string }>>([]);
  protected readonly tiles = signal<Tile[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly addKey = signal('catalog.newCategory');
  /** A message for the whole page (translation key), for example after a conflict. */
  protected readonly notice = signal<string | null>(null);
  /** The name of a switched-off category above this list, if any. */
  protected readonly inheritedOff = signal<string | null>(null);
  /** Whether the categories above this list are all switched on. */
  private parentsOn = true;

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((params) => {
        this.categoryId = params.get('categoryId');
        this.subCategoryId = params.get('subCategoryId');
        this.itemId = params.get('itemId');
        this.choicesScreen.set(this.itemId !== null);
        void this.load();
      });
  }

  private async load(): Promise<void> {
    this.tiles.set(null);
    this.failed.set(false);
    this.parent = null;
    this.items.clear();
    const catalog = this.translate.t('catalog.title');
    try {
      if (this.categoryId === null) {
        this.title.set(catalog);
        this.path.set([]);
        this.setParents([]);
        this.addKey.set('catalog.newCategory');
        this.tiles.set((await this.api.categories(null)).map((c) => this.categoryTile(c)));
      } else if (this.subCategoryId === null) {
        const [category, children] = await Promise.all([
          this.api.category(this.categoryId),
          this.api.categories(this.categoryId),
        ]);
        this.title.set(category.name);
        this.path.set([{ name: catalog, link: '/admin/catalog' }]);
        this.setParents([category]);
        this.addKey.set('catalog.newSubCategory');
        this.tiles.set(children.map((c) => this.categoryTile(c)));
      } else {
        const [category, sub, items] = await Promise.all([
          this.api.category(this.categoryId),
          this.api.category(this.subCategoryId),
          this.api.items(this.subCategoryId),
        ]);
        const path = [
          { name: catalog, link: '/admin/catalog' },
          { name: category.name, link: `/admin/catalog/${category.id}` },
        ];
        for (const item of items) this.items.set(item.id, item);
        if (this.itemId === null) {
          this.title.set(sub.name);
          this.setParents([category, sub]);
          this.path.set(path);
          this.addKey.set('catalog.newItem');
        } else {
          const parent = this.items.get(this.itemId);
          if (parent === undefined) throw new Error('no such item');
          this.parent = parent;
          this.title.set(parent.name);
          this.setParents([category, sub, parent]);
          this.path.set([
            ...path,
            { name: sub.name, link: `/admin/catalog/${category.id}/${sub.id}` },
          ]);
          this.addKey.set('catalog.newChoice');
        }
        const shown = items.filter((item) => (item.parentId ?? null) === this.itemId);
        this.tiles.set(shown.map((item) => this.itemTile(item)));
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
        data: {
          categoryId: this.subCategoryId,
          // The full name is what everybody reads, so it starts with the item's.
          ...(this.parent === null
            ? {}
            : {
                parentId: this.parent.id,
                name: `${this.parent.name} `,
                parentPriceCents: this.parent.priceCents,
              }),
        },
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
      data: {
        categoryId: this.subCategoryId,
        item: current,
        ...(current.parentId
          ? { parentPriceCents: this.items.get(current.parentId)?.priceCents ?? null }
          : {}),
      },
    }).closed;
    if (item === undefined) return;
    this.tiles.update((tiles) =>
      (tiles ?? []).map((tile) => (tile.id === item.id ? this.itemTile(item) : tile)),
    );
  }

  /** Switches an entry on or off (PATCH active) and shows the answer. */
  async toggle(tile: Tile): Promise<void> {
    const active = !tile.active;
    await this.guarded(async () => {
      const next =
        tile.kind === 'item'
          ? this.itemTile(await this.api.updateItem(tile.id, { active, ifRev: tile.rev }))
          : this.categoryTile(await this.api.updateCategory(tile.id, { active, ifRev: tile.rev }));
      this.replace(next);
    });
  }

  /** Edit: the item form for items, the name dialog for categories. */
  async editTile(tile: Tile): Promise<void> {
    if (tile.kind === 'item') return this.edit(tile.id);
    const input = await this.dialogs.open<{ name: string }, { name: string }>(NameDialog, {
      title: this.translate.t('catalog.rename'),
      size: 'small',
      data: { name: tile.name },
    }).closed;
    if (input === undefined || input.name === tile.name) return;
    await this.guarded(async () =>
      this.replace(
        this.categoryTile(
          await this.api.updateCategory(tile.id, { name: input.name, ifRev: tile.rev }),
        ),
      ),
    );
  }

  /**
   * Delete, after a confirmation through the dialog service. A category names what it contains,
   * which is deleted with it. Deleting is a soft delete on the server.
   */
  async remove(tile: Tile): Promise<void> {
    await this.guarded(async () => {
      let message: string | undefined;
      let withContents = false;
      if (tile.choices)
        message = this.translate.t('catalog.deleteChoices', { count: tile.choices });
      if (tile.kind === 'category') {
        const contents = await this.api.contents(tile.id);
        withContents = contents.subCategories > 0 || contents.items > 0;
        if (withContents)
          message = this.translate.t('catalog.deleteContents', {
            subCategories: contents.subCategories,
            items: contents.items,
          });
      }
      const yes = await this.dialogs.confirm({
        title: this.translate.t('catalog.deleteTitle', { name: tile.name }),
        message,
        confirmLabel: this.translate.t('catalog.delete'),
        cancelLabel: this.translate.t('catalog.cancel'),
        danger: true,
      });
      if (!yes) return;
      if (tile.kind === 'item') await this.api.removeItem(tile.id);
      else await this.api.removeCategory(tile.id, withContents);
      this.items.delete(tile.id);
      this.tiles.update((tiles) => (tiles ?? []).filter((t) => t.id !== tile.id));
    });
  }

  private readonly parentInjector = inject(Injector);
  private readonly rowInjectors = new Map<string, Injector>();

  /**
   * The injector of one row's `list.row.controls` slot (spec 11.2): the row's id, position and a
   * `move()` that saves the new order. Cached, so contributed components are not created again on
   * every change detection.
   */
  protected rowInjector(id: string, index: number, count: number): Injector {
    const key = `${id}:${index}:${count}`;
    let injector = this.rowInjectors.get(key);
    if (injector === undefined) {
      injector = listRowInjector(
        { id, index, count, move: (to: number) => this.move(index, to) },
        this.parentInjector,
      );
      this.rowInjectors.set(key, injector);
    }
    return injector;
  }

  /** Moves an entry to another position and saves the order of this list (`POST /reorder`). */
  async move(from: number, to: number): Promise<void> {
    const tiles = this.tiles() ?? [];
    const order = moved(
      tiles.map((tile) => tile.id),
      from,
      to,
    );
    const parentId = this.itemId ?? this.subCategoryId ?? this.categoryId;
    await this.guarded(async () => {
      await this.api.reorder(parentId, order);
      const byId = new Map(tiles.map((tile) => [tile.id, tile]));
      this.tiles.set(order.map((id) => byId.get(id)!));
    });
  }

  private replace(next: Tile): void {
    this.tiles.update((tiles) => (tiles ?? []).map((t) => (t.id === next.id ? next : t)));
  }

  /** Runs a change; when somebody else changed the entry meanwhile, says so and reloads the list. */
  private async guarded(work: () => Promise<void>): Promise<void> {
    this.notice.set(null);
    try {
      await work();
    } catch (failure) {
      const code =
        failure instanceof HttpErrorResponse
          ? (failure.error as { error?: { code?: string } } | null)?.error?.code
          : undefined;
      if (
        code === 'catalog.conflict' ||
        code === 'catalog.categoryNotFound' ||
        code === 'catalog.itemNotFound'
      ) {
        await this.load();
        this.notice.set('catalog.conflict');
      } else {
        this.notice.set('catalog.saveFailed');
      }
    }
  }

  private setParents(parents: Array<{ name: string; active: boolean }>): void {
    const off = parents.find((parent) => !parent.active);
    this.parentsOn = off === undefined;
    this.inheritedOff.set(off?.name ?? null);
  }

  private categoryTile(category: CatalogCategory): Tile {
    const link =
      category.parentId === null
        ? `/admin/catalog/${category.id}`
        : `/admin/catalog/${category.parentId}/${category.id}`;
    return {
      id: category.id,
      kind: 'category',
      name: category.name,
      link,
      price: null,
      noPrice: false,
      choices: null,
      active: category.active,
      available: category.active && this.parentsOn,
      rev: category.rev,
    };
  }

  /** The items of the shown sub-category, for editing. */
  private readonly items = new Map<string, CatalogItem>();

  private itemTile(item: CatalogItem): Tile {
    this.items.set(item.id, item);
    const choices = item.parentId
      ? null
      : [...this.items.values()].filter((other) => other.parentId === item.id).length;
    const price =
      item.priceCents ??
      (item.parentId ? (this.items.get(item.parentId)?.priceCents ?? null) : null);
    return {
      id: item.id,
      kind: 'item',
      name: item.name,
      link: null,
      // An item with choices is not ordered by itself: its price is only the default of its choices.
      // A choice without a price of its own costs what its item costs.
      price: choices || price === null ? null : formatPrice(price),
      noPrice: price === null && !choices,
      choices,
      active: item.active,
      available: item.active && this.parentsOn,
      rev: item.rev,
    };
  }
}
