import { expect, test } from 'vitest';
import { NAME } from '../src/brand';

test('the product has a name', () => {
  expect(NAME.length).toBeGreaterThan(0);
});
