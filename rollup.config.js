// rollup.config.js
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import polyfillNode from 'rollup-plugin-polyfill-node';
import json from '@rollup/plugin-json';
import patchHtml2canvasColorParser from './build/patch-html2canvas-color-parser.js';

const input = 'src/index.js';

// Helper to suppress circular dependency warnings from specific libraries
const onwarn = (warning, warn) => {
  if (warning.code === 'CIRCULAR_DEPENDENCY') {
    // Ignore circular dependencies in these known packages
    if (
      warning.message.includes('node_modules/readable-stream') ||
      warning.message.includes('node_modules/jszip') ||
      warning.message.includes('node_modules/semver')
    ) {
      return;
    }
  }
  warn(warning);
};

// --- CONFIG A: Library (NPM) ---
// Does NOT include dependencies. Consumers (Webpack/Vite) will bundle them.
const configLibrary = {
  input,
  output: [
    {
      file: 'dist/dom-to-pptx.mjs',
      format: 'es',
      sourcemap: true,
    },
    {
      file: 'dist/dom-to-pptx.cjs',
      format: 'cjs',
      sourcemap: true,
      exports: 'named',
    },
  ],
  plugins: [
    patchHtml2canvasColorParser(), // Must run before resolve/commonjs bundle html2canvas's source
    resolve({ preferBuiltins: true }), // Allow node resolution
    commonjs(),
    json(),
  ],
  // Mark most dependencies as external so they aren't bundled into the .mjs/.cjs files.
  // NOTE: 'html2canvas' is listed here for documentation/back-compat, but src/index.js
  // imports the deep path 'html2canvas/dist/lib/index.js' (not the bare specifier), so
  // Rollup's exact-string external match does NOT apply to it — html2canvas IS bundled
  // into this "Library" output too, deliberately, so our color-parser patch (see
  // build/patch-html2canvas-color-parser.js) ships with every consumer regardless of
  // what html2canvas version/copy happens to be in their own node_modules.
  external: ['pptxgenjs', 'html2canvas', 'jszip', 'fonteditor-core', 'opentype.js', 'pako'],
  onwarn,
};

// --- CONFIG B: Browser Bundle (CDN) ---
// Includes EVERYTHING (Polyfills + Dependencies). Standalone file.
const configBundle = {
  input,
  output: {
    file: 'dist/dom-to-pptx.bundle.js',
    format: 'umd',
    name: 'domToPptx',
    esModule: false,
    sourcemap: false,
    // Inject global variables for browser compatibility
    intro: `
      var global = typeof self !== "undefined" ? self : this; 
      var process = { env: { NODE_ENV: "production" } };
    `,
    globals: {
      // If you want users to load PptxGenJS separately via script tag, keep this.
      // If you want to bundle PptxGenJS inside, remove it from external/globals.
      // Usually for "bundle.js", we bundle everything except maybe very large libs.
      // Based on your previous config, we are bundling everything.
    },
  },
  plugins: [
    // 0. Same color-parser patch as the Library build (see config A above).
    patchHtml2canvasColorParser(),

    // 1. JSON plugin (needed for some deps)
    json(),

    // 2. Resolve browser versions of modules
    resolve({
      browser: true,
      preferBuiltins: false, // Force use of browser polyfills
    }),

    // 3. Convert CJS to ESM
    commonjs({
      transformMixedEsModules: true,
    }),

    // 4. Inject Node.js Polyfills (Buffer, Stream, etc.)
    polyfillNode(),
  ],
  // Empty external list means "Bundle everything"
  external: [],
  onwarn,
};

export default [configLibrary, configBundle];
