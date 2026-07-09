// build/patch-html2canvas-color-parser.js
import path from 'node:path';
//
// html2canvas's internal CSS color parser only understands
// `SUPPORTED_COLOR_FUNCTIONS = { rgb, rgba, hsl, hsla }`. Any other CSS
// Color 4/5 function — `oklch()`, `oklab()`, `lch()`, `lab()`, `hwb()`,
// `color()`, `color-mix()` — makes it throw:
//
//     Attempting to parse an unsupported color function "oklch"
//
// Tailwind CSS v4 (and modern browsers' `getComputedStyle()`) emit these by
// default, so any caller who hands dom-to-pptx a DOM styled with Tailwind v4
// can crash the export, even mid-render, with no chance to catch it cleanly
// (html2canvas throws from deep inside its own render pipeline).
//
// This Rollup plugin patches the throw site in html2canvas's *own* source
// (not a copy vendored into this repo) at build time: instead of throwing,
// it hands the unsupported color function off to a canvas paint round-trip
// (`ctx.fillStyle = <reconstructed CSS text>` → `getImageData`) — the same
// technique src/utils.js's own `parseColor` already uses for the DOM-facing
// side of this library. If the canvas can't resolve the value either (no
// `document`, no 2D context, or the browser also rejects the syntax), it
// falls back to transparent black and logs a warning once per function name
// — it never throws.
//
// WHY THIS FILE EXISTS (rather than a pre-processing step): pre-processing
// the DOM to rewrite unsupported color functions before handing it to
// html2canvas (which is what dom-to-pptx *consumers* have had to do as a
// workaround) only protects the properties and code paths the pre-processor
// remembers to walk. This patches the actual choke point every color value
// flows through inside html2canvas — top-level `color`/`background-color`,
// nested gradient stops, box-shadow colors, everything — so the crash class
// is closed regardless of what the caller does or forgets to do upstream.
//
// HOW IT REACHES CONSUMERS: src/index.js deep-imports
// `html2canvas/dist/lib/index.js` (html2canvas's own unbundled CJS module
// graph) instead of the bare `html2canvas` specifier. That means this plugin
// — which matches on the resolved id of exactly one file in that graph,
// `dist/lib/css/types/color.js` — runs for *every* dist artifact this
// package's own `rollup -c` produces (dom-to-pptx.mjs, .cjs, and the CDN
// .bundle.js), because none of them mark that deep-imported module external.
//
// SAFETY: if a future html2canvas upgrade reshapes this file so the expected
// throw site no longer matches textually, this plugin THROWS during the
// build (rather than silently shipping an unpatched html2canvas) — check
// TARGET_SUFFIX's surrounding code by hand and update THROW_SNIPPET/
// REPLACEMENT below.

const TARGET_SUFFIX = 'html2canvas/dist/lib/css/types/color.js';

// Exact text (whitespace included) of the throw site in
// node_modules/html2canvas/dist/lib/css/types/color.js as shipped in
// html2canvas 1.4.1. Keep in sync with html2canvas upstream if it changes.
const THROW_SNIPPET = `            if (typeof colorFunction === 'undefined') {
                throw new Error("Attempting to parse an unsupported color function \\"" + value.name + "\\"");
            }`;

const REPLACEMENT = `            if (typeof colorFunction === 'undefined') {
                return __domToPptxSafeColorFallback(value);
            }`;

// Injected once, right after the module's "use strict" directive (so the
// directive stays the file's first statement). Deliberately self-contained
// except for `pack` and `exports.COLORS`, which are this same module's own
// exports — both are only read lazily, inside functions that are only
// invoked by callers *after* this module has fully evaluated, so there is no
// hoisting/ordering hazard even though this block is injected above their
// `var` declarations.
const HELPER_CODE = `
/* --- dom-to-pptx patch: resilient fallback for unsupported CSS color functions --- */
/* Injected by build/patch-html2canvas-color-parser.js at build time. See that file */
/* for the full rationale. Token type numbers below are html2canvas's own internal */
/* CSS tokenizer constants (css/syntax/tokenizer.js), stable as of html2canvas 1.4.1. */
var __domToPptxWarnedColorFns = {};
function __domToPptxWarnOnce(name) {
    var key = typeof name === 'string' ? name : 'unknown';
    if (!__domToPptxWarnedColorFns[key]) {
        __domToPptxWarnedColorFns[key] = true;
        if (typeof console !== 'undefined' && console.warn) {
            console.warn('[dom-to-pptx] html2canvas: unsupported CSS color function "' + key + '" could not be converted (canvas fallback unavailable); using transparent black.');
        }
    }
}
function __domToPptxSerializeColorArgs(tokens) {
    var out = '';
    for (var i = 0; i < tokens.length; i++) {
        var t = tokens[i];
        switch (t.type) {
            case 17: /* NUMBER_TOKEN */
                out += String(t.number);
                break;
            case 16: /* PERCENTAGE_TOKEN */
                out += String(t.number) + '%';
                break;
            case 15: /* DIMENSION_TOKEN */
                out += String(t.number) + t.unit;
                break;
            case 20: /* IDENT_TOKEN */
                out += t.value;
                break;
            case 0: /* STRING_TOKEN */
                out += '"' + t.value + '"';
                break;
            case 4: /* COMMA_TOKEN */
                out += ',';
                break;
            case 31: /* WHITESPACE_TOKEN */
                out += ' ';
                break;
            case 6: /* DELIM_TOKEN, e.g. the "/" alpha separator */
                out += t.value;
                break;
            case 18: /* nested FUNCTION, e.g. color-mix(in oklch, ...) */
                out += t.name + '(' + __domToPptxSerializeColorArgs(t.values) + ')';
                break;
            default:
                break;
        }
    }
    return out;
}
var __domToPptxCanvas = null;
function __domToPptxTryCanvasConvert(cssText) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
        return null;
    }
    try {
        if (!__domToPptxCanvas) {
            __domToPptxCanvas = document.createElement('canvas');
            __domToPptxCanvas.width = 1;
            __domToPptxCanvas.height = 1;
        }
        var ctx = __domToPptxCanvas.getContext && __domToPptxCanvas.getContext('2d');
        if (!ctx) {
            return null;
        }
        var sentinel = '#010203';
        ctx.fillStyle = sentinel;
        ctx.fillStyle = cssText;
        if (ctx.fillStyle === sentinel) {
            // Invalid CSS color: the fillStyle setter silently ignores it and
            // keeps the previous value, so an unchanged value means rejection.
            return null;
        }
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillRect(0, 0, 1, 1);
        var data = ctx.getImageData(0, 0, 1, 1).data;
        return pack(data[0], data[1], data[2], data[3] / 255);
    } catch (e) {
        return null;
    }
}
function __domToPptxSafeColorFallback(value) {
    try {
        var cssText = value.name + '(' + __domToPptxSerializeColorArgs(value.values) + ')';
        var converted = __domToPptxTryCanvasConvert(cssText);
        if (converted !== null && typeof converted !== 'undefined') {
            return converted;
        }
    } catch (e) {
        /* fall through to the transparent fallback below */
    }
    __domToPptxWarnOnce(value && value.name);
    return exports.COLORS.TRANSPARENT;
}
`;

export default function patchHtml2canvasColorParser() {
  return {
    name: 'patch-html2canvas-color-parser',
    transform(code, id) {
      const normalizedId = id.split(path.sep).join('/');
      if (!normalizedId.endsWith(TARGET_SUFFIX)) {
        return null;
      }

      if (!code.startsWith('"use strict";')) {
        throw new Error(
          `patch-html2canvas-color-parser: expected ${id} to start with "use strict"; ` +
            'the file header may have changed upstream — update this plugin.'
        );
      }

      const occurrences = code.split(THROW_SNIPPET).length - 1;
      if (occurrences !== 1) {
        throw new Error(
          `patch-html2canvas-color-parser: expected exactly 1 match of the known throw ` +
            `site in ${id}, found ${occurrences}. html2canvas's color parser may have ` +
            'changed shape upstream — update THROW_SNIPPET/REPLACEMENT in this plugin ' +
            'before relying on this patch.'
        );
      }

      let patched = code.replace('"use strict";', '"use strict";\n' + HELPER_CODE);
      patched = patched.replace(THROW_SNIPPET, REPLACEMENT);

      return { code: patched, map: null };
    },
  };
}
