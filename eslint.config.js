// SPDX-License-Identifier: GPL-2.0-or-later
// SPDX-FileCopyrightText: 2026 potpot

// Lint configuration: `npm run lint` (after `npm install`).
// ESLint's recommended rules plus the GJS / GNOME Shell globals, with a few
// rules in the spirit of GNOME Shell's own lint setup. Formatting is not
// checked: ESLint has deprecated its formatting rules.

import js from '@eslint/js';

// Globals that GJS (and gnome-shell) define; GJS is not a browser nor Node.
const gjsGlobals = {
    ARGV: 'readonly',
    console: 'readonly',
    global: 'readonly',        // gnome-shell's Shell.Global
    globalThis: 'readonly',
    imports: 'readonly',
    log: 'readonly',
    logError: 'readonly',
    print: 'readonly',
    printerr: 'readonly',
    TextDecoder: 'readonly',
    TextEncoder: 'readonly',
    setTimeout: 'readonly',
    clearTimeout: 'readonly',
    setInterval: 'readonly',
    clearInterval: 'readonly',
};

export default [
    {
        ignores: ['node_modules/', 'dist/', 'locale/', 'schemas/gschemas.compiled'],
    },
    js.configs.recommended,
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: gjsGlobals,
        },
        linterOptions: {
            reportUnusedDisableDirectives: 'error',
        },
        rules: {
            // Leading underscore = deliberately unused (signal handler args...).
            'no-unused-vars': ['error', {
                args: 'after-used',
                argsIgnorePattern: '^_',
                varsIgnorePattern: '^_',
                caughtErrors: 'none',
            }],
            'no-var': 'error',
            'prefer-const': 'error',
            'eqeqeq': ['error', 'smart'],
            // Off: every GObject class is `const Foo = GObject.registerClass(class Foo …)`,
            // and the inner name is needed (it becomes the GType name).
            'no-shadow': 'off',
            'no-implicit-coercion': ['error', {allow: ['!!']}],
            'no-await-in-loop': 'warn', // sequential on purpose: disable per line with a reason
            'no-promise-executor-return': 'error',
            'no-self-compare': 'error',
            'no-template-curly-in-string': 'error',
            'no-unmodified-loop-condition': 'error',
            'no-unreachable-loop': 'error',
            'no-constructor-return': 'error',
            'no-useless-assignment': 'error',
            'object-shorthand': 'error',
            'prefer-template': 'off',
            'require-atomic-updates': 'off', // too many false positives with async UI code
        },
    },
    {
        // Test scripts wait for things one after the other on purpose.
        files: ['tests/**/*.js'],
        rules: {'no-await-in-loop': 'off'},
    },
    {
        // The dev config itself runs under Node.
        files: ['eslint.config.js'],
        languageOptions: {globals: {}},
    },
];
