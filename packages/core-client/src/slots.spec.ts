import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideClientModules } from './client-module';
import { SHELL_TOPBAR_LEFT, SHELL_TOPBAR_RIGHT, SlotOutlet, slotToken } from './slots';

@Component({ selector: 'test-back', template: '<button>back</button>' })
class Back {}

@Component({ selector: 'test-cog', template: '<button>cog</button>' })
class Cog {}

@Component({ selector: 'test-help', template: '<button>help</button>' })
class Help {}

@Component({
  imports: [SlotOutlet],
  template: `<mcrs-slot name="shell.topbar.right" /><mcrs-slot name="nobody.uses.this" />`,
})
class Host {}

function render() {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('slots', () => {
  it('are injection tokens with multi providers, one per name', () => {
    expect(slotToken('shell.topbar.left')).toBe(SHELL_TOPBAR_LEFT);
    expect(slotToken('shell.topbar.right')).toBe(SHELL_TOPBAR_RIGHT);
    expect(slotToken('area.menu.admin')).toBe(slotToken('area.menu.admin'));
    expect(String(slotToken('area.menu.admin'))).toContain('area.menu.admin');
  });

  it('render what the modules contribute, in their order', () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([
          { id: 'settings', slots: [{ slot: 'shell.topbar.right', component: Cog, order: 20 }] },
          {
            id: 'help',
            slots: [
              { slot: 'shell.topbar.right', component: Help, order: 10 },
              { slot: 'shell.topbar.left', component: Back },
            ],
          },
        ]),
      ],
    });

    const element = render();

    const buttons = [...element.querySelectorAll('mcrs-slot[name="shell.topbar.right"] button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['help', 'cog']);
    expect(element.textContent).not.toContain('back'); // contributed to another slot
  });

  it('put every contribution into the scope of its module (data-mcrs-module)', () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([
          { id: 'settings', slots: [{ slot: 'shell.topbar.right', component: Cog }] },
          { id: 'help', slots: [{ slot: 'shell.topbar.right', component: Help }] },
        ]),
      ],
    });

    const element = render();

    const scoped = [...element.querySelectorAll('mcrs-slot [data-mcrs-module]')].map((e) => [
      e.getAttribute('data-mcrs-module'),
      e.textContent,
    ]);
    expect(scoped).toEqual([
      ['settings', 'cog'],
      ['help', 'help'],
    ]);
  });

  it('render nothing for a slot that no installed module contributes to', () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([])] });

    const element = render();

    expect(element.querySelector('mcrs-slot[name="nobody.uses.this"]')?.children).toHaveLength(0);
  });
});
