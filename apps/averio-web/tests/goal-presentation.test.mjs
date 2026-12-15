import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function load(file, imports = {}) {
    const code = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const context = { exports: {}, require: name => {
        if (!(name in imports)) throw new Error(`Unexpected import ${name}`);
        return imports[name];
    } };
    vm.runInNewContext(code, context);
    return context.exports;
}
const money = load('../src/shared/money/decimalAmount.ts');
const { formatGoalAmount, formatGoalMonth } = load('../src/features/goals/goalPresentation.ts', {
    '../../shared/money/decimalAmount': money,
});

test('goal display rounds HUF to whole forints without losing large integer precision', () => {
    assert.match(formatGoalAmount('1076923.077', 'HUF', 'hu'), /1\s*076\s*923\s*Ft/);
    assert.match(formatGoalAmount('99999999999999999999.9999', 'HUF', 'hu'), /100\s*000\s*000\s*000\s*000\s*000\s*000\s*Ft/);
    assert.match(formatGoalAmount('-1.5', 'HUF', 'hu'), /-2\s*Ft/);
    assert.equal(formatGoalAmount('-0.0001', 'HUF', 'en'), 'HUF 0');
});

test('EUR and USD keep cents and forecasts use localized months', () => {
    assert.equal(formatGoalAmount('12.3456', 'EUR', 'en'), '€12.35');
    assert.equal(formatGoalAmount('99999999999999999999.995', 'USD', 'en'), '$100,000,000,000,000,000,000.00');
    assert.match(formatGoalMonth('2036-08-01', 'hu'), /2036.*augusztus/);
    assert.equal(formatGoalMonth('2036-08-01', 'de'), 'August 2036');
});
