import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJson, checksumOf } from './export';

describe('canonical JSON', () => {
  it('sorts the keys of every object, keeps array order and has no spaces', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: null }, 'x'], e: { z: true, y: 'ä' } })).toBe(
      '{"a":[{"c":null,"d":2},"x"],"b":1,"e":{"y":"ä","z":true}}',
    );
  });

  it('gives the same text whatever order the keys were written in', () => {
    expect(canonicalJson({ x: 1, y: { q: 2, p: 3 } })).toBe(
      canonicalJson({ y: { p: 3, q: 2 }, x: 1 }),
    );
  });

  it('leaves out undefined fields', () => {
    expect(canonicalJson({ a: undefined, b: 2 })).toBe('{"b":2}');
  });
});

describe('the checksum of a section', () => {
  it('is sha256: and the hex SHA-256 of the UTF-8 canonical JSON', () => {
    const data = { name: 'Käse', price: 3.5 };
    const expected = createHash('sha256').update(canonicalJson(data), 'utf8').digest('hex');
    expect(checksumOf(data)).toBe(`sha256:${expected}`);
  });

  it('changes when the data changes', () => {
    expect(checksumOf({ a: 1 })).not.toBe(checksumOf({ a: 2 }));
  });
});
