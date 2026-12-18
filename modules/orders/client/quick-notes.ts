import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LiveService } from '@mcrs/core-client';
import { MAX_LINE_NOTE, type QuickNote } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** Where the last known list is kept in this browser, so it works offline. */
export const QUICK_NOTES_KEY = 'mcrs.orders.quickNotes';

/** What a quick note is joined to the others with. */
const SEPARATOR = ', ';

/** The note with a separator on both ends, so that a part can be found whole. */
const wrap = (note: string): string => `${SEPARATOR}${note.trim()}${SEPARATOR}`;

/** Whether the quick note's text is a part of the note (a tap on it would take it away). */
export function hasQuickNote(note: string, text: string): boolean {
  return wrap(note).includes(`${SEPARATOR}${text}${SEPARATOR}`);
}

/**
 * A tap on a quick note: its text is added to the note ("no onions" + "well done" = "no onions, well
 * done"), or taken out again when it is there. `tooLong` is true (and the note unchanged) when the
 * result would have more than 200 characters.
 */
export function tapQuickNote(note: string, text: string): { note: string; tooLong: boolean } {
  const wrapped = wrap(note);
  const at = wrapped.indexOf(`${SEPARATOR}${text}${SEPARATOR}`);
  if (at >= 0) {
    const rest = wrapped.slice(0, at) + wrapped.slice(at + SEPARATOR.length + text.length);
    // What is left starts and ends with a separator (or is just one when nothing is left).
    return {
      note: rest.slice(
        SEPARATOR.length,
        Math.max(SEPARATOR.length, rest.length - SEPARATOR.length),
      ),
      tooLong: false,
    };
  }
  const next = note.trim() === '' ? text : `${note.trim()}${SEPARATOR}${text}`;
  return [...next].length > MAX_LINE_NOTE
    ? { note, tooLong: true }
    : { note: next, tooLong: false };
}

function readCache(): QuickNote[] {
  try {
    const list = JSON.parse(localStorage.getItem(QUICK_NOTES_KEY) ?? '[]') as unknown;
    return Array.isArray(list)
      ? list.filter(
          (note): note is QuickNote =>
            typeof note?.id === 'string' &&
            typeof note.text === 'string' &&
            Array.isArray(note.categories),
        )
      : [];
  } catch {
    return [];
  }
}

/**
 * The quick notes (spec 13.3, "Quick notes"): ready-made notes the waiter taps in the note dialog.
 * The list comes from `GET /api/orders/quick-notes`, is loaded once when it is first needed, again
 * when an admin saves settings (live), and the last list that came is kept for offline use.
 */
@Injectable({ providedIn: 'root' })
export class QuickNotes {
  private readonly http = inject(HttpClient);
  readonly notes = signal<QuickNote[]>(readCache());
  private loading: Promise<void> | null = null;

  constructor() {
    inject(LiveService)
      .changes('settings.changed')
      .pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => {
        // Only when somebody used the list; the first use loads it anyway.
        if (this.loading !== null) this.loading = this.load();
      });
  }

  /** Loads the list once; without an answer the last known list stays. */
  ensure(): Promise<void> {
    this.loading ??= this.load();
    return this.loading;
  }

  private async load(): Promise<void> {
    try {
      const { notes } = await firstValueFrom(
        this.http.get<{ notes: QuickNote[] }>('/api/orders/quick-notes'),
      );
      this.notes.set(notes);
      try {
        localStorage.setItem(QUICK_NOTES_KEY, JSON.stringify(notes));
      } catch {
        // The browser does not keep it; the list works until the page is closed.
      }
    } catch {
      // Offline or an error: the last known list is used.
    }
  }

  /** The notes offered for items of a top-level category: those without categories, and those with it. */
  forCategory(categoryId: string | undefined): QuickNote[] {
    return this.notes().filter(
      (note) =>
        note.categories.length === 0 ||
        (categoryId !== undefined && note.categories.includes(categoryId)),
    );
  }
}
