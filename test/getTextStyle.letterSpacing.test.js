/* eslint-env node */
/* global global */
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';

// Minimal DOM shell — getTextStyle itself doesn't touch the DOM directly, but
// parseColor() (called on style.color / style.backgroundColor) does reach for
// `document.createElement('canvas')`. We sidestep the canvas dependency in
// every test below by using 'transparent' for color/backgroundColor, which
// parseColor short-circuits before ever touching canvas — so these tests
// exercise the real getTextStyle()/parseColor() code, just via the
// canvas-free branch, rather than mocking anything under test.
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;

import { getTextStyle } from '../src/utils.js';

/** Baseline CSSStyleDeclaration-shaped object with every field getTextStyle reads. */
function makeStyle(overrides = {}) {
  return {
    color: 'transparent',
    webkitBackgroundClip: undefined,
    backgroundClip: undefined,
    backgroundImage: 'none',
    lineHeight: 'normal',
    fontSize: '16px',
    marginTop: '0px',
    marginBottom: '0px',
    fontFamily: 'Arial, sans-serif',
    fontWeight: '400',
    fontStyle: 'normal',
    textDecoration: 'none',
    backgroundColor: 'transparent',
    letterSpacing: 'normal',
    ...overrides,
  };
}

describe('getTextStyle — letter-spacing -> charSpacing', () => {
  it('emits no charSpacing when letter-spacing is "normal"', () => {
    const result = getTextStyle(makeStyle({ letterSpacing: 'normal' }), 1);
    expect(result).not.toHaveProperty('charSpacing');
  });

  it('emits no charSpacing when letter-spacing is "0px"', () => {
    const result = getTextStyle(makeStyle({ letterSpacing: '0px' }), 1);
    expect(result).not.toHaveProperty('charSpacing');
  });

  it('emits no charSpacing when letter-spacing is missing/empty', () => {
    const result = getTextStyle(makeStyle({ letterSpacing: '' }), 1);
    expect(result).not.toHaveProperty('charSpacing');
  });

  it('converts a positive px value to points at scale 1 (px * 0.75)', () => {
    const result = getTextStyle(makeStyle({ letterSpacing: '2px' }), 1);
    expect(result.charSpacing).toBeCloseTo(1.5, 10);
  });

  it('applies the layout scale factor like font-size does', () => {
    const result = getTextStyle(makeStyle({ letterSpacing: '2px' }), 2);
    expect(result.charSpacing).toBeCloseTo(3, 10);
  });

  it('does NOT floor fractional values (unlike fontSize)', () => {
    // 0.4px * 0.75 * 1 = 0.3 — would be wiped out to 0 by Math.floor, which is
    // exactly the bug this test guards against.
    const result = getTextStyle(makeStyle({ letterSpacing: '0.4px' }), 1);
    expect(result.charSpacing).toBeCloseTo(0.3, 10);
  });

  it('supports negative letter-spacing (tighter tracking)', () => {
    const result = getTextStyle(makeStyle({ letterSpacing: '-1px' }), 2);
    expect(result.charSpacing).toBeCloseTo(-1.5, 10);
  });

  it('does not affect fontSize/lineSpacing/other fields', () => {
    const withSpacing = getTextStyle(makeStyle({ letterSpacing: '2px' }), 1);
    const withoutSpacing = getTextStyle(makeStyle({ letterSpacing: 'normal' }), 1);
    const rest = { ...withSpacing };
    delete rest.charSpacing;
    expect(rest).toEqual(withoutSpacing);
  });
});
