const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { ESLint } = require('eslint');

test('TypeScript lint reports unused variables', async () => {
    const eslint = new ESLint();
    const [ result ] = await eslint.lintText('const unused = 1;', {
        filePath: path.join(__dirname, '..', 'src', 'lint-probe.ts'),
    });
    assert.ok(result.messages.some((message) => message.ruleId === '@typescript-eslint/no-unused-vars'));
});
