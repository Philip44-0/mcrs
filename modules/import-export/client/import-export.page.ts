import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslatePipe } from '@mcrs/core-client';

/** Where the browser downloads the export file (an admin's session cookie goes along). */
export const EXPORT_URL = '/api/import-export/export';

/**
 * `/admin/import-export` (spec 15). The export is a plain download link: the server answers with the
 * file as an attachment, so the browser saves it without loading it into the page.
 */
@Component({
  selector: 'mcrs-import-export-page',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-import-export" data-mcrs-module="import-export">
      <h1>{{ 'import-export.title' | t }}</h1>
      <section class="mcrs-import-export-card">
        <h2>{{ 'import-export.exportTitle' | t }}</h2>
        <p class="mcrs-import-export-hint">{{ 'import-export.exportHint' | t }}</p>
        <a class="mcrs-import-export-download" [href]="exportUrl" download>{{
          'import-export.download' | t
        }}</a>
      </section>
    </div>
  `,
  styles: `
    .mcrs-import-export {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-import-export h1,
    .mcrs-import-export h2 {
      margin: 0;
    }
    .mcrs-import-export-card {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--mcrs-space-2);
      padding: var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-import-export-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-import-export-download {
      display: inline-flex;
      align-items: center;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-weight: 600;
      text-decoration: none;
    }
  `,
})
export class ImportExportPage {
  protected readonly exportUrl = EXPORT_URL;
}
