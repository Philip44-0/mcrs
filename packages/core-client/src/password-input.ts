import { ChangeDetectionStrategy, Component, ElementRef, inject, signal } from '@angular/core';
import { TranslatePipe } from './translate';

/**
 * A password field with an eye button on its right (spec 11.2): the password is visible only while
 * the button is held down (finger, mouse, Space or Enter). Put the input inside:
 * `<mcrs-password-input><input type="password" … /></mcrs-password-input>`. The input stays the
 * caller's own, with its form binding, autocomplete and styles.
 */
@Component({
  selector: 'mcrs-password-input',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'mcrs-password-input' },
  styles: `
    :host {
      position: relative;
      display: block;
    }
    /* Room for the eye; stronger than the callers' own input padding. */
    :host.mcrs-password-input ::ng-deep input {
      box-sizing: border-box;
      width: 100%;
      min-height: var(--mcrs-tap-target);
      padding-inline-end: var(--mcrs-tap-target);
    }
    /* Edge has an eye of its own, which would lie under ours. */
    :host ::ng-deep input::-ms-reveal {
      display: none;
    }
    .mcrs-password-eye {
      position: absolute;
      inset-block: 0;
      inset-inline-end: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      width: var(--mcrs-tap-target);
      padding: 0;
      border: 0;
      background: none;
      color: var(--mcrs-color-muted);
      cursor: pointer;
      touch-action: none;
      user-select: none;
      -webkit-touch-callout: none;
    }
    .mcrs-password-eye[aria-pressed='true'] {
      color: var(--mcrs-color-accent);
    }
  `,
  template: `
    <ng-content />
    <button
      type="button"
      class="mcrs-password-eye"
      [attr.aria-label]="'core.password.show' | t"
      [attr.title]="'core.password.show' | t"
      [attr.aria-pressed]="shown()"
      (pointerdown)="press($event)"
      (pointerup)="set(false)"
      (pointerleave)="set(false)"
      (pointercancel)="set(false)"
      (blur)="set(false)"
      (keydown)="key($event, true)"
      (keyup)="key($event, false)"
      (contextmenu)="$event.preventDefault()"
    >
      <svg
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    </button>
  `,
})
export class PasswordInput {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly shown = signal(false);

  /** Held down: show, and leave the focus (and the phone's keyboard) where it is. */
  protected press(event: Event): void {
    event.preventDefault();
    this.set(true);
  }

  protected key(event: Event, down: boolean): void {
    const { key } = event as KeyboardEvent;
    if (key !== ' ' && key !== 'Enter') return;
    event.preventDefault();
    this.set(down);
  }

  protected set(shown: boolean): void {
    const input = this.host.nativeElement.querySelector('input');
    if (input === null) return;
    input.type = shown ? 'text' : 'password';
    this.shown.set(shown);
  }
}
