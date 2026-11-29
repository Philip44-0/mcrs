import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslatePipe } from './translate';

/**
 * The page at `/` while no module provides one. The login screen (auth module) takes over this
 * address later.
 */
@Component({
  selector: 'mcrs-start-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `<p class="mcrs-start">{{ 'core.start' | t }}</p>`,
  styles: `
    .mcrs-start {
      color: var(--mcrs-color-muted);
      text-align: center;
    }
  `,
})
export class StartPage {}
