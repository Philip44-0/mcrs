import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import {
  GlobalSettings,
  SlotOutlet,
  TranslatePipe,
  listRowInjector,
  moved,
} from '@mcrs/core-client';
import { MAX_LINE_NOTE, MAX_QUICK_NOTES, createId, type QuickNote } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

interface Category {
  id: string;
  name: string;
}

/**
 * `/admin/quick-notes` (spec 13.3, "Quick notes"): the ready-made notes waiters tap in the note
 * dialog. Add, edit the text, choose the categories (none = offered for every item), delete, and move
 * (slot `list.row.controls`). Every change is saved at once as the setting `quickNotes` of the orders
 * module; when the server refuses, the list is shown as the server has it.
 */
@Component({
  selector: 'mcrs-orders-quick-notes',
  imports: [SlotOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-quicknotes-page" data-mcrs-module="orders">
      <h1>{{ 'orders.quickNotes.title' | t }}</h1>
      <p class="mcrs-quicknotes-hint">{{ 'orders.quickNotes.hint' | t }}</p>

      @if (error(); as key) {
        <p class="mcrs-quicknotes-error" role="alert">{{ key | t }}</p>
      }

      @if (notes(); as list) {
        @if (list.length === 0) {
          <p class="mcrs-quicknotes-empty">{{ 'orders.quickNotes.empty' | t }}</p>
        }
        <ul class="mcrs-quicknotes-list">
          @for (item of list; track item.id; let index = $index) {
            <li class="mcrs-quicknotes-row">
              <input
                class="mcrs-quicknotes-text"
                autocomplete="off"
                [attr.maxlength]="max"
                [attr.aria-label]="'orders.quickNotes.textLabel' | t: { n: index + 1 }"
                [value]="item.text"
                (change)="edit(item, $any($event.target))"
              />
              @if (categories(); as all) {
                <div
                  class="mcrs-quicknotes-categories"
                  role="group"
                  [attr.aria-label]="'orders.quickNotes.categories' | t: { text: item.text }"
                >
                  @if (item.categories.length === 0) {
                    <span class="mcrs-quicknotes-everywhere">{{
                      'orders.quickNotes.everywhere' | t
                    }}</span>
                  }
                  @for (category of all; track category.id) {
                    <button
                      type="button"
                      class="mcrs-quicknotes-category"
                      [attr.aria-pressed]="item.categories.includes(category.id)"
                      (click)="toggle(item, category.id)"
                    >
                      {{ category.name }}
                    </button>
                  }
                </div>
              }
              <div class="mcrs-quicknotes-actions">
                <mcrs-slot
                  name="list.row.controls"
                  [injector]="rowInjector(item.id, index, list.length)"
                />
                <button
                  type="button"
                  class="mcrs-quicknotes-delete"
                  [attr.aria-label]="'orders.quickNotes.delete' | t: { text: item.text }"
                  [disabled]="busy()"
                  (click)="remove(item)"
                >
                  ✕
                </button>
              </div>
            </li>
          }
        </ul>
        <div class="mcrs-quicknotes-adder">
          <input
            class="mcrs-quicknotes-new"
            autocomplete="off"
            [attr.maxlength]="max"
            [attr.placeholder]="'orders.quickNotes.new' | t"
            [attr.aria-label]="'orders.quickNotes.new' | t"
            [value]="newText()"
            (input)="newText.set($any($event.target).value)"
            (keydown.enter)="$event.preventDefault(); add()"
          />
          <button type="button" class="mcrs-quicknotes-add" [disabled]="!canAdd()" (click)="add()">
            {{ 'orders.quickNotes.add' | t }}
          </button>
        </div>
        @if (list.length >= maxNotes) {
          <p class="mcrs-quicknotes-hint">{{ 'orders.quickNotes.full' | t: { max: maxNotes } }}</p>
        }
      } @else if (failed()) {
        <p class="mcrs-quicknotes-error" role="alert">{{ 'orders.quickNotes.loadFailed' | t }}</p>
      }
    </div>
  `,
  styles: `
    .mcrs-quicknotes-page {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    h1 {
      margin: 0;
    }
    .mcrs-quicknotes-hint,
    .mcrs-quicknotes-empty,
    .mcrs-quicknotes-everywhere {
      margin: 0;
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
    }
    .mcrs-quicknotes-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-quicknotes-list {
      display: grid;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-quicknotes-row {
      display: grid;
      gap: var(--mcrs-space-2);
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-quicknotes-categories {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--mcrs-space-1);
    }
    .mcrs-quicknotes-actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--mcrs-space-1);
    }
    .mcrs-quicknotes-adder {
      display: flex;
      gap: var(--mcrs-space-1);
    }
    .mcrs-quicknotes-adder input {
      flex: 1;
      min-width: 0;
    }
    input {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: max(16px, var(--mcrs-font-size-base));
    }
    button {
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    button:disabled {
      opacity: 0.4;
    }
    .mcrs-quicknotes-category[aria-pressed='true'] {
      border-color: var(--mcrs-color-accent);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
    }
  `,
})
export class QuickNotesPage implements OnInit {
  private readonly settings = inject(GlobalSettings);
  private readonly http = inject(HttpClient);
  private readonly parent = inject(Injector);
  protected readonly max = MAX_LINE_NOTE;
  protected readonly maxNotes = MAX_QUICK_NOTES;
  /** The list as the server has it; null until it is loaded. */
  protected readonly notes = signal<QuickNote[] | null>(null);
  /** The top-level categories to choose from; null (nothing to choose) without the catalog. */
  protected readonly categories = signal<Category[] | null>(null);
  protected readonly newText = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  private readonly rowInjectors = new Map<string, Injector>();

  async ngOnInit(): Promise<void> {
    await Promise.all([this.load(), this.loadCategories()]);
  }

  private async load(): Promise<void> {
    try {
      const { values } = await this.settings.get('orders');
      const list = values['quickNotes'];
      this.notes.set(
        Array.isArray(list)
          ? (list as unknown[])
              .filter(
                (entry): entry is QuickNote =>
                  typeof (entry as QuickNote | null)?.id === 'string' &&
                  typeof (entry as QuickNote).text === 'string',
              )
              .map((entry) => ({
                id: entry.id,
                text: entry.text,
                categories: Array.isArray(entry.categories) ? entry.categories : [],
              }))
          : [],
      );
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    }
  }

  private async loadCategories(): Promise<void> {
    try {
      const answer = await firstValueFrom(
        this.http.get<{ categories: Array<Category & { active?: boolean }> }>(
          '/api/catalog/categories',
        ),
      );
      this.categories.set(answer.categories.map(({ id, name }) => ({ id, name })));
    } catch {
      // Without the catalog every note is offered everywhere.
      this.categories.set(null);
    }
  }

  private same(a: string, b: string): boolean {
    return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
  }

  protected canAdd(): boolean {
    const text = this.newText().trim();
    const list = this.notes() ?? [];
    return (
      !this.busy() &&
      text !== '' &&
      list.length < MAX_QUICK_NOTES &&
      !list.some((entry) => this.same(entry.text, text))
    );
  }

  protected add(): void {
    if (!this.canAdd()) return;
    const text = this.newText().trim();
    const entry: QuickNote = { id: createId(), text, categories: [] };
    // The field is free at once, so what is typed while the list is saved is not lost.
    this.newText.set('');
    void this.persist([...(this.notes() ?? []), entry]).then((ok) => {
      if (!ok && this.newText() === '') this.newText.set(text);
    });
  }

  protected async edit(item: QuickNote, input: HTMLInputElement): Promise<void> {
    const text = input.value.trim();
    const taken = (this.notes() ?? []).some(
      (entry) => entry.id !== item.id && this.same(entry.text, text),
    );
    // Not saved: the old text comes back. Nor does it stay when the server refuses.
    if (text === '' || taken || text === item.text) input.value = item.text;
    else if (!(await this.persist(this.replace(item.id, { ...item, text }))))
      input.value = item.text;
  }

  protected toggle(item: QuickNote, categoryId: string): void {
    const categories = item.categories.includes(categoryId)
      ? item.categories.filter((id) => id !== categoryId)
      : [...item.categories, categoryId];
    void this.persist(this.replace(item.id, { ...item, categories }));
  }

  protected remove(item: QuickNote): void {
    void this.persist((this.notes() ?? []).filter((entry) => entry.id !== item.id));
  }

  /** The injector of one row's `list.row.controls` slot (cached per id, position and length). */
  protected rowInjector(id: string, index: number, count: number): Injector {
    const key = `${id}:${index}:${count}`;
    let injector = this.rowInjectors.get(key);
    if (injector === undefined) {
      injector = listRowInjector(
        { id, index, count, vertical: true, move: (to: number) => this.move(index, to) },
        this.parent,
      );
      this.rowInjectors.set(key, injector);
    }
    return injector;
  }

  private async move(from: number, to: number): Promise<void> {
    const list = this.notes() ?? [];
    const order = moved(
      list.map((entry) => entry.id),
      from,
      to,
    );
    const byId = new Map(list.map((entry) => [entry.id, entry]));
    await this.persist(order.map((id) => byId.get(id)!));
  }

  private replace(id: string, entry: QuickNote): QuickNote[] {
    return (this.notes() ?? []).map((old) => (old.id === id ? entry : old));
  }

  /** Saves the list. The server's answer is the list afterwards; after a refusal it is loaded again. */
  private async persist(next: QuickNote[]): Promise<boolean> {
    this.error.set(null);
    this.busy.set(true);
    try {
      const answer = await this.settings.save('orders', { quickNotes: next });
      const saved = answer.values['quickNotes'];
      this.notes.set(Array.isArray(saved) ? (saved as QuickNote[]) : next);
      return true;
    } catch (error) {
      const refused = error instanceof HttpErrorResponse && error.status === 409;
      this.error.set(refused ? 'orders.quickNotes.refused' : 'orders.quickNotes.saveFailed');
      await this.load();
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
