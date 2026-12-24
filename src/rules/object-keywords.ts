import type { Rule } from '../core/rule.js';
import type { Diagnostic } from '../core/diagnostic.js';
import { walkSchema } from '../utils/schema-walker.js';
import { rootObject } from './root-object.js';

const id = 'schema/object-keywords';
const clients = rootObject.clients;
const record = (value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value);

export const objectKeywords: Rule = {
  id, clients, severity: 'error',
  description: 'Validate properties and required at every object schema node.',
  docs: {
    why: 'Malformed keyword values can prevent clients from loading the tool.',
    badExample: { type: 'object', properties: [], required: 'id' },
    goodExample: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    fixNote: 'Use a property map and a list of unique string names.',
  },
  check(tool) {
    const issues: Diagnostic[] = [];
    walkSchema(tool.inputSchema, (schema, node) => {
      const report = (key: string, reason: string) => {
        const path = node ? `inputSchema.${node}.${key}` : `inputSchema.${key}`;
        issues.push({ ruleId: id, severity: 'error', toolName: tool.name, clients, path, message: `${path} ${reason}.` });
      };
      const { properties, required } = schema;
      if (properties !== undefined) {
        if (!record(properties)) report('properties', 'must be an object');
        else for (const [key, child] of Object.entries(properties)) {
          if (!record(child) && typeof child !== 'boolean') report(`properties.${key}`, 'must be a schema object or boolean');
        }
      }
      // The dedicated no-required-false rule provides a safe fix.
      if (required !== undefined && required !== false &&
          (!Array.isArray(required) || required.some(name => typeof name !== 'string') || new Set(required).size !== required.length)) {
        report('required', 'must be an array of unique strings');
      }
    });
    return issues;
  },
};
