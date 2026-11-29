import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SlotOutlet } from './slots';

/**
 * The frame around every page (spec 11.2): a top bar with the slots `shell.topbar.left` and
 * `shell.topbar.right`, and the page of the current route below it. Mobile first: the bar stays at
 * the top, respects the safe-area insets of phones, and its buttons are at least 44 px.
 */
@Component({
  selector: 'mcrs-shell',
  imports: [RouterOutlet, SlotOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="mcrs-topbar">
      <mcrs-slot class="mcrs-topbar-side" name="shell.topbar.left" />
      <span class="mcrs-topbar-title">MCRS</span>
      <mcrs-slot class="mcrs-topbar-side mcrs-topbar-end" name="shell.topbar.right" />
    </header>
    <main class="mcrs-page">
      <router-outlet />
    </main>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 100dvh;
    }
    .mcrs-topbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
      padding: var(--mcrs-space-1) max(var(--mcrs-space-2), env(safe-area-inset-right))
        var(--mcrs-space-1) max(var(--mcrs-space-2), env(safe-area-inset-left));
      padding-top: max(var(--mcrs-space-1), env(safe-area-inset-top));
      background: var(--mcrs-color-surface);
      border-bottom: 1px solid var(--mcrs-color-border);
    }
    .mcrs-topbar-side {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-1);
      min-width: var(--mcrs-tap-target);
    }
    .mcrs-topbar-end {
      justify-content: flex-end;
    }
    .mcrs-topbar-title {
      flex: 1;
      text-align: center;
      font-weight: 600;
    }
    .mcrs-page {
      flex: 1;
      padding: var(--mcrs-space-3) max(var(--mcrs-space-3), env(safe-area-inset-right))
        max(var(--mcrs-space-3), env(safe-area-inset-bottom))
        max(var(--mcrs-space-3), env(safe-area-inset-left));
      width: 100%;
      max-width: 64rem;
      margin: 0 auto;
    }
  `,
})
export class ShellComponent {}
