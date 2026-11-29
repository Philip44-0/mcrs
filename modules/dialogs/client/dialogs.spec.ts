import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DIALOG_REF, DIALOG_SERVICE, provideClientModules } from '@mcrs/core-client';
import type { DialogRef, DialogService } from '@mcrs/shared';
import dialogs from './index';

@Component({
  selector: 'test-edit-item',
  template: `
    <p class="data">{{ data.name }}</p>
    <input class="first" />
    <button type="button" class="save" (click)="ref.close('saved ' + data.name)">Save</button>
  `,
})
class EditItem {
  readonly data = inject(DIALOG_DATA) as { name: string };
  readonly ref = inject(DIALOG_REF) as DialogRef<string>;
}

/** The app with the dialogs module; returns the service as other modules get it. */
let started: DialogService | undefined;
function start(): DialogService {
  TestBed.configureTestingModule({ providers: [provideClientModules([dialogs])] });
  started = TestBed.inject(DIALOG_SERVICE);
  return started;
}

const overlay = () => document.querySelector<HTMLElement>('.cdk-overlay-container');
const panel = () => document.querySelector<HTMLElement>('.mcrs-dialog-panel');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function pressEscape() {
  const target = document.activeElement ?? document.body;
  // The CDK still reads keyCode (27) for Escape.
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
}

describe('the dialogs module (dialog@1)', () => {
  afterEach(() => {
    started?.close();
    started = undefined;
    overlay()?.replaceChildren();
  });

  it('opens a component with data, a title and a close button, and returns its result', async () => {
    const service = start();

    const ref = service.open<string, { name: string }>(EditItem, {
      title: 'Edit item',
      data: { name: 'Soup' },
    });
    await tick();

    const dialog = panel()!;
    expect(dialog.querySelector('.data')?.textContent).toBe('Soup');
    expect(dialog.querySelector('h2')?.textContent).toContain('Edit item');
    const container = dialog.closest('[role="dialog"]') ?? dialog.querySelector('[role="dialog"]');
    expect(container?.getAttribute('aria-modal')).toBe('true');
    expect(dialog.querySelector('button.mcrs-dialog-close')?.getAttribute('aria-label')).toBe(
      'Close',
    );

    dialog.querySelector<HTMLButtonElement>('.save')!.click();
    expect(await ref.closed).toBe('saved Soup');
    await tick();
    expect(panel()).toBeNull();
  });

  it('closes with Escape, with a click on the backdrop and with the close button (result undefined)', async () => {
    const service = start();

    const first = service.open(EditItem, { data: { name: 'A' } });
    await tick();
    pressEscape();
    expect(await first.closed).toBeUndefined();

    const second = service.open(EditItem, { data: { name: 'B' } });
    await tick();
    document.querySelector<HTMLElement>('.cdk-overlay-backdrop')!.click();
    expect(await second.closed).toBeUndefined();

    const third = service.open(EditItem, { data: { name: 'C' } });
    await tick();
    panel()!.querySelector<HTMLButtonElement>('button.mcrs-dialog-close')!.click();
    expect(await third.closed).toBeUndefined();
  });

  it('stays open on Escape and backdrop click when it is not dismissible', async () => {
    const service = start();

    const ref = service.open(EditItem, { data: { name: 'A' }, dismissible: false });
    await tick();
    pressEscape();
    document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
    await tick();

    expect(panel()).not.toBeNull();
    expect(panel()!.querySelector('button.mcrs-dialog-close')).toBeNull();
    ref.close('done');
    expect(await ref.closed).toBe('done');
  });

  it('moves the focus into the dialog and gives it back afterwards', async () => {
    const service = start();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const ref = service.open(EditItem, { data: { name: 'A' } });
    await tick();
    await tick();
    expect(panel()!.contains(document.activeElement)).toBe(true);
    // The first field of the content, not the close button in the header.
    expect(document.activeElement?.classList).toContain('first');

    ref.close();
    await ref.closed;
    await tick();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('asks a yes/no question with confirm()', async () => {
    const service = start();

    const yes = service.confirm({
      title: 'Delete "Soup"?',
      message: 'This cannot be undone.',
      danger: true,
      confirmLabel: 'Delete',
    });
    await tick();
    const buttons = [
      ...panel()!.querySelectorAll<HTMLButtonElement>('.mcrs-dialog-actions button'),
    ];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Cancel', 'Delete']);
    expect(buttons[1]!.classList).toContain('mcrs-dialog-danger');
    expect(panel()!.textContent).toContain('This cannot be undone.');
    buttons[1]!.click();
    expect(await yes).toBe(true);

    const no = service.confirm({ title: 'Sure?' });
    await tick();
    expect(
      [...panel()!.querySelectorAll('.mcrs-dialog-actions button')].map((b) =>
        b.textContent?.trim(),
      ),
    ).toEqual(['Cancel', 'OK']);
    pressEscape();
    expect(await no).toBe(false);
  });

  it('closes the dialog on top with close()', async () => {
    const service = start();
    const below = service.open(EditItem, { data: { name: 'below' } });
    const top = service.open(EditItem, { data: { name: 'top' } });
    await tick();

    service.close('from outside');

    expect(await top.closed).toBe('from outside');
    await tick();
    expect(document.querySelectorAll('.mcrs-dialog-panel')).toHaveLength(1);
    below.close();
    await below.closed;
  });

  it('is a full-width sheet on small screens (styles of the module)', () => {
    const css = (dialogs.styles ?? []).join('\n');

    expect(css).toContain('.cdk-overlay-container'); // the CDK's overlay styles come with the module
    expect(css).toMatch(/@media \(max-width: 40rem\)[\s\S]*\.mcrs-dialog-panel[\s\S]*width: 100%/);
    expect(css).toContain('safe-area-inset-bottom');
  });
});
