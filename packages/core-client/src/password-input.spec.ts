import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { PasswordInput } from './password-input';
import { provideTranslations } from './translate';

@Component({
  imports: [PasswordInput, ReactiveFormsModule],
  template: `<form>
    <mcrs-password-input><input type="password" [formControl]="password" /></mcrs-password-input>
  </form>`,
})
class Host {
  readonly password = new FormControl('secret');
}

function open() {
  TestBed.configureTestingModule({
    providers: [provideTranslations({ 'core.password.show': 'Show password' })],
  });
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const input = element.querySelector('input')!;
  const eye = element.querySelector('button')!;
  const fire = (event: Event) => {
    eye.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  };
  return { fixture, input, eye, fire };
}

describe('the password input', () => {
  it('has an eye after the field, which does not submit the form', () => {
    const { input, eye } = open();
    expect(input.type).toBe('password');
    expect(eye.type).toBe('button');
    expect(eye.getAttribute('aria-label')).toBe('Show password');
    expect(input.compareDocumentPosition(eye) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the password only while the eye is held down', () => {
    const { input, fire } = open();
    for (const release of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) {
      fire(new Event('pointerdown', { cancelable: true }));
      expect(input.type).toBe('text');
      fire(new Event(release));
      expect(input.type).toBe('password');
    }
  });

  it('works the same with Space and Enter on the keyboard, and with nothing else', () => {
    const { input, fire } = open();
    for (const key of [' ', 'Enter']) {
      const down = fire(new KeyboardEvent('keydown', { key, cancelable: true }));
      expect(down.defaultPrevented).toBe(true);
      expect(input.type).toBe('text');
      fire(new KeyboardEvent('keyup', { key }));
      expect(input.type).toBe('password');
    }
    const tab = fire(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
    expect(tab.defaultPrevented).toBe(false);
    expect(input.type).toBe('password');
  });

  it('keeps the focus in the field, opens no menu on a long press, leaves the value alone', () => {
    const { fixture, input, fire } = open();
    expect(fire(new Event('pointerdown', { cancelable: true })).defaultPrevented).toBe(true);
    expect(fire(new Event('contextmenu', { cancelable: true })).defaultPrevented).toBe(true);
    expect(input.value).toBe('secret');
    expect(fixture.componentInstance.password.value).toBe('secret');
  });
});
