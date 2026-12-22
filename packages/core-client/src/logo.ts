import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The name of the app as a logo (top bar, spec 11.2): four module blocks with the letters M, C, R
 * and S, drawn as paths so no font is needed. The blocks take the theme's accent colour, so light,
 * dark and a module's own tokens apply. It is only a drawing (`aria-hidden`): whoever shows it names
 * it, for example with `aria-label="MCRS"`. The same drawing with fixed colours is
 * `apps/client/public/logo.svg`, the tab icon (`favicon.svg`) has the same letters.
 */
@Component({
  selector: 'mcrs-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 70 16" aria-hidden="true" focusable="false">
      <g class="mcrs-logo-blocks">
        <rect x="0" width="16" height="16" rx="3.5" />
        <rect x="18" width="16" height="16" rx="3.5" />
        <rect x="36" width="16" height="16" rx="3.5" />
        <rect x="54" width="16" height="16" rx="3.5" />
      </g>
      <g class="mcrs-logo-letters">
        <path d="M0 8V0L4 4.5L8 0V8" transform="translate(4 4)" />
        <path d="M8 0H2Q0 0 0 2V6Q0 8 2 8H8" transform="translate(22 4)" />
        <path d="M0 8V0H6Q8 0 8 2Q8 4 6 4H0M4.5 4L8 8" transform="translate(40 4)" />
        <path d="M8 0H2Q0 0 0 2Q0 4 2 4H6Q8 4 8 6Q8 8 6 8H0" transform="translate(58 4)" />
      </g>
    </svg>
  `,
  styles: `
    :host {
      display: flex;
      min-width: 0;
    }
    svg {
      display: block;
      width: 6rem;
      max-width: 100%;
      height: auto;
    }
    .mcrs-logo-blocks {
      fill: var(--mcrs-color-accent);
    }
    .mcrs-logo-letters {
      fill: none;
      stroke: var(--mcrs-color-on-accent);
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
})
export class Logo {}
