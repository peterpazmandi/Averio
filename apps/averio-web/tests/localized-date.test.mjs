import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const module = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/shared/date/localizedDate.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, module);
const { formatDateInput, parseDateInput, dateInputPlaceholder } = module.exports;

for (const [language, displayed, placeholder] of [
    ['en', '12/06/2026', 'MM/DD/YYYY'],
    ['de', '06.12.2026', 'DD.MM.YYYY'],
    ['hu', '2026. 12. 06.', 'YYYY. MM. DD.'],
]) {
    test(language + ': app language controls date order and round-trips ISO values', () => {
        assert.equal(formatDateInput('2026-12-06', language), displayed);
        assert.equal(parseDateInput(displayed, language), '2026-12-06');
        assert.equal(dateInputPlaceholder(language), placeholder);
        assert.equal(formatDateInput('', language), '');
        assert.equal(parseDateInput('', language), null);
    });
}
test('calendar dates reject rollover, incomplete dates and ambiguous two-digit years', () => {
    for (const [value, language] of [['31.02.2026', 'de'], ['02/29/2026', 'en'], ['2026. 13. 01.', 'hu'], ['2026. 12.', 'hu'], ['12/06/26', 'en']]) {
        assert.equal(parseDateInput(value, language), null);
    }
    assert.equal(parseDateInput('2028. 02. 29.', 'hu'), '2028-02-29');
    assert.equal(parseDateInput('06.12.2026', 'de-DE'), '2026-12-06');
    assert.equal(parseDateInput('2026. 03. 29.', 'hu'), '2026-03-29');
    assert.equal(parseDateInput('2026. 10. 25.', 'hu'), '2026-10-25');
});
