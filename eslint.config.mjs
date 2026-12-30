// Copyright (c) 2026 by Beardon Services, Inc.

import js from '@eslint/js';
import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import stylistic from '@stylistic/eslint-plugin';
import globals from 'globals';

export default [
    { ignores: [ 'dist/**', 'node_modules/**', '.idea/**' ] },
    js.configs.recommended,
    {
        files: [ '**/*.{js,cjs,mjs,ts,cts,mts}' ],
        languageOptions: {
            globals: globals.node,
        },
        plugins: { '@stylistic': stylistic },
        rules: {
            '@stylistic/indent': [ 'error', 4, { SwitchCase: 1 } ],
            '@stylistic/keyword-spacing': 'error',
            '@stylistic/list-style': [ 'error', {
                overrides: {
                    '()': 'off',
                    '[]': 'off',
                    '{}': 'off',
                    '<>': 'off',
                    ArrayExpression: { singleLine: { spacing: 'always' } },
                    ArrayPattern: { singleLine: { spacing: 'always' } },
                    ExportNamedDeclaration: { singleLine: { spacing: 'always' } },
                    ImportAttributes: { singleLine: { spacing: 'always' } },
                    ImportDeclaration: { singleLine: { spacing: 'always' } },
                    ObjectExpression: { singleLine: { spacing: 'always' } },
                    ObjectPattern: { singleLine: { spacing: 'always' } },
                    TSEnumBody: { singleLine: { spacing: 'always' } },
                    TSInterfaceBody: { singleLine: { spacing: 'always' } },
                    TSTypeLiteral: { singleLine: { spacing: 'always' } },
                },
            } ],
            '@stylistic/quotes': [ 'error', 'single', { avoidEscape: true } ],
            '@stylistic/space-before-blocks': 'error',
            '@stylistic/space-infix-ops': 'error',
            'no-empty': [ 'error', { allowEmptyCatch: true } ],
            'no-extra-boolean-cast': 'off',
            'no-unused-vars': [ 'error', { args: 'none' } ],
        },
    },
    {
        files: [ '**/*.{ts,cts,mts}' ],
        languageOptions: {
            parser: tsParser,
        },
        plugins: { '@typescript-eslint': tsPlugin },
        rules: {
            'no-undef': 'off',
            'no-unused-vars': 'off',
            '@typescript-eslint/no-unused-vars': [ 'error', { args: 'none' } ],
        },
    },
];
