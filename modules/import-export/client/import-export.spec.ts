import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideClientModules } from '@mcrs/core-client';
import type { ImportReport } from '@mcrs/shared';
import importExport from './index';

function configure() {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([importExport]),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('the import-export page', () => {
  it('is reached from the admin home page and offers the export as a download', async () => {
    configure();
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
    // The import picks export files: JSON inside, .mcrs outside.
    expect(page.querySelector('.mcrs-import-export-file input')!.getAttribute('accept')).toBe(
      '.mcrs',
    );
  });

  it('adds the users only when the box for sensitive data is ticked', async () => {
    configure();
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/import-export');
    const page = harness.routeNativeElement as HTMLElement;
    const link = () => page.querySelector<HTMLAnchorElement>('.mcrs-import-export-download')!;
    const box = page.querySelector<HTMLInputElement>('.mcrs-import-export-sensitive input')!;

    expect(box.checked).toBe(false);
    expect(page.querySelector('.mcrs-import-export-warning')).toBeNull();

    box.click();
    harness.detectChanges();
    expect(link().getAttribute('href')).toBe('/api/import-export/export?sensitive=true');
    expect(page.querySelector('.mcrs-import-export-warning')).not.toBeNull();

    box.click();
    harness.detectChanges();
    expect(link().getAttribute('href')).toBe('/api/import-export/export');
  });
});

describe('importing on the import-export page', () => {
  const report = (extra: Partial<ImportReport> = {}): ImportReport => ({
    token: 'tok',
    created: '2026-11-30T12:00:00.000Z',
    fingerprint: 'abcdefabcdef',
    sameInstallation: false,
    importable: true,
    sections: [
      { moduleId: 'catalog', status: 'compatible', sensitive: false },
      { moduleId: 'auth', status: 'compatible', sensitive: true },
      { moduleId: 'reports', status: 'notInstalled', sensitive: false },
    ],
    ...extra,
  });

  async function open() {
    configure();
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/import-export');
    const page = harness.routeNativeElement as HTMLElement;
    const $ = <T extends Element>(selector: string) => page.querySelector<T>(selector);
    const choose = async (file: File) => {
      const input = $<HTMLInputElement>('.mcrs-import-export-file input')!;
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change'));
      await settle();
    };
    const type = (selector: string, value: string) => {
      const input = $<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    return { http, harness, page, $, choose, type };
  }

  it('shows the dry run, then imports with the chosen mode, the users box and the password', async () => {
    const { http, harness, page, $, choose, type } = await open();
    const file = new File(['{"format":"mcrs-export"}'], 'export.json');

    await choose(file);
    const dryRun = http.expectOne('/api/import-export/dry-run');
    expect(dryRun.request.method).toBe('POST');
    expect(dryRun.request.body).toBe(file);
    expect(dryRun.request.headers.get('content-type')).toBe('application/octet-stream');
    dryRun.flush(report());
    await settle();
    harness.detectChanges();

    const statuses = [...page.querySelectorAll('.mcrs-import-export-section')].map((li) =>
      [...li.children].map((part) => part.textContent!.trim()).join(' '),
    );
    expect(statuses).toEqual([
      'catalog Compatible',
      'auth Compatible (users: only if ticked below)',
      'reports Module not installed: skipped',
    ]);
    const run = $<HTMLButtonElement>('.mcrs-import-export-run')!;
    expect(run.disabled).toBe(true); // no password yet
    expect(run.textContent!.trim()).toBe('Import (merge)');

    $<HTMLInputElement>('input[value="replace"]')!.click();
    $<HTMLInputElement>('.mcrs-import-export-users input')!.click();
    harness.detectChanges();
    expect(page.textContent).toContain('you will be logged out');
    type('.mcrs-import-export-password input', 'secret');
    expect(run.textContent!.trim()).toBe('Import (replace)');
    run.click();

    const confirm = http.expectOne('/api/import-export/import');
    expect(confirm.request.body).toEqual({
      token: 'tok',
      mode: 'replace',
      includeSensitive: true,
      password: 'secret',
    });
    confirm.flush({ imported: ['catalog', 'auth'] });
    await settle();
    harness.detectChanges();

    expect($('.mcrs-import-export-done')!.textContent!.trim()).toBe(
      'Import finished. Imported: catalog, auth.',
    );
    expect($('.mcrs-import-export-report')).toBeNull();
  });

  it('keeps the report after a wrong password, and offers no import for a damaged file', async () => {
    const { http, harness, $, choose, type } = await open();

    await choose(new File(['{}'], 'a.json'));
    http.expectOne('/api/import-export/dry-run').flush(report());
    await settle();
    harness.detectChanges();
    type('.mcrs-import-export-password input', 'wrong');
    $<HTMLButtonElement>('.mcrs-import-export-run')!.click();
    http
      .expectOne('/api/import-export/import')
      .flush(
        { error: { code: 'import.passwordRequired' } },
        { status: 403, statusText: 'Forbidden' },
      );
    await settle();
    harness.detectChanges();
    expect($('[role="alert"]')!.textContent!.trim()).toBe('The password is not correct.');
    expect($('.mcrs-import-export-report')).not.toBeNull();

    await choose(new File(['{}'], 'b.json'));
    http.expectOne('/api/import-export/dry-run').flush(
      report({
        importable: false,
        sections: [{ moduleId: 'catalog', status: 'checksumFailed', sensitive: false }],
      }),
    );
    await settle();
    harness.detectChanges();
    expect($('.mcrs-import-export-run')).toBeNull();
    expect($('.mcrs-import-export-bad')).not.toBeNull();
    expect($('[role="alert"]')!.textContent).toContain('cannot be imported');
  });

  it('says when the file is not an export', async () => {
    const { http, harness, $, choose } = await open();

    await choose(new File(['nope'], 'x.json'));
    http
      .expectOne('/api/import-export/dry-run')
      .flush({ error: { code: 'import.invalidFile' } }, { status: 400, statusText: 'Bad Request' });
    await settle();
    harness.detectChanges();

    expect($('[role="alert"]')!.textContent!.trim()).toBe('This is not an MCRS export file.');
  });
});
