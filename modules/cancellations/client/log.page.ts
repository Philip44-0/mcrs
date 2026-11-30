import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { TranslatePipe } from '@mcrs/core-client';
import type { CancelLogEntry } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** `/admin/cancellations` (spec 13.7): the audit log, newest first: what, how many, why, who, when. */
@Component({
  selector: 'mcrs-cancellations-log',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-cancel-log" data-mcrs-module="cancellations">
      <h1>{{ 'cancellations.logTitle' | t }}</h1>
      @if (failed()) {
        <p class="mcrs-cancel-log-error" role="alert">{{ 'cancellations.logFailed' | t }}</p>
      } @else if (entries().length === 0) {
        <p class="mcrs-cancel-log-hint">{{ 'cancellations.logEmpty' | t }}</p>
      } @else {
        <ul class="mcrs-cancel-log-list">
          @for (entry of entries(); track entry.id) {
            <li class="mcrs-cancel-log-entry">
              <span class="mcrs-cancel-log-what">{{ entry.qty }} × {{ entry.name }}</span>
              <span class="mcrs-cancel-log-sum">−{{ money(entry.qty * entry.priceCents) }}</span>
              <span class="mcrs-cancel-log-reason">{{ entry.reason }}</span>
              <span class="mcrs-cancel-log-who"
                >{{ entry.userName }} · {{ time(entry.cancelledAt) }}</span
              >
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: `
    .mcrs-cancel-log {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-cancel-log h1 {
      margin: 0;
    }
    .mcrs-cancel-log-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-cancel-log-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-cancel-log-list {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-cancel-log-entry {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: var(--mcrs-space-1) var(--mcrs-space-2);
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-cancel-log-what {
      font-weight: 600;
    }
    .mcrs-cancel-log-reason,
    .mcrs-cancel-log-who {
      grid-column: 1 / -1;
    }
    .mcrs-cancel-log-who {
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
    }
  `,
})
export class CancellationsLogPage implements OnInit {
  private readonly http = inject(HttpClient);
  protected readonly entries = signal<CancelLogEntry[]>([]);
  protected readonly failed = signal(false);

  async ngOnInit(): Promise<void> {
    try {
      const answer = await firstValueFrom(
        this.http.get<{ entries: CancelLogEntry[] }>('/api/cancellations/log'),
      );
      this.entries.set(answer.entries);
    } catch {
      this.failed.set(true);
    }
  }

  protected money(cents: number): string {
    return (cents / 100).toFixed(2);
  }

  protected time(iso: string): string {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  }
}
