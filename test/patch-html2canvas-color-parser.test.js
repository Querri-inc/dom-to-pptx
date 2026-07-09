/* eslint-env node */
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import patchHtml2canvasColorParser from '../build/patch-html2canvas-color-parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REAL_COLOR_JS_PATH = path.join(
  __dirname,
  '..',
  'node_modules',
  'html2canvas',
  'dist',
  'lib',
  'css',
  'types',
  'color.js'
);

function getTransformHook() {
  const plugin = patchHtml2canvasColorParser();
  return plugin.transform;
}

/**
 * Executes patched CJS source as a real Node module, using a `require` bound
 * to color.js's real on-disk location so its genuine relative requires
 * (./syntax/parser, ./angle, ./length-percentage) resolve against the real
 * installed html2canvas package — no mocking of html2canvas itself.
 */
function loadAsRealModule(code, filename) {
  const localRequire = createRequire(filename);
  const module = { exports: {} };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(module.exports, localRequire, module, filename, path.dirname(filename));
  return module.exports;
}

describe('patch-html2canvas-color-parser plugin', () => {
  it('is a no-op for files that are not the html2canvas color module', () => {
    const transform = getTransformHook();
    const result = transform('const x = 1;', '/some/other/file.js');
    expect(result).toBeNull();
  });

  it('throws (build fails loudly) if the expected file header is missing', () => {
    const transform = getTransformHook();
    expect(() =>
      transform('/* no use strict here */', 'x/html2canvas/dist/lib/css/types/color.js')
    ).toThrow(/use strict/);
  });

  it('throws (build fails loudly) if the known throw site is not found — guards against upstream html2canvas changes', () => {
    const transform = getTransformHook();
    const codeWithDifferentShape = [
      '"use strict";',
      'Object.defineProperty(exports, "__esModule", { value: true });',
      'exports.color = { parse: function (context, value) { return 0; } };',
    ].join('\n');
    expect(() =>
      transform(codeWithDifferentShape, 'x/html2canvas/dist/lib/css/types/color.js')
    ).toThrow(/expected exactly 1 match/);
  });

  describe('against the real installed html2canvas source', () => {
    const realSource = fs.readFileSync(REAL_COLOR_JS_PATH, 'utf8');

    it('patches the real file without throwing and removes the throw statement', () => {
      const transform = getTransformHook();
      const result = transform(realSource, REAL_COLOR_JS_PATH);
      expect(result).not.toBeNull();
      expect(result.code).not.toContain('Attempting to parse an unsupported color function');
      expect(result.code).toContain('__domToPptxSafeColorFallback');
    });

    // vitest.config.js runs this whole suite under `environment: 'jsdom'`, so `document`
    // exists globally here — but jsdom doesn't implement a real Canvas 2D context without
    // the optional `canvas` npm package (not installed in this repo), so
    // `canvas.getContext('2d')` returns null/undefined and jsdom logs a harmless
    // "Not implemented" notice. That's exactly the code path this exercises: no real
    // canvas available -> fall through to the transparent-black + warn-once fallback.
    describe('patched module executed for real (no mocks)', () => {
      const patched = getTransformHook()(realSource, REAL_COLOR_JS_PATH);
      const colorModule = loadAsRealModule(patched.code, REAL_COLOR_JS_PATH);

      afterEach(() => {
        vi.restoreAllMocks();
      });

      it('still parses a supported color normally (regression check)', () => {
        // HASH_TOKEN for #ff0000 (6-char hex, no leading '#' per html2canvas's tokenizer)
        const hashToken = { type: 5, value: 'ff0000' };
        const packed = colorModule.color.parse({}, hashToken);
        expect(packed >>> 0).toBe(0xff0000ff);
      });

      it('does not throw for an unsupported color function, and returns transparent black', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const oklchToken = {
          type: 18, // FUNCTION
          name: 'oklch',
          values: [
            { type: 17, number: 0.7 }, // NUMBER_TOKEN
            { type: 31 }, // WHITESPACE_TOKEN
            { type: 17, number: 0.1 },
            { type: 31 },
            { type: 17, number: 200 },
          ],
        };

        expect(() => colorModule.color.parse({}, oklchToken)).not.toThrow();
        const result = colorModule.color.parse({}, oklchToken);
        expect(result).toBe(colorModule.COLORS.TRANSPARENT);
        expect(warnSpy).toHaveBeenCalled();
        expect(warnSpy.mock.calls[0][0]).toContain('oklch');
      });

      it('only warns once per distinct unsupported function name', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const oklabToken = { type: 18, name: 'oklab', values: [{ type: 17, number: 1 }] };

        colorModule.color.parse({}, oklabToken);
        colorModule.color.parse({}, oklabToken);
        colorModule.color.parse({}, oklabToken);
        expect(warnSpy).toHaveBeenCalledTimes(1);

        const lchToken = { type: 18, name: 'lch', values: [{ type: 17, number: 1 }] };
        colorModule.color.parse({}, lchToken);
        expect(warnSpy).toHaveBeenCalledTimes(2); // a different function name warns again
      });
    });
  });
});
