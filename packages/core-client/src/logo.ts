import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The logo with the name (top bar, spec 11.2): the mark of the app (a register with its receipt and
 * four modules, on a dark blue square) with "MCRS" beside it. Everything is drawn as paths, so no font
 * is needed and it is sharp at every size. The name takes the text colour around it, so it reads in
 * light and dark. It is only a drawing (`aria-hidden`): whoever shows it names it, for example with
 * `aria-label="MCRS"`. The mark here is the small one of the tab icon (`favicon.svg`); the detailed
 * drawings are `logo.svg`, `logo-square.svg` and `logo-mark.svg` in `apps/client/public`.
 */
@Component({
  selector: 'mcrs-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 112 32" aria-hidden="true" focusable="false">
      <g class="mcrs-logo-mark">
        <rect width="32" height="32" rx="6" fill="#022050" />
        <path fill="#fff" d="M6 13V6Q6 4 8 4H16V13Z" />
        <g fill="#8497b2">
          <rect x="8" y="6" width="6" height="1.5" rx="0.75" />
          <rect x="8" y="9" width="5" height="1.5" rx="0.75" />
        </g>
        <path fill="#fff" d="M6 12H16L20 22H2Z" />
        <rect x="2" y="24" width="18" height="4" rx="1.5" fill="#fff" />
        <path fill="#022050" d="M8 14H14L15 18H7Z" />
        <rect x="14" y="20" width="4" height="2" rx="0.5" fill="#ffab2e" />
        <g fill="#12d9ff">
          <rect x="20" y="8" width="4" height="4" rx="1" />
          <rect x="26" y="6" width="4" height="4" rx="1" />
          <rect x="20" y="14" width="4" height="4" rx="1" />
          <rect x="26" y="12" width="4" height="4" rx="1" />
        </g>
      </g>
      <g
        class="mcrs-logo-name"
        fill-rule="evenodd"
        transform="translate(39 7) scale(0.126) translate(-236 -602)"
      >
        <path d="M236 745V602H284L319 687L354 602H402V745H369V651L334 745H304L269 651V745Z" />
        <path
          d="M553 639L521 654C514 638 502 630 489 630C470 630 457 648 457 673C457 699 470 716 489 716C503 716 515 708 521 692L553 707C541 733 518 747 488 747C449 747 422 717 422 673C422 630 449 600 489 600C519 600 541 614 553 639Z"
        />
        <path
          d="M574 602H641C673 602 691 620 691 649C691 669 682 683 665 690L695 745H655L631 698H608V745H574ZM608 630V671H635C649 671 656 663 656 650C656 637 649 630 635 630Z"
        />
        <path
          d="M801 628L773 643C768 633 761 628 751 628C740 628 734 633 734 640C734 649 743 652 759 656C790 663 806 675 806 702C806 730 783 747 752 747C722 747 700 733 694 709L725 697C729 710 739 717 752 717C764 717 772 713 772 705C772 696 763 693 745 688C716 681 701 668 701 642C701 616 722 600 751 600C775 600 792 610 801 628Z"
        />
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
      width: 6.5rem;
      max-width: 100%;
      height: auto;
    }
    .mcrs-logo-name {
      fill: currentColor;
    }
  `,
})
export class Logo {}
