import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TILL_CLOSING, TranslatePipe } from '@mcrs/core-client';

/**
 * What the module adds to a closing of the till (slot `till.closing.figures`, spec 13.7, 13.10):
 * the pieces cancelled in the period and their value. Nothing for a closing without these figures
 * (made while the module was not installed).
 */
@Component({
  selector: 'mcrs-cancellations-closing-figures',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (figures(); as figures) {
      <span class="mcrs-cancel-figures">{{
        'cancellations.figures' | t: { count: figures.count, value: figures.value }
      }}</span>
    }
  `,
  styles: `
    .mcrs-cancel-figures {
      color: var(--mcrs-color-muted);
    }
  `,
})
export class ClosingFigures {
  private readonly closing = inject(TILL_CLOSING);

  protected readonly figures = computed(() => {
    const raw = this.closing.figures['cancellations'] as
      { count?: unknown; cents?: unknown } | undefined;
    if (typeof raw?.count !== 'number' || typeof raw.cents !== 'number') return null;
    return { count: raw.count, value: (raw.cents / 100).toFixed(2) };
  });
}
