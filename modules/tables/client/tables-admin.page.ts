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
  DIALOG_SERVICE,
  SlotOutlet,
  TranslatePipe,
  TranslateService,
  listRowInjector,
  moved,
} from '@mcrs/core-client';
import type { TableInfo } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { LabelDialog } from './label-dialog';

/** Server error codes and the message shown for them. */
const MESSAGES: Record<string, string> = {
  'tables.labelTaken': 'tables.labelTaken',
  'tables.conflict': 'tables.conflict',
  'tables.notFound': 'tables.conflict',
};

/**
 * `/admin/tables` (spec 13.2): the tables as tiles in their order, the "+" tile last. Every table has
 * an Available switch, Edit (rename) and Delete (soft delete, after a confirmation).
 */
@Component({
  selector: 'mcrs-tables-admin',
  imports: [SlotOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-tables" data-mcrs-module="tables">
      <h1>{{ 'tables.title' | t }}</h1>
      @if (notice(); as key) {
        <p class="mcrs-tables-error" role="alert">{{ key | t }}</p>
      }
      @if (list(); as list) {
        <div class="mcrs-tables-tiles">
          @for (table of list; track table.id; let index = $index) {
            <div class="mcrs-tables-entry" [class.mcrs-tables-off]="!table.active">
              <div class="mcrs-tables-main">
                <span class="mcrs-tables-label">{{ table.label }}</span>
                @if (!table.active) {
                  <span class="mcrs-tables-note">{{ 'tables.unavailable' | t }}</span>
                }
              </div>
              <!-- list.row.controls (spec 11.2): its own row, so it fits next to nothing on a phone -->
              <mcrs-slot
                class="mcrs-tables-row-controls"
                name="list.row.controls"
                [injector]="rowInjector(table.id, index, list.length)"
              />
              <div class="mcrs-tables-actions">
                <button
                  type="button"
                  role="switch"
                  class="mcrs-tables-switch"
                  [attr.aria-checked]="table.active"
                  [attr.aria-label]="('tables.available' | t) + ': ' + table.label"
                  (click)="toggle(table)"
                >
                  <span class="mcrs-tables-track" aria-hidden="true"></span>
                </button>
                <button
                  type="button"
                  class="mcrs-tables-icon mcrs-tables-edit"
                  [attr.aria-label]="('tables.rename' | t) + ': ' + table.label"
                  [title]="'tables.rename' | t"
                  (click)="rename(table)"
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
                  class="mcrs-tables-icon mcrs-tables-delete"
                  [attr.aria-label]="('tables.delete' | t) + ': ' + table.label"
                  [title]="'tables.delete' | t"
                  (click)="remove(table)"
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
          <button type="button" class="mcrs-tables-add" (click)="add()">
            <span aria-hidden="true">+</span> {{ 'tables.new' | t }}
          </button>
        </div>
      } @else if (failed()) {
        <p class="mcrs-tables-error" role="alert">{{ 'tables.loadFailed' | t }}</p>
      } @else {
        <p class="mcrs-tables-muted">{{ 'tables.loading' | t }}</p>
      }
    </div>
  `,
  styles: `
    .mcrs-tables {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    h1 {
      margin: 0;
      font-size: 1.5rem;
    }
    .mcrs-tables-tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(9rem, 45%), 1fr));
      gap: var(--mcrs-space-2);
    }
    .mcrs-tables-entry,
    .mcrs-tables-add {
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      overflow: hidden;
    }
    .mcrs-tables-main {
      display: grid;
      align-content: center;
      justify-items: center;
      min-height: 4.5rem;
      padding: var(--mcrs-space-2);
    }
    .mcrs-tables-label {
      font-size: 1.5rem;
      font-weight: 700;
    }
    .mcrs-tables-off .mcrs-tables-main {
      color: var(--mcrs-color-muted);
      background: var(--mcrs-color-bg);
    }
    .mcrs-tables-off .mcrs-tables-label {
      text-decoration: line-through;
    }
    .mcrs-tables-note {
      font-size: 0.875rem;
    }
    .mcrs-tables-actions {
      display: flex;
      border-top: 1px solid var(--mcrs-color-border);
    }
    .mcrs-tables-row-controls {
      display: flex;
      border-top: 1px solid var(--mcrs-color-border);
    }
    .mcrs-tables-row-controls:empty {
      display: none;
    }
    .mcrs-tables-switch,
    .mcrs-tables-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: var(--mcrs-tap-target);
      border: 0;
      background: transparent;
    }
    .mcrs-tables-switch {
      flex: 1;
    }
    .mcrs-tables-icon {
      width: var(--mcrs-tap-target);
      border-left: 1px solid var(--mcrs-color-border);
      color: var(--mcrs-color-muted);
    }
    .mcrs-tables-delete {
      color: var(--mcrs-color-danger);
    }
    .mcrs-tables-track {
      position: relative;
      width: 2.25rem;
      height: 1.25rem;
      border-radius: 999px;
      background: var(--mcrs-color-border);
    }
    .mcrs-tables-track::after {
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
    .mcrs-tables-switch[aria-checked='true'] .mcrs-tables-track {
      background: var(--mcrs-color-accent);
    }
    .mcrs-tables-switch[aria-checked='true'] .mcrs-tables-track::after {
      transform: translateX(1rem);
    }
    .mcrs-tables-add {
      min-height: 7.25rem;
      border-style: dashed;
      color: var(--mcrs-color-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-tables-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-tables-muted {
      color: var(--mcrs-color-muted);
    }
  `,
})
export class TablesAdminPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly translate = inject(TranslateService);

  protected readonly list = signal<TableInfo[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly notice = signal<string | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const answer = await firstValueFrom(this.http.get<{ tables: TableInfo[] }>('/api/tables'));
      this.list.set(answer.tables);
    } catch {
      this.failed.set(true);
    }
  }

  async add(): Promise<void> {
    const input = await this.dialogs.open<{ label: string }>(LabelDialog, {
      title: this.translate.t('tables.new'),
      size: 'small',
    }).closed;
    if (input === undefined) return;
    await this.guarded(async () => {
      const { table } = await firstValueFrom(
        this.http.post<{ table: TableInfo }>('/api/tables', { label: input.label }),
      );
      this.list.update((list) => [...(list ?? []), table]);
    });
  }

  async rename(table: TableInfo): Promise<void> {
    const input = await this.dialogs.open<{ label: string }, { label: string }>(LabelDialog, {
      title: this.translate.t('tables.renameTitle'),
      size: 'small',
      data: { label: table.label },
    }).closed;
    if (input === undefined || input.label === table.label) return;
    await this.patch(table, { label: input.label });
  }

  toggle(table: TableInfo): Promise<void> {
    return this.patch(table, { active: !table.active });
  }

  async remove(table: TableInfo): Promise<void> {
    const yes = await this.dialogs.confirm({
      title: this.translate.t('tables.deleteTitle', { label: table.label }),
      confirmLabel: this.translate.t('tables.delete'),
      cancelLabel: this.translate.t('tables.cancel'),
      danger: true,
    });
    if (!yes) return;
    await this.guarded(async () => {
      await firstValueFrom(this.http.delete(`/api/tables/${table.id}`));
      this.list.update((list) => (list ?? []).filter((t) => t.id !== table.id));
    });
  }

  private readonly parentInjector = inject(Injector);
  private readonly rowInjectors = new Map<string, Injector>();

  /** The injector of one row's `list.row.controls` slot (cached per id, position and length). */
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

  /** Moves a table to another position and saves the order (`POST /api/tables/reorder`). */
  async move(from: number, to: number): Promise<void> {
    const list = this.list() ?? [];
    const order = moved(
      list.map((table) => table.id),
      from,
      to,
    );
    await this.guarded(async () => {
      await firstValueFrom(this.http.post('/api/tables/reorder', { orderedIds: order }));
      const byId = new Map(list.map((table) => [table.id, table]));
      this.list.set(order.map((id) => byId.get(id)!));
    });
  }

  private patch(table: TableInfo, change: Partial<TableInfo>): Promise<void> {
    return this.guarded(async () => {
      const { table: updated } = await firstValueFrom(
        this.http.patch<{ table: TableInfo }>(`/api/tables/${table.id}`, {
          ...change,
          ifRev: table.rev,
        }),
      );
      this.list.update((list) => (list ?? []).map((t) => (t.id === updated.id ? updated : t)));
    });
  }

  /** Runs a change and shows what went wrong; after a conflict the list is loaded again. */
  private async guarded(work: () => Promise<void>): Promise<void> {
    this.notice.set(null);
    try {
      await work();
    } catch (failure) {
      const code =
        failure instanceof HttpErrorResponse
          ? (failure.error as { error?: { code?: string } } | null)?.error?.code
          : undefined;
      this.notice.set((code !== undefined && MESSAGES[code]) || 'tables.saveFailed');
      if (code === 'tables.conflict' || code === 'tables.notFound') await this.load();
    }
  }
}
