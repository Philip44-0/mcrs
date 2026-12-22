import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterOutlet,
  type ActivatedRouteSnapshot,
} from '@angular/router';
import { AREA_START, areaOfUrl, type GuardedArea } from './areas';
import { HandshakeService } from './handshake';
import { LiveService } from './live';
import { Logo } from './logo';
import { MismatchScreen } from './mismatch-screen';
import { SlotOutlet } from './slots';

/** The module of the page that is shown: `data.module` of the deepest route (null for core pages). */
function moduleOf(root: ActivatedRouteSnapshot): string | null {
  let route = root;
  while (route.firstChild !== null) route = route.firstChild;
  const module: unknown = route.data['module'];
  return typeof module === 'string' ? module : null;
}

/**
 * The frame around every page (spec 11.2): a top bar with the slots `shell.topbar.left` and
 * `shell.topbar.right`, and the page of the current route below it, or the mismatch screen instead
 * when the handshake found that client and server do not match (spec 9). Below the page the slot
 * `shell.bottom` sticks to the bottom of the screen (for the bill bar), above the safe-area inset. Mobile first: the bar stays at
 * the top, respects the safe-area insets of phones, and its buttons are at least 44 px.
 */
@Component({
  selector: 'mcrs-shell',
  imports: [Logo, MismatchScreen, RouterLink, RouterOutlet, SlotOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="mcrs-topbar">
      <mcrs-slot class="mcrs-topbar-side" name="shell.topbar.left" />
      <a class="mcrs-topbar-title" aria-label="MCRS" [routerLink]="home()"><mcrs-logo /></a>
      <mcrs-slot class="mcrs-topbar-side mcrs-topbar-end" name="shell.topbar.right" />
    </header>
    <main class="mcrs-page" [attr.data-mcrs-module]="pageModule()">
      @if (handshake.showMismatch()) {
        <mcrs-mismatch-screen />
      } @else {
        <router-outlet />
      }
    </main>
    @if (!handshake.showMismatch()) {
      <mcrs-slot class="mcrs-bottombar" name="shell.bottom" />
    }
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
      align-self: stretch;
      display: flex;
      align-items: center;
      justify-content: center;
      min-width: 0;
      color: inherit;
      text-decoration: none;
    }
    .mcrs-bottombar {
      position: sticky;
      bottom: 0;
      z-index: 10;
      display: block;
    }
    .mcrs-bottombar:empty {
      display: none;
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
export class ShellComponent {
  protected readonly handshake = inject(HandshakeService);
  /** Started with the app: it connects while somebody is logged in (spec 10, "Realtime"). */
  protected readonly live = inject(LiveService);
  /**
   * The module of the current page, on `<main>` as `data-mcrs-module` (spec 11.4): a module's CSS reaches
   * its pages with `[data-mcrs-module="<id>"]`, also to override tokens there.
   */
  protected readonly pageModule = signal<string | null>(null);
  private readonly starts = inject(AREA_START, { optional: true }) ?? {};
  /** The area of the current page, or of the last page in an area (on /settings, for example). */
  private readonly area = signal<GuardedArea | null>(null);
  /** Where the logo ("MCRS") leads: the start page of that area, or `/` before any area. */
  protected readonly home = computed(() => {
    const area = this.area();
    return area === null ? '/' : (this.starts[area] ?? `/${area}`);
  });

  constructor() {
    const router = inject(Router);
    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (!(event instanceof NavigationEnd)) return;
      this.pageModule.set(moduleOf(router.routerState.snapshot.root));
      const area = areaOfUrl(event.urlAfterRedirects);
      if (area !== null) this.area.set(area);
    });
  }
}
