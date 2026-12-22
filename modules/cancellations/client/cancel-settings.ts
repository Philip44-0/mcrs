import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FeatureFlags, LiveService } from '@mcrs/core-client';
import type { CancelConfig } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/**
 * What the rules of the module mean for the user who is logged in (`GET /api/cancellations/config`),
 * and whether **Cancel** is offered at all. Loaded when the first action is built and again when an
 * admin changes settings. While the answer is missing, Cancel is offered: the server checks anyway.
 */
@Injectable({ providedIn: 'root' })
export class CancelSettings {
  private readonly http = inject(HttpClient);
  private readonly flags = inject(FeatureFlags);
  readonly config = signal<CancelConfig | null>(null);
  private loading: Promise<void> | null = null;

  readonly available = computed(
    () => this.flags.on('cancellations.use') && this.config()?.mayCancel !== false,
  );

  constructor() {
    inject(LiveService)
      .changes('settings.changed')
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.loading = null;
        void this.ensure();
      });
  }

  ensure(): Promise<void> {
    this.loading ??= firstValueFrom(this.http.get<CancelConfig>('/api/cancellations/config')).then(
      (config) => this.config.set(config),
      () => {
        this.loading = null;
      },
    );
    return this.loading;
  }
}
