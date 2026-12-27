import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { GlobalSettings, LiveService, TranslatePipe, TranslateService } from '@mcrs/core-client';
import {
  OUTPUT_JOB_TYPES,
  type OutputDelivery,
  type OutputJobType,
  type OutputRule,
  type OutputTargetInfo,
} from '@mcrs/shared';
import { debounceTime, firstValueFrom } from 'rxjs';

interface Receipts {
  receiptOnPay: boolean;
  receiptOnNote: boolean;
  receiptCopies: number;
}

const RECEIPTS: Receipts = { receiptOnPay: true, receiptOnNote: true, receiptCopies: 1 };

/** The receipt settings in saved values; what is missing is the default. */
function receiptsOf(values: Record<string, unknown>): Receipts {
  return {
    receiptOnPay: values['receiptOnPay'] !== false,
    receiptOnNote: values['receiptOnNote'] !== false,
    receiptCopies: typeof values['receiptCopies'] === 'number' ? values['receiptCopies'] : 1,
  };
}

/**
 * `/admin/output` (spec 13.5): the installed targets (printers, displays), the routing rules (global
 * setting `rules` of the module), when a receipt is printed, and the latest deliveries with their
 * failures. The deliveries update live (`output.changed`).
 */
@Component({
  selector: 'mcrs-output-page',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-output" data-mcrs-module="output">
      <h1>{{ 'output.title' | t }}</h1>
      @if (notice(); as key) {
        <p class="mcrs-output-error" role="alert">{{ key | t }}</p>
      }

      <section class="mcrs-output-card">
        <h2>{{ 'output.targets' | t }}</h2>
        @if (targets().length === 0) {
          <p class="mcrs-output-hint">{{ 'output.noTargets' | t }}</p>
        } @else {
          <ul class="mcrs-output-list">
            @for (target of targets(); track target.id) {
              <li class="mcrs-output-target">
                <span class="mcrs-output-name">{{ target.id }}</span>
                <span class="mcrs-output-hint">{{
                  'output.accepts' | t: { kind: target.kind, jobs: jobNames(target.accepts) }
                }}</span>
              </li>
            }
          </ul>
        }
      </section>

      <section class="mcrs-output-card">
        <h2>{{ 'output.rules' | t }}</h2>
        <p class="mcrs-output-hint">{{ 'output.rulesHint' | t }}</p>
        @if (rules().length > 0) {
          <ul class="mcrs-output-list">
            @for (rule of rules(); track $index) {
              <li class="mcrs-output-rule">
                <span>{{
                  (rule.category ? 'output.ruleCategory' : 'output.ruleAll')
                    | t
                      : {
                          job: 'output.job.' + rule.job | t,
                          category: rule.category ?? '',
                          target: rule.target,
                        }
                }}</span>
                <button
                  type="button"
                  class="mcrs-output-remove"
                  [attr.aria-label]="'output.removeRule' | t"
                  [title]="'output.removeRule' | t"
                  [disabled]="saving()"
                  (click)="remove($index)"
                >
                  ✕
                </button>
              </li>
            }
          </ul>
        }
        <div class="mcrs-output-new">
          <label>
            <span>{{ 'output.job' | t }}</span>
            <select [value]="newJob()" (change)="newJob.set($any($event.target).value)">
              @for (job of jobTypes; track job) {
                <option [value]="job" [selected]="job === newJob()">
                  {{ 'output.job.' + job | t }}
                </option>
              }
            </select>
          </label>
          <label>
            <span>{{ 'output.category' | t }}</span>
            <input
              type="text"
              maxlength="100"
              [placeholder]="'output.categoryPlaceholder' | t"
              [value]="newCategory()"
              (input)="newCategory.set($any($event.target).value)"
            />
          </label>
          <label>
            <span>{{ 'output.target' | t }}</span>
            @if (targets().length > 0) {
              <select [value]="newTarget()" (change)="newTarget.set($any($event.target).value)">
                @for (target of targets(); track target.id) {
                  <option [value]="target.id" [selected]="target.id === newTarget()">
                    {{ target.id }}
                  </option>
                }
              </select>
            } @else {
              <input
                type="text"
                maxlength="64"
                [value]="newTarget()"
                (input)="newTarget.set($any($event.target).value)"
              />
            }
          </label>
          <button
            type="button"
            class="mcrs-output-button"
            [disabled]="saving() || newTarget().trim() === ''"
            (click)="add()"
          >
            {{ 'output.addRule' | t }}
          </button>
        </div>
      </section>

      <section class="mcrs-output-card">
        <h2>{{ 'output.receipts' | t }}</h2>
        <label class="mcrs-output-check">
          <input
            type="checkbox"
            class="mcrs-output-on-pay"
            [checked]="receipts().receiptOnPay"
            [disabled]="saving()"
            (change)="setReceipts({ receiptOnPay: $any($event.target).checked }, $event)"
          />
          {{ 'output.receiptOnPay' | t }}
        </label>
        <p class="mcrs-output-hint mcrs-output-fiscal">{{ 'output.receiptFiscal' | t }}</p>
        <label class="mcrs-output-check">
          <input
            type="checkbox"
            class="mcrs-output-on-note"
            [checked]="receipts().receiptOnNote"
            [disabled]="saving()"
            (change)="setReceipts({ receiptOnNote: $any($event.target).checked }, $event)"
          />
          {{ 'output.receiptOnNote' | t }}
        </label>
        <label class="mcrs-output-check">
          {{ 'output.receiptCopies' | t }}
          <select
            class="mcrs-output-copies"
            [disabled]="saving()"
            (change)="setReceipts({ receiptCopies: +$any($event.target).value }, $event)"
          >
            @for (n of copyChoices; track n) {
              <option [value]="n" [selected]="n === receipts().receiptCopies">{{ n }}</option>
            }
          </select>
        </label>
      </section>

      <section class="mcrs-output-card">
        <h2>{{ 'output.deliveries' | t }}</h2>
        @if (deliveries().length === 0) {
          <p class="mcrs-output-hint">{{ 'output.noDeliveries' | t }}</p>
        } @else {
          <ul class="mcrs-output-list">
            @for (delivery of deliveries(); track delivery.jobId) {
              <li
                class="mcrs-output-delivery"
                [class.mcrs-output-failed]="delivery.status === 'failed'"
              >
                <span class="mcrs-output-name">{{
                  (delivery.type === 'closing-report'
                    ? 'output.deliveryClosing'
                    : 'output.delivery'
                  )
                    | t
                      : {
                          job: 'output.job.' + delivery.type | t,
                          table: delivery.tableLabel,
                          target: delivery.target,
                        }
                }}</span>
                <span class="mcrs-output-hint">{{ time(delivery.createdAt) }}</span>
                @if (delivery.status === 'failed') {
                  <span>{{ 'output.failed' | t: { error: delivery.error ?? '' } }}</span>
                }
              </li>
            }
          </ul>
        }
      </section>
    </div>
  `,
  styles: `
    .mcrs-output {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-output h1,
    .mcrs-output h2 {
      margin: 0;
    }
    .mcrs-output-card {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
      padding: var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-output-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-output-error,
    .mcrs-output-failed {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-output-list {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-1);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-output-list li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
    }
    .mcrs-output-failed {
      border-color: var(--mcrs-color-danger) !important;
    }
    .mcrs-output-rule span {
      flex: 1;
    }
    .mcrs-output-name {
      font-weight: 600;
    }
    .mcrs-output-remove {
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      border: 0;
      background: transparent;
      color: var(--mcrs-color-danger);
      font: inherit;
      cursor: pointer;
    }
    .mcrs-output-check {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
    }
    .mcrs-output-check input {
      width: 1.25rem;
      height: 1.25rem;
    }
    .mcrs-output-check select {
      min-width: 4rem;
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-bg);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-output-new {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: var(--mcrs-space-2);
    }
    .mcrs-output-new label {
      display: flex;
      flex: 1 1 10rem;
      flex-direction: column;
      gap: var(--mcrs-space-1);
    }
    .mcrs-output-new select,
    .mcrs-output-new input {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-bg);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-output-button {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 0;
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    .mcrs-output-button:disabled {
      opacity: 0.5;
      cursor: default;
    }
  `,
})
export class OutputPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly settings = inject(GlobalSettings);
  private readonly translate = inject(TranslateService);

  protected readonly jobTypes = OUTPUT_JOB_TYPES;
  protected readonly copyChoices = [1, 2, 3, 4, 5];
  protected readonly receipts = signal<Receipts>(RECEIPTS);
  protected readonly targets = signal<OutputTargetInfo[]>([]);
  protected readonly rules = signal<OutputRule[]>([]);
  protected readonly deliveries = signal<OutputDelivery[]>([]);
  protected readonly notice = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly newJob = signal<OutputJobType>('order-ticket');
  protected readonly newCategory = signal('');
  protected readonly newTarget = signal('');

  constructor() {
    inject(LiveService)
      .changes('output.changed')
      .pipe(debounceTime(150), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => void this.loadDeliveries());
  }

  async ngOnInit(): Promise<void> {
    try {
      const [targets, settings] = await Promise.all([
        firstValueFrom(this.http.get<{ targets: OutputTargetInfo[] }>('/api/output/targets')),
        this.settings.get('output'),
      ]);
      this.targets.set(targets.targets);
      this.newTarget.set(targets.targets[0]?.id ?? '');
      this.rules.set((settings.values['rules'] as OutputRule[] | undefined) ?? []);
      this.receipts.set(receiptsOf(settings.values));
      await this.loadDeliveries();
    } catch {
      this.notice.set('output.loadFailed');
    }
  }

  protected jobNames(jobs: readonly OutputJobType[]): string {
    return jobs.map((job) => this.translate.t(`output.job.${job}`)).join(', ');
  }

  protected time(iso: string): string {
    return new Date(iso).toLocaleTimeString();
  }

  protected add(): Promise<void> {
    const category = this.newCategory().trim();
    const rule: OutputRule = {
      target: this.newTarget().trim(),
      job: this.newJob(),
      ...(category === '' ? {} : { category }),
    };
    return this.save([...this.rules(), rule], () => this.newCategory.set(''));
  }

  protected remove(index: number): Promise<void> {
    return this.save(this.rules().filter((_, i) => i !== index));
  }

  protected async setReceipts(change: Partial<Receipts>, event: Event): Promise<void> {
    const before = this.receipts();
    await this.save(this.rules(), undefined, { ...before, ...change });
    // The control shows what is saved, also when saving did not work.
    if (this.receipts() === before) {
      const control = event.target as HTMLInputElement | HTMLSelectElement;
      if (control instanceof HTMLSelectElement) control.value = String(before.receiptCopies);
      else
        control.checked = control.classList.contains('mcrs-output-on-pay')
          ? before.receiptOnPay
          : before.receiptOnNote;
    }
  }

  /** Saves all settings of the module; the receipt ones only where they differ from the default. */
  private async save(
    rules: OutputRule[],
    after?: () => void,
    receipts = this.receipts(),
  ): Promise<void> {
    this.saving.set(true);
    this.notice.set(null);
    const changed = Object.fromEntries(
      Object.entries(receipts).filter(([key, value]) => value !== RECEIPTS[key as keyof Receipts]),
    );
    try {
      const answer = await this.settings.save('output', { rules, ...changed });
      this.rules.set((answer.values['rules'] as OutputRule[] | undefined) ?? []);
      this.receipts.set(receiptsOf(answer.values));
      after?.();
    } catch {
      this.notice.set('output.saveFailed');
    } finally {
      this.saving.set(false);
    }
  }

  private async loadDeliveries(): Promise<void> {
    const answer = await firstValueFrom(
      this.http.get<{ deliveries: OutputDelivery[] }>('/api/output/deliveries'),
    );
    this.deliveries.set(answer.deliveries);
  }
}
