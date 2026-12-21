import {
  MAX_LINE_NOTE,
  MAX_QUICK_NOTES,
  Reject,
  type QuickNote,
  type SettingsProvider,
} from '@mcrs/shared';

/** The refusal code of a list of quick notes that is not good. */
export const QUICK_NOTES_INVALID = 'orders.quickNotes.invalid';

/**
 * The quick notes as saved in the settings of the module (spec 13.3, "Quick notes"), in their order.
 * What is not a note is left out (hand-edited settings must not break the waiters' phones); without a
 * settings module there are none.
 */
export async function readQuickNotes(settings: SettingsProvider | undefined): Promise<QuickNote[]> {
  const list = (await settings?.get('orders'))?.['quickNotes'];
  if (!Array.isArray(list)) return [];
  const notes: QuickNote[] = [];
  for (const entry of list as unknown[]) {
    const note = entry as Partial<QuickNote> | null;
    if (typeof note !== 'object' || note === null) continue;
    if (typeof note.id !== 'string' || typeof note.text !== 'string') continue;
    const text = note.text.trim();
    if (text === '') continue;
    const categories = Array.isArray(note.categories)
      ? note.categories.filter((id): id is string => typeof id === 'string')
      : [];
    notes.push({ id: note.id, text, categories });
  }
  return notes;
}

/**
 * The guard on `settings.values.saving`: the rules the configSchema cannot state. Texts are unique
 * (case and the spaces around them are ignored), not empty once trimmed, ids are unique too. Only
 * the settings of this module are looked at.
 */
export function checkQuickNotes(payload: {
  moduleId: string;
  values: Record<string, unknown>;
}): void {
  if (payload.moduleId !== 'orders') return;
  const list = payload.values['quickNotes'];
  if (!Array.isArray(list)) return;
  const texts = new Set<string>();
  const ids = new Set<string>();
  if (list.length > MAX_QUICK_NOTES)
    throw new Reject(QUICK_NOTES_INVALID, undefined, `At most ${MAX_QUICK_NOTES} quick notes.`);
  for (const entry of list as Array<{ id: string; text: string }>) {
    const text = entry.text.trim();
    if (text === '' || [...text].length > MAX_LINE_NOTE)
      throw new Reject(
        QUICK_NOTES_INVALID,
        undefined,
        `A quick note has 1 to ${MAX_LINE_NOTE} characters.`,
      );
    const key = text.toLocaleLowerCase();
    if (texts.has(key))
      throw new Reject(QUICK_NOTES_INVALID, { text }, `"${text}" is there twice.`);
    if (ids.has(entry.id))
      throw new Reject(QUICK_NOTES_INVALID, { id: entry.id }, 'Two quick notes have the same id.');
    texts.add(key);
    ids.add(entry.id);
  }
}
