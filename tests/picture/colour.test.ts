import { describe, expect, it } from 'vitest';
import { rgb } from '../../src/app/ice/gl';

describe('rgb', () => {
  it('reads a colour as the style sheet writes it', () => {
    expect(rgb(' #ffffff')).toEqual([1, 1, 1]);
    expect(rgb('#064f6e')).toEqual([6 / 255, 79 / 255, 110 / 255]);
  });

  it('reads the short form that the build writes', () => {
    expect(rgb('#fff')).toEqual([1, 1, 1]);
    expect(rgb('#06e')).toEqual(rgb('#0066ee'));
  });
});
