import type { ModuleManifest } from '@mcrs/shared';
import { describe, expect, it } from 'vitest';
import { checkModuleValues } from './validate';

const printer: ModuleManifest = {
  id: 'output',
  name: 'Output',
  version: '1.0.0',
  mcrs: '^1.0.0',
  parts: ['server'],
  configSchema: {
    type: 'object',
    properties: {
      host: { type: 'string' },
      port: { type: 'integer', minimum: 1, maximum: 65535, default: 9100 },
      cut: { type: 'boolean', default: true },
    },
    required: ['host'],
    additionalProperties: false,
  },
};

describe('checkModuleValues', () => {
  it('accepts values that fit the configSchema and fills in the defaults', () => {
    expect(checkModuleValues(printer, { host: '192.168.0.50' })).toEqual({
      value: { host: '192.168.0.50', port: 9100, cut: true },
      problems: [],
    });
  });

  it('lists every problem, unknown fields included, and gives no value', () => {
    const result = checkModuleValues(printer, { port: 70000, colour: 'red' });

    expect(result.value).toBeNull();
    expect(result.problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('host'),
        expect.stringContaining('port'),
        expect.stringContaining('colour'),
      ]),
    );
  });

  it('does not change what it was given', () => {
    const input = { host: 'printer' };

    checkModuleValues(printer, input);

    expect(input).toEqual({ host: 'printer' });
  });

  it('refuses values that are not an object', () => {
    for (const value of [null, [], 'text', 3])
      expect(checkModuleValues(printer, value).problems).toEqual([
        'the values have to be an object',
      ]);
  });

  it('says so for a module without configSchema', () => {
    const { configSchema: _, ...plain } = printer;

    expect(checkModuleValues(plain, {}).problems).toEqual([
      'module "output" has no configSchema, so it has no settings',
    ]);
  });
});
