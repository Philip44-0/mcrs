import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TILL_CLOSING, TranslatePipe } from '@mcrs/core-client';

/** A report covers at most a year: the first closing's report starts a year before it. */
const YEAR = 365 * 86_400_000;

/**
 * The link to the report of one closing of the till (slot `till.closing.links`, spec 13.6, 13.10):
 * the page with exactly that period in the address. The first closing has no start; its report
 * covers the year before it. Shown only when the till module is installed, which fills the slot.
 */
@Component({
  selector: 'mcrs-reports-closing-link',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a
    class="mcrs-reports-closing-link"
    routerLink="/admin/reports"
    [queryParams]="range"
    >{{ 'reports.closingLink' | t }}</a
  >`,
  styles: `
    .mcrs-reports-closing-link {
      display: inline-flex;
      align-items: center;
      min-height: var(--mcrs-tap-target);
      color: var(--mcrs-color-accent);
      font-weight: 600;
    }
  `,
})
export class ClosingReportLink {
  private readonly closing = inject(TILL_CLOSING);

  protected readonly range = {
    from: this.closing.from ?? new Date(new Date(this.closing.to).getTime() - YEAR).toISOString(),
    to: this.closing.to,
  };
}
