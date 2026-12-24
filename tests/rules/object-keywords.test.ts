import { expect, it } from 'vitest';
import { LintEngine } from '../../src/core/engine.js';
import { allRules } from '../../src/rules/index.js';

const lint = (values: object, output = false) => new LintEngine(allRules, {}).lint([{
  name: 'read', description: 'Read one item', inputSchema: { type: 'object' },
  [output ? 'outputSchema' : 'inputSchema']: { type: 'object', ...values },
}]).filter(d => d.ruleId === 'schema/object-keywords').map(d => d.path);

it.each([[], null, 'x'].map(properties => ({properties})))('rejects $properties', values => {
  expect(lint(values)).toEqual(['inputSchema.properties']);
});
it.each([true, 'x', ['a', 'a'], [3]].map(required => ({required})))('rejects $required', values => {
  expect(lint(values)).toEqual(['inputSchema.required']);
});
it('checks nested output', () => {
  expect(lint({ properties: { row: { required: true } } }, true)).toEqual(['outputSchema.properties.row.required']);
});
it('identifies null children', () => {
  expect(lint({ properties: { id: null } })).toEqual(['inputSchema.properties.id']);
});
it('accepts boolean subschemas and independent required names', () => {
  expect(lint({ properties: { id: false }, required: ['other'] })).toEqual([]);
});
