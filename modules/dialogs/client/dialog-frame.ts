import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, Injector, inject } from '@angular/core';
import { DIALOG_DATA as CDK_DATA, DialogRef as CdkDialogRef } from '@angular/cdk/dialog';
import { TranslatePipe } from '@mcrs/core-client';

/** What the service hands to the frame: the module's component and how to show it. */
export interface FrameData {
  component: unknown;
  title?: string;
  titleId: string;
  dismissible: boolean;
  /** Gives the component DIALOG_DATA and DIALOG_REF. */
  injector: Injector;
}

/**
 * Every dialog's frame: an optional header with the title and a close button (when the dialog can be
 * dismissed), and the module's component below it.
 */
@Component({
  selector: 'mcrs-dialog-frame',
  imports: [NgComponentOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (frame.title !== undefined || frame.dismissible) {
      <header class="mcrs-dialog-header">
        @if (frame.title !== undefined) {
          <h2 [id]="frame.titleId">{{ frame.title }}</h2>
        }
        @if (frame.dismissible) {
          <button
            type="button"
            class="mcrs-dialog-close"
            [attr.aria-label]="'dialogs.close' | t"
            (click)="cdk.close()"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path
                fill="currentColor"
                d="M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 0 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4Z"
              />
            </svg>
          </button>
        }
      </header>
    }
    <div class="mcrs-dialog-body">
      <ng-container *ngComponentOutlet="component; injector: frame.injector" />
    </div>
  `,
})
export class DialogFrame {
  protected readonly frame = inject(CDK_DATA) as FrameData;
  protected readonly cdk = inject(CdkDialogRef);
  protected readonly component = this.frame.component as never;
}
