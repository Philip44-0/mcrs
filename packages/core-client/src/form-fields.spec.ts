import { FormFields } from './form-fields';

describe('form fields of other modules', () => {
  it('see the record, and null for a new one', () => {
    expect(new FormFields<{ id: string }>().record()).toBeNull();
    expect(new FormFields({ id: 'i1' }).record()).toEqual({ id: 'i1' });
  });

  it('can stop the save with a translation key; the first one counts', () => {
    const fields = new FormFields();
    expect(fields.validate()).toBeNull();

    fields.onValidate(() => null);
    fields.onValidate(() => 'stock.quantityInvalid');
    fields.onValidate(() => 'other.problem');

    expect(fields.validate()).toBe('stock.quantityInvalid');
  });

  it('save their data after the record, in order, and learn the saved record', async () => {
    const fields = new FormFields<{ id: string }>();
    const calls: string[] = [];
    fields.onSave(async (record) => void calls.push(`first ${record.id}`));
    fields.onSave(async (record) => void calls.push(`second ${record.id}`));

    await fields.save({ id: 'new-id' });

    expect(calls).toEqual(['first new-id', 'second new-id']);
    expect(fields.record()).toEqual({ id: 'new-id' });
  });

  it('pass a failing save on to the form', async () => {
    const fields = new FormFields<{ id: string }>();
    fields.onSave(() => Promise.reject(new Error('stock is down')));

    await expect(fields.save({ id: 'i1' })).rejects.toThrow('stock is down');
  });
});
