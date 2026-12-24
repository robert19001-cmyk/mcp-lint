import { objectKeywords } from './object-keywords.js';
import type { Rule } from '../core/rule.js';
import { noRequiredFalse } from './no-required-false.js';
import { noContentEncoding } from './no-content-encoding.js';
import { descriptionExists } from './description-exists.js';
import { noEmptyEnum } from './no-empty-enum.js';
import { maxDepth } from './max-depth.js';
import { noRecursiveRefs } from './no-recursive-refs.js';
import { validJsonSchemaSubset } from './valid-json-schema-subset.js';
import { noUnsupportedFormats } from './no-unsupported-formats.js';
import { claudeNoTypeArray } from './client-specific/claude.js';
import { continueNoDefaultValues } from './client-specific/continue.js';
import { cursorNoDefaultWithoutType, cursorNoMissingTitle } from './client-specific/cursor.js';
import { geminiNoOptionalWithoutDefault, geminiNoNestedObjects } from './client-specific/gemini.js';
import { vscodeMaxParams } from './client-specific/vscode.js';
import { windsurfNoUnionTypes } from './client-specific/windsurf.js';
import { clineDescriptionMaxLength } from './client-specific/cline.js';
import { openaiNoAdditionalProperties, openaiStrictTypes } from './client-specific/openai.js';
import { noUnreachableInstruction } from './agent-unreachable.js';
import { destructiveUnmarked, readonlyConflict } from './destructive-hint.js';
import { toolNameClientSafe, toolNameDuplicate, toolNameServerCollision } from './tool-name.js';
import { catalogRules } from './catalog.js';
import { rootObject } from './root-object.js';
import { RULE_EVIDENCE } from './evidence.js';

export const allRules: Rule[] = [
  noRequiredFalse,
  noContentEncoding,
  descriptionExists,
  noEmptyEnum,
  maxDepth,
  noRecursiveRefs,
  validJsonSchemaSubset,
  noUnsupportedFormats,
  claudeNoTypeArray,
  continueNoDefaultValues,
  cursorNoDefaultWithoutType,
  cursorNoMissingTitle,
  geminiNoOptionalWithoutDefault,
  geminiNoNestedObjects,
  vscodeMaxParams,
  windsurfNoUnionTypes,
  clineDescriptionMaxLength,
  openaiNoAdditionalProperties,
  openaiStrictTypes,
  noUnreachableInstruction,
  destructiveUnmarked,
  readonlyConflict,
  toolNameClientSafe,
  toolNameDuplicate,
  toolNameServerCollision,
  rootObject,
  objectKeywords,
  ...catalogRules,
];

for (const rule of allRules) {
  const evidence = RULE_EVIDENCE[rule.id];
  if (evidence && !rule.evidence) rule.evidence = evidence;
}

export { RULE_EVIDENCE, ruleEvidence } from './evidence.js';
export type { RuleEvidence, EvidenceCategory, EvidenceConfidence } from './evidence.js';
