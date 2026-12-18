import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { FeatureFlags } from '@mcrs/core-client';
import type { DiscountConfig } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/**
 * What the settings of the module mean for the user who is logged in (`GET /api/discounts/config`),
 * and whether the discount actions are offered at all: the feature `discounts.use` is on and the user
 * may give discounts. Loaded when the first action is built; nothing is shown while it is not there.
 */
@Injectable({ providedIn: 'root' })
export class DiscountSettings {
  private readonly http = inject(HttpClient);
  private readonly flags = inject(FeatureFlags);
  readonly config = signal<DiscountConfig | null>(null);
  private loading: Promise<void> | null = null;

  /** Whether to offer giving and removing discounts. */
  readonly available = computed(
    () => this.flags.on('discounts.use') && this.config()?.mayGive === true,
  );

  /** Loads the settings once; a failure leaves the actions away. */
  ensure(): Promise<void> {
    this.loading ??= firstValueFrom(this.http.get<DiscountConfig>('/api/discounts/config')).then(
      (config) => this.config.set(config),
      () => {
        this.loading = null;
      },
    );
    return this.loading;
  }
}
