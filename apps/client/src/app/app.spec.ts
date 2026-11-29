import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';

describe('App', () => {
  it('shows the frame of core-client', async () => {
    TestBed.configureTestingModule({ imports: [App], providers: [provideRouter([])] });

    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('mcrs-shell header.mcrs-topbar')).not.toBeNull();
    expect(element.querySelector('mcrs-shell main router-outlet')).not.toBeNull();
  });
});
