import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { TranslatePipe } from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';

interface DailySpecial {
  dish: string;
  priceCents: number;
}

/**
 * Today's special on the waiter's home page (slot `area.menu.waiter`). Shows nothing while there is
 * none, or when it cannot be loaded: a missing special must never get in the way of ordering.
 */
@Component({
  selector: 'mcrs-daily-special-card',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (special(); as special) {
      <p class="mcrs-daily-special" role="status">
        <span class="mcrs-daily-special-label">{{ 'daily-special.today' | t }}</span>
        <span class="mcrs-daily-special-dish">{{ special.dish }}</span>
        @if (special.priceCents > 0) {
          <span class="mcrs-daily-special-price">{{ price(special.priceCents) }}</span>
        }
      </p>
    }
  `,
  styles: `
    .mcrs-daily-special {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: var(--mcrs-space-1) var(--mcrs-space-2);
      margin: 0;
      padding: var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-daily-special-label {
      flex-basis: 100%;
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
    }
    .mcrs-daily-special-dish {
      flex: 1;
      font-weight: 700;
    }
  `,
})
export class SpecialCard implements OnInit {
  private readonly http = inject(HttpClient);
  protected readonly special = signal<DailySpecial | null>(null);

  async ngOnInit(): Promise<void> {
    try {
      const answer = await firstValueFrom(
        this.http.get<{ special: DailySpecial | null }>('/api/daily-special/today'),
      );
      this.special.set(answer.special);
    } catch {
      // No special shown: the rest of the page works as before.
    }
  }

  protected price(cents: number): string {
    return (cents / 100).toFixed(2);
  }
}
