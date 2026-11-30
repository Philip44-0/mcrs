import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  NavigationEnd,
  NavigationStart,
  Router,
  type ActivatedRouteSnapshot,
} from '@angular/router';
import { TranslatePipe } from '@mcrs/core-client';

/**
 * How many pages of this app lie behind the current one in the browser's history. A new page adds
 * one, the browser's back button takes one away, a page that replaces the current one changes
 * nothing. With 0, going back would leave the app (the page was opened directly, or reloaded).
 */
@Injectable({ providedIn: 'root' })
export class AppHistory {
  readonly depth = signal(0);
  private trigger: 'imperative' | 'popstate' | 'hashchange' = 'imperative';
  private first = true;

  constructor() {
    const router = inject(Router);
    this.first = !router.navigated; // started late: the first page is behind us already
    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) this.trigger = event.navigationTrigger ?? 'imperative';
      if (!(event instanceof NavigationEnd)) return;
      if (this.first) {
        this.first = false; // the page the app was opened with
        return;
      }
      if (this.trigger === 'popstate') this.depth.update((depth) => Math.max(0, depth - 1));
      else if (!router.lastSuccessfulNavigation()?.extras.replaceUrl)
        this.depth.update((depth) => depth + 1);
    });
  }
}

/** Pages that are a start: no back button there. */
const ROOTS = new Set(['/', '/login', '/admin', '/waiter', '/display']);

/** The deepest route of a snapshot, with the parameters of every level on the way. */
function deepest(root: ActivatedRouteSnapshot): {
  route: ActivatedRouteSnapshot;
  params: Record<string, string>;
} {
  let route = root;
  const params: Record<string, string> = { ...root.params };
  while (route.firstChild !== null) {
    route = route.firstChild;
    Object.assign(params, route.params);
  }
  return { route, params };
}

/**
 * Where "back" leads when there is no page of the app behind this one: the route's `data.parent`
 * (`:name` is filled in from the address, for example `/waiter/t/:tableId`), else the home page of the
 * area, else nowhere (null).
 */
export function parentOf(url: string, root: ActivatedRouteSnapshot): string | null {
  const path = url.split(/[?#]/)[0] ?? url;
  if (ROOTS.has(path)) return null;
  const { route, params } = deepest(root);
  const parent: unknown = route.data['parent'];
  if (typeof parent === 'string')
    return parent.replace(/:([A-Za-z]\w*)/g, (match, name: string) =>
      params[name] === undefined ? match : encodeURIComponent(params[name]),
    );
  const area = /^\/(admin|waiter|display)\//.exec(path)?.[1];
  return area === undefined ? null : `/${area}`;
}

/** `data.back` of the shown page: 'history' when it wants to return where it was opened from. */
function backOf(root: ActivatedRouteSnapshot): string | null {
  const { route } = deepest(root);
  const back: unknown = route.data['back'];
  return typeof back === 'string' ? back : null;
}

/**
 * The visible back button (slot `shell.topbar.left`, spec 11.3). It goes one level up, to the page's
 * parent (`data.parent`), not to the page before. Pages with `data.back: 'history'` (the bill) go back
 * in the history while a page of this app lies behind. On start pages it is not shown. Without this
 * module the browser's own back button still goes back in the history.
 */
@Component({
  selector: 'mcrs-back-button',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (visible()) {
      <button
        type="button"
        class="mcrs-back-button"
        [attr.aria-label]="'back-button.back' | t"
        (click)="back()"
      >
        <span aria-hidden="true">‹</span>
        <span class="mcrs-back-text">{{ 'back-button.back' | t }}</span>
      </button>
    }
  `,
  styles: `
    .mcrs-back-button {
      display: inline-flex;
      align-items: center;
      gap: var(--mcrs-space-1);
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2) 0 var(--mcrs-space-1);
      border: 0;
      border-radius: var(--mcrs-radius);
      background: transparent;
      color: var(--mcrs-color-accent);
      font: inherit;
      font-size: 1.125rem;
    }
    .mcrs-back-button > span:first-child {
      font-size: 1.75rem;
      line-height: 1;
    }
  `,
})
export class BackButton {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly history = inject(AppHistory);
  private readonly url = signal(this.router.url);

  /** Where a tap leads without history (null: nowhere). */
  private readonly parent = computed(() =>
    parentOf(this.url(), this.router.routerState.snapshot.root),
  );
  protected readonly visible = computed(() => {
    const path = this.url().split(/[?#]/)[0] ?? '';
    return !ROOTS.has(path) && (this.history.depth() > 0 || this.parent() !== null);
  });

  constructor() {
    this.router.events
      .pipe(takeUntilDestroyed())
      .subscribe(
        (event) => event instanceof NavigationEnd && this.url.set(event.urlAfterRedirects),
      );
  }

  /**
   * One level up: to the page's parent (sub-category, then its category, then the table's menu, then
   * the table list), whatever the history holds. The parent replaces the current entry, so tapping
   * back many times does not pile up history. The history is used only by pages without a parent
   * (such as /settings) and by pages that ask for it with `data.back: 'history'` (the bill returns
   * to the menu page the waiter came from) while a page of the app lies behind.
   */
  back(): void {
    const parent = this.parent();
    const viaHistory =
      this.history.depth() > 0 &&
      (parent === null || backOf(this.router.routerState.snapshot.root) === 'history');
    if (viaHistory) this.location.back();
    else if (parent !== null) void this.router.navigateByUrl(parent, { replaceUrl: true });
  }
}
