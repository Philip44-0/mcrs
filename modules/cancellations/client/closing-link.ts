import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TILL_CLOSING, TranslatePipe } from '@mcrs/core-client';

/**
 * The link to the cancellations of one closing of the till (slot `till.closing.links`, spec 13.7,
 * 13.10): the log with exactly that period in the address. The first closing has no start, so its
 * link has only `to` (everything until then). Shown only when the till module is installed, which
 * fills the slot.
 */
@Component({
  selector: 'mcrs-cancellations-closing-link',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a
    class="mcrs-cancellations-closing-link"
    routerLink="/admin/cancellations"
    [queryParams]="range"
    >{{ 'cancellations.closingLink' | t }}</a
  >`,
  styles: `
    .mcrs-cancellations-closing-link {
      display: inline-flex;
      align-items: center;
      min-height: var(--mcrs-tap-target);
      color: var(--mcrs-color-accent);
      font-weight: 600;
    }
  `,
})
export class ClosingLogLink {
  private readonly closing = inject(TILL_CLOSING);

  protected readonly range: { from?: string; to: string } =
    this.closing.from === null
      ? { to: this.closing.to }
      : { from: this.closing.from, to: this.closing.to };
}
