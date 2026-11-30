import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideClientModules } from '@mcrs/core-client';
import importExport from './index';

describe('the import-export page', () => {
  it('is reached from the admin home page and offers the export as a download', async () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([importExport])] });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/admin');
    const entry = (harness.routeNativeElement as HTMLElement).querySelector<HTMLAnchorElement>(
      '.mcrs-import-export-entry',
    );
    expect(entry?.getAttribute('href')).toBe('/admin/import-export');

    await harness.navigateByUrl('/admin/import-export');
    const page = harness.routeNativeElement as HTMLElement;
    expect(page.querySelector('h1')?.textContent?.trim()).toBe('Import and export');
    const link = page.querySelector<HTMLAnchorElement>('.mcrs-import-export-download')!;
    expect(link.getAttribute('href')).toBe('/api/import-export/export');
    expect(link.hasAttribute('download')).toBe(true);
    expect(link.textContent?.trim()).toBe('Download export');
  });
});
