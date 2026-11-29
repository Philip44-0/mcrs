import { Component } from '@angular/core';
import { ShellComponent } from '@mcrs/core-client';

/** The root of the app: the frame of core-client, with the page of the current route inside. */
@Component({
  selector: 'app-root',
  imports: [ShellComponent],
  template: '<mcrs-shell />',
})
export class App {}
