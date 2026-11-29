/**
 * The contract of the `dialog@1` capability (spec 11.6): one way to show popups. A module that needs
 * dialogs declares `requires: ["dialog@1"]` and injects `DIALOG_SERVICE` from `@mcrs/core-client`; the
 * `dialogs` module provides the default implementation, and anybody may ship their own. Texts are
 * passed already translated.
 */

export interface DialogOptions<D = unknown> {
  /** Given to the dialog's component as `DIALOG_DATA`. */
  data?: D;
  /** Shown in the dialog's header and used as its accessible name. */
  title?: string;
  /** Width on larger screens. On small screens every dialog is a full-width sheet. Default `medium`. */
  size?: 'small' | 'medium' | 'large';
  /** Escape and a click on the backdrop close the dialog. Default true. */
  dismissible?: boolean;
}

export interface DialogRef<R = unknown> {
  /** Resolves when the dialog is closed: with the result, or undefined when it was dismissed. */
  readonly closed: Promise<R | undefined>;
  close(result?: R): void;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  /** Default "OK". */
  confirmLabel?: string;
  /** Default "Cancel". */
  cancelLabel?: string;
  /** The confirm button warns (for deleting and similar). */
  danger?: boolean;
}

export interface DialogService {
  /** Opens a dialog with a component (an Angular component class for the default implementation). */
  open<R = unknown, D = unknown>(component: unknown, options?: DialogOptions<D>): DialogRef<R>;
  /** Asks a yes/no question. Resolves true for confirm, false for cancel or dismiss. */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** Closes the dialog on top, if there is one. */
  close(result?: unknown): void;
}
