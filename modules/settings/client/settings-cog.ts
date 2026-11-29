import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@mcrs/core-client';

/** The cog in the top bar (`shell.topbar.right`): opens the settings page. */
@Component({
  selector: 'mcrs-settings-cog',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="mcrs-settings-cog" routerLink="/settings" [attr.aria-label]="'settings.open' | t">
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
        <path
          fill="currentColor"
          d="M19.14 12.94a7.07 7.07 0 0 0 .05-.94 7.07 7.07 0 0 0-.05-.94l2.03-1.58a.48.48 0 0 0 .12-.61l-1.92-3.32a.48.48 0 0 0-.59-.21l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54A.48.48 0 0 0 13.93 2h-3.86a.48.48 0 0 0-.48.41l-.36 2.54a7.36 7.36 0 0 0-1.62.94l-2.39-.96a.48.48 0 0 0-.59.21L2.71 8.46a.47.47 0 0 0 .12.61l2.03 1.58a7.29 7.29 0 0 0 0 1.88l-2.03 1.58a.48.48 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.21l2.39-.96c.5.38 1.04.7 1.62.94l.36 2.54c.05.24.25.41.48.41h3.86c.24 0 .44-.17.48-.41l.36-2.54a7.36 7.36 0 0 0 1.62-.94l2.39.96c.22.08.47 0 .59-.21l1.92-3.32a.48.48 0 0 0-.12-.61l-2.03-1.58ZM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2Z"
        />
      </svg>
    </a>
  `,
  styles: `
    .mcrs-settings-cog {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: var(--mcrs-tap-target);
      height: var(--mcrs-tap-target);
      border-radius: var(--mcrs-radius);
      color: var(--mcrs-color-text);
    }
    .mcrs-settings-cog:hover,
    .mcrs-settings-cog:focus-visible {
      background: var(--mcrs-color-bg);
    }
  `,
})
export class SettingsCog {}
