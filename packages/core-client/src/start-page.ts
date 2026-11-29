import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The page at `/` while no module provides one. The login screen (auth module) takes over this
 * address later.
 */
@Component({
  selector: 'mcrs-start-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p class="mcrs-start">MCRS is running.</p>`,
  styles: `
    .mcrs-start {
      color: var(--mcrs-color-muted);
      text-align: center;
    }
  `,
})
export class StartPage {}
