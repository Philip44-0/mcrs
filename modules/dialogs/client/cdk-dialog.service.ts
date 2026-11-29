import { Dialog, type DialogRef as CdkDialogRef } from '@angular/cdk/dialog';
import { Injectable, Injector, inject } from '@angular/core';
import { DIALOG_DATA, DIALOG_REF } from '@mcrs/core-client';
import type { ConfirmOptions, DialogOptions, DialogRef, DialogService } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { ConfirmDialog } from './confirm-dialog';
import { DialogFrame, type FrameData } from './dialog-frame';

let nextId = 0;

const BODY_FOCUS = ['input', 'select', 'textarea', 'button', '[tabindex]:not([tabindex="-1"])']
  .map((selector) => `.mcrs-dialog-body ${selector}:not([disabled])`)
  .join(', ');

/**
 * The default implementation of `dialog@1` (spec 11.6), on the Angular CDK Dialog: a modal with a
 * focus trap (the focus moves into the dialog and comes back to where it was afterwards), Escape and
 * a click on the backdrop close it unless it is not dismissible. On small screens every dialog is a
 * full-width sheet at the bottom (see the module's styles).
 */
@Injectable()
export class CdkDialogService implements DialogService {
  private readonly cdk = inject(Dialog);
  private readonly injector = inject(Injector);
  private readonly open_: Array<CdkDialogRef<unknown>> = [];

  open<R = unknown, D = unknown>(component: unknown, options: DialogOptions<D> = {}): DialogRef<R> {
    const dismissible = options.dismissible ?? true;
    const titleId = `mcrs-dialog-title-${++nextId}`;
    let cdkRef!: CdkDialogRef<R, DialogFrame>;

    const ref: DialogRef<R> = {
      closed: undefined as never,
      close: (result?: R) => cdkRef.close(result),
    };
    const injector = Injector.create({
      parent: this.injector,
      providers: [
        { provide: DIALOG_DATA, useValue: options.data },
        { provide: DIALOG_REF, useValue: ref },
      ],
    });
    const frame: FrameData = { component, title: options.title, titleId, dismissible, injector };

    cdkRef = this.cdk.open<R, FrameData, DialogFrame>(DialogFrame, {
      data: frame,
      disableClose: !dismissible,
      hasBackdrop: true,
      backdropClass: 'mcrs-dialog-backdrop',
      panelClass: ['mcrs-dialog-panel', `mcrs-dialog-${options.size ?? 'medium'}`],
      ariaModal: true,
      ariaLabelledBy: options.title === undefined ? null : titleId,
      // The first field or button of the content, not the close button in the header: so a form can be
      // typed into at once, and Enter does not close the dialog.
      autoFocus: BODY_FOCUS,
      restoreFocus: true,
    });
    this.open_.push(cdkRef as CdkDialogRef<unknown>);
    (ref as { closed: Promise<R | undefined> }).closed = firstValueFrom(cdkRef.closed).finally(
      () => {
        const index = this.open_.indexOf(cdkRef as CdkDialogRef<unknown>);
        if (index !== -1) this.open_.splice(index, 1);
      },
    );
    return ref;
  }

  async confirm(options: ConfirmOptions): Promise<boolean> {
    const ref = this.open<boolean, ConfirmOptions>(ConfirmDialog, {
      title: options.title,
      data: options,
      size: 'small',
    });
    return (await ref.closed) === true;
  }

  close(result?: unknown): void {
    this.open_.at(-1)?.close(result);
  }
}
