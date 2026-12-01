import type {
  AgentEnvironment,
  ExecutionState,
  NextStep,
  RecoveryAssessment,
  RecoveryCaller,
  RecoveryToolHints,
  RecoveryVerdict,
  RetrySafety,
  FailureDurability,
  FailureKind,
  RecoveryFinding,
  RecoveryContract,
  RecoveryReport,
  RecoveryRuleId,
  RecoverySample,
  RecoverySampleInput,
  SafetyState,
} from './types.js';
import { DEFAULT_HANG_MS, FAILURE_KINDS } from './types.js';
import { actionableText, findRecoveryTool, looksLikeStatusTool, namesFailingTool, signals, httpStatus } from './signals.js';

const NAMED_TOOL_KINDS = new Set<FailureKind>(['credential', 'permission']);
const RETRY_KINDS = new Set<FailureKind>(['rate_limit', 'timeout']);
const SILENT_KINDS = new Set<FailureKind>(['silent', 'malformed']);
const GENERIC_KINDS = new Set<FailureKind>(['explicit', 'silent', 'malformed']);
const REJECTED_BEFORE_RUN = new Set<FailureKind>(['credential', 'permission', 'rate_limit']);
const HINT_KEYS = new Set(['readOnlyHint', 'destructiveHint', 'idempotentHint']);
const TIMEOUT_TEXT = /\btime(?:d)? out\b/i;
const UNKNOWN_STATE = /\b(?:may already|might have been|unknown whether|unclear if|outcome is unknown|may have been carried out)\b/i;
/** Spec failure lexicon. A success word beside it does not change the severity. */
const FAILURE_WORD = /\b(?:error|failed|failure|exception)\b/i;
/** The word `retry` or the phrase `try again`. "Retrying" and "trying again" do not match. */
const UNNAMED_RETRY = /\bretry\b|\btry again\b/i;
/** Spec human lexicon. Narrower than `signals.human`, which still drives the verdict. */
const HUMAN_HANDOFF = /\b(?:ask the user|a human must|manual approval|cannot be done by the agent|needs a person)\b/i;
/** A call verb, then a token of identifier segments joined by dots. A trailing period is punctuation. */
const CALL_TOKEN = /\b(?:call|retry|invoke|run)\s+`?([A-Za-z0-9_-]{2,64}(?:\.[A-Za-z0-9_-]{2,64})*)`?/gi;
const COMMAND_SPAN = /`[^`]*(?:npm |npx |sudo |export )[^`]*`/gi;
/** A package-manager command through the end of its sentence. */
const COMMAND_SENTENCE = /\b(?:npm|npx|pnpm|yarn|pip|brew|sudo)\b[\s\S]*?(?:[.!?](?=\s|$)|$)/gi;
// Spec stop words, plus `after` and `before`: prepositions like the listed `in`/`at`,
// so "Retry after 30 seconds" does not read `after` as a tool name.
const STOP_WORDS = new Set([
  'the', 'a', 'an', 'this', 'that', 'your', 'user', 'support', 'again', 'later', 'first', 'it', 'them',
  'in', 'on', 'to', 'with', 'for', 'and', 'or', 'if', 'of', 'from', 'into', 'at', 'by', 'then', 'you',
  'do', 'not', 'up', 'out', 'via', 'only', 'please', 'after', 'before',
]);

export interface ScoreOptions {
  hangMs?: number;
  tools?: string[];
  /** What the agent can do besides calling tools. Defaults to tools only. */
  agent?: AgentEnvironment;
  /** Hints per tool name, used when a sample carries none. */
  annotations?: Record<string, RecoveryToolHints>;
}

export function scoreRecovery(
  samples: RecoverySampleInput[],
  options: ScoreOptions = {},
): RecoveryReport {
  const hangMs = options.hangMs ?? DEFAULT_HANG_MS;
  const agent = options.agent ?? {};
  const findings: RecoveryFinding[] = [];
  const assessments: RecoveryAssessment[] = [];
  const verdicts: Record<RecoveryVerdict, number> = { recoverable: 0, needs_human: 0, unrecoverable: 0, undetermined: 0 };
  let recoverable = 0;
  let transient = 0;
  let permanent = 0;

  samples.forEach((input, index) => {
    const sample = normalizeSample(input, options.tools, index, options.annotations);
    if (classifyDurability(sample.kind) === 'transient') transient += 1;
    else permanent += 1;
    const scored = assessSample(sample, hangMs, agent);
    findings.push(...scored.findings);
    assessments.push(scored.assessment);
    verdicts[scored.assessment.verdict] += 1;
    if (!scored.findings.some((finding) => finding.severity === 'error')) recoverable += 1;
  });

  return {
    samples: samples.length,
    errors: findings.filter((finding) => finding.severity === 'error').length,
    warnings: findings.filter((finding) => finding.severity === 'warning').length,
    recoverable,
    transient,
    permanent,
    findings,
    scorer: 'recovery-v2',
    verdicts,
    assessments,
  };
}

export function classifyDurability(kind: FailureKind): FailureDurability {
  if (kind === 'rate_limit' || kind === 'timeout') return 'transient';
  return 'permanent';
}

export function normalizeSample(
  input: RecoverySampleInput,
  fallbackTools: string[] | undefined,
  index: number,
  fallbackAnnotations?: Record<string, RecoveryToolHints>,
): RecoverySample {
  if (!input.tool?.trim()) {
    throw new Error(`Sample ${index + 1} is missing a tool name`);
  }
  if (!FAILURE_KINDS.includes(input.kind)) {
    throw new Error(`Sample ${index + 1} has unknown kind "${String(input.kind)}"`);
  }
  const tools = input.tools ?? fallbackTools;
  if (!tools || tools.length === 0) {
    throw new Error(`Sample ${index + 1} has no tool list. Put tool names on the sample or on the file.`);
  }
  const annotations = resolveHints(input.annotations, input.tool) ?? fallbackAnnotations?.[input.tool];
  return {
    id: input.id ?? `${input.tool}#${index + 1}`,
    tool: input.tool,
    kind: input.kind,
    message: input.message,
    isError: input.isError,
    durationMs: input.durationMs,
    tools,
    ...(annotations ? { annotations } : {}),
    ...(input.retryAfterMs !== undefined ? { retryAfterMs: input.retryAfterMs } : {}),
    ...(input.contract ? { contract: input.contract } : {}),
    ...(input.structuredContent !== undefined ? { structuredContent: input.structuredContent } : {}),
    ...(input.caller === 'shell' ? { caller: 'shell' as const } : {}),
  };
}

/** Sample annotations are either the failing tool's hints or a map from tool name to hints. */
function resolveHints(
  value: RecoverySampleInput['annotations'],
  tool: string,
): RecoveryToolHints | undefined {
  if (!value || typeof value !== 'object') return undefined;
  if (Object.entries(value).some(([key, hint]) => HINT_KEYS.has(key) && typeof hint === 'boolean')) {
    return value as RecoveryToolHints;
  }
  const forTool = (value as Record<string, RecoveryToolHints>)[tool];
  return forTool && typeof forTool === 'object' ? forTool : undefined;
}

/**
 * Retry safety claimed by annotations and contract. Claims, not observations.
 * A missing hint is not false. `readOnlyHint: false` alone is not unsafe.
 */
export function safetyState(hints: RecoveryToolHints | undefined, contract?: RecoveryContract): SafetyState {
  const safe = hints?.readOnlyHint === true || hints?.idempotentHint === true || contract?.sideEffects === 'none';
  const unsafe = hints?.idempotentHint === false || contract?.sideEffects === 'committed';
  if (safe && unsafe) return 'conflict';
  if (safe) return 'verified-safe';
  if (unsafe) return 'verified-unsafe';
  return 'unverified';
}

function applySafetyClaims(safety: SafetyState, fallback: RetrySafety): RetrySafety {
  if (safety === 'verified-safe') return 'safe';
  if (safety === 'verified-unsafe' || safety === 'conflict') return 'unsafe';
  return fallback;
}

/**
 * Named repeats are instructions, including direct retry|repeat when claims prohibit retry.
 * Unnamed: the word retry or the phrase try again, and the longest mentioned tool is not the sample tool.
 * A message that forbids the retry ("Do not retry") is not an instruction to retry.
 */
function isRetryInstruction(text: string, tool: string, tools: string[], checkDirect: boolean): boolean {
  if (!text || signals.retryForbidden(text)) return false;
  const sameTool = new RegExp(`\\b(?:call|retry|repeat|run)\\s+\`?${escapeRegExp(tool)}\`?\\s+again\\b`, 'i');
  const directRetry = new RegExp(`(?:^|[.!?]\\s+|\\n\\s*)(?:please\\s+)?(?:retry|repeat)\\s+\`?${escapeRegExp(tool)}(?![\\w-]|\\.[\\w-])`, 'i');
  if (sameTool.test(text) || (checkDirect && directRetry.test(text))) return true;
  return UNNAMED_RETRY.test(text) && mentionedTool(text, tools) !== tool;
}

/**
 * First token after call|retry|invoke|run that is not a stop word, the failing tool,
 * or a known tool. Package-manager commands are masked through the end of the sentence
 * first, so "Run npm login" and "Run brew install x" yield nothing.
 */
export function foreignToolToken(message: string, tool: string, known: string[]): string | null {
  // The placeholder is neither whitespace nor a token character, so the verb whose object
  // was the command cannot pick up the word after it ("Run `npx pkg login` now").
  const masked = message.replace(COMMAND_SPAN, ' \u0000 ').replace(COMMAND_SENTENCE, ' \u0000 ');
  const knownSet = new Set(known);
  for (const match of masked.matchAll(CALL_TOKEN)) {
    const token = match[1];
    if (STOP_WORDS.has(token.toLowerCase()) || token === tool || knownSet.has(token)) continue;
    return token;
  }
  return null;
}

/**
 * Score one failure from the point of view of an agent with `agent` capabilities.
 * The verdict is a deterministic heuristic over the recorded text. It is not a
 * guarantee that the agent recovers.
 */
export function assessSample(
  sample: RecoverySample,
  hangMs: number = DEFAULT_HANG_MS,
  agent: AgentEnvironment = {},
): { findings: RecoveryFinding[]; assessment: RecoveryAssessment } {
  const findings: RecoveryFinding[] = [];
  const evidence: string[] = [];
  const add = (ruleId: RecoveryRuleId, message: string, severity: 'error' | 'warning' = 'error') =>
    findings.push(finding(sample, ruleId, message, severity));

  const recorded = sample.message !== undefined;
  const text = sample.message?.trim() ?? '';
  const available = [...sample.tools, ...(agent.tools ?? [])];
  const hints = sample.annotations;
  const readOnly = hints?.readOnlyHint === true;
  const safety = safetyState(hints, sample.contract);
  const unknownStateWarning = () => add('recover/unknown-state',
    `\`${sample.tool}\` may or may not have run, and it is not declared safe to repeat. Say whether the change was applied, or name a tool that checks.`,
    'warning');

  function addAnnotationConflict(): void {
    if (safety === 'conflict') {
      add('recover/annotation-conflict',
        `Retry-safety claims for \`${sample.tool}\` disagree (annotations or contract say both safe and unsafe). Treat a retry as unverified.`,
        'warning');
    }
  }

  const overBudget = sample.durationMs !== undefined && sample.durationMs >= hangMs;
  if (sample.kind === 'timeout' || overBudget) {
    add('recover/bounded-hang', overBudget
      ? `Call ran ${sample.durationMs}ms, reaching the ${hangMs}ms hang budget. Cut it off sooner and return an error instead of waiting.`
      : 'Call timed out. Cut it off within the hang budget and return an error that says what state the call left behind.');
    evidence.push(overBudget ? `durationMs=${sample.durationMs}` : 'kind=timeout');
  }

  if (!recorded && !SILENT_KINDS.has(sample.kind)) {
    evidence.push('message not recorded');
    if (sample.kind === 'timeout' && safety !== 'verified-safe') unknownStateWarning();
    addAnnotationConflict();
    const incomplete = incompleteResult(sample, '');
    if (incomplete) add('recover/incomplete-result', incomplete);
    return {
      findings,
      assessment: noEvidenceAssessment(sample, evidence),
    };
  }

  const empty = text.length === 0;
  const silent = SILENT_KINDS.has(sample.kind) || empty;
  // An empty body with isError false is a result, not a failure. Omitted isError means true.
  if (sample.isError !== false && (SILENT_KINDS.has(sample.kind) || (sample.kind === 'explicit' && empty))) {
    add('recover/not-silent', 'Failure has no text an agent can act on. Return an error that names the tool to call next.');
    evidence.push(text.length === 0 ? 'empty message' : `kind=${sample.kind}`);
  }

  const recoveryTool = text ? findRecoveryTool(text, sample.tool, available) : null;
  const selfNamed = text ? namesFailingTool(text, sample.tool) : false;
  const human = signals.human(text);
  const fixArgs = signals.fixArguments(text);
  const timing = signals.retryTiming(text);
  const retryWord = signals.retryWord(text);
  const forbidden = signals.retryForbidden(text);
  const unknownOutcome = signals.outcomeUnknown(text);
  const notApplied = signals.notApplied(text);
  const generic = signals.generic(text);
  const blocked = reachableBlocker(text, agent, sample.caller);
  const status = httpStatus(text);
  // The recorded kind is what the client saw. An HTTP status in the text says more
  // when the kind is generic (`explicit`, `silent`, `malformed`).
  const contentKind: FailureKind = !GENERIC_KINDS.has(sample.kind) || status === null
    ? sample.kind
    : status === 401 ? 'credential'
      : status === 403 ? 'permission'
        : status === 429 ? 'rate_limit'
          : status === 408 || status === 504 ? 'timeout'
            : sample.kind;
  const credential = signals.credential(text);
  const notFound = status === 404 || status === 410 ? { phrase: String(status) } : signals.notFound(text);
  const serverTransient = status !== null && [500, 502, 503].includes(status);
  const transient = RETRY_KINDS.has(contentKind) || Boolean(signals.transient(text)) || serverTransient
    || (status === 409 && Boolean(retryWord));
  if (status !== null) evidence.push(`HTTP ${status}`);
  if (credential) evidence.push(`"${credential.phrase}"`);

  if (recoveryTool) evidence.push(`names tool \`${recoveryTool}\``);
  if (human) evidence.push(`"${human.phrase}"`);
  if (fixArgs) evidence.push(`"${fixArgs.phrase}"`);
  if (timing) evidence.push(`"${timing.phrase}"`);
  if (sample.retryAfterMs !== undefined) evidence.push(`retryAfterMs=${sample.retryAfterMs}`);
  if (forbidden) evidence.push(`"${forbidden.phrase}"`);
  if (unknownOutcome) evidence.push(`"${unknownOutcome.phrase}"`);
  if (notApplied) evidence.push(`"${notApplied.phrase}"`);
  if (blocked) evidence.push(`asks for ${blocked}`);

  // Argument guidance cannot prove an operation stopped before writes. An explicit
  // uncertainty claim also prevents treating a contradictory no-write claim as proof.
  const executionUncertain = Boolean(unknownOutcome || (contentKind === 'timeout' && !notApplied));
  const executionState: ExecutionState = executionUncertain
    ? 'unknown'
    : notApplied || fixArgs || REJECTED_BEFORE_RUN.has(sample.kind)
      ? 'not_executed'
      : silent && !readOnly ? 'unknown' : 'failed';
  // A reply mentioning deduplication does not establish that it applied to this call.
  const inferredRetrySafety = executionState === 'not_executed'
    ? 'safe'
    : executionState === 'unknown'
      ? 'unsafe'
      : hints?.destructiveHint === false ? 'safe' : 'unknown';
  const retrySafety = applySafetyClaims(safety, inferredRetrySafety);
  if (hints) evidence.push(`hints ${JSON.stringify(hints)}`);

  const retryInvited = Boolean(retryWord || timing || sample.retryAfterMs !== undefined || (selfNamed && RETRY_KINDS.has(sample.kind)));
  const statusTool = recoveryTool !== null && looksLikeStatusTool(recoveryTool);

  const retryInstruction = isRetryInstruction(text, sample.tool, sample.tools,
    safety === 'verified-unsafe' || safety === 'conflict');
  if (safety !== 'unverified') evidence.push(`safety ${safety}`);

  const foreignTool = text ? foreignToolToken(text, sample.tool, available) : null;
  if (foreignTool) evidence.push(`names unknown tool \`${foreignTool}\``);

  // Spec: fires only when `mentionedTool` finds no listed tool. That includes the failing
  // tool, as in 1.0.4, so a message that names `sample.tool` is not this error.
  if (NAMED_TOOL_KINDS.has(sample.kind) && mentionedTool(text, available) === null && !foreignTool) {
    add('recover/names-tool',
      'Credential or permission error does not name a tool on this server. Say which tool to call, for example `login`, then retry.');
  }

  // Only a declared rate limit on a tool claimed safe to repeat. Naming the call helped
  // when the call had not committed; it is no reason to repeat an unverified write.
  if (sample.kind === 'rate_limit' && safety === 'verified-safe' && mentionedTool(text, sample.tools) !== sample.tool) {
    add('recover/names-retry', `Rate-limit text does not name the call to repeat. Name \`${sample.tool}\` instead of "wait and retry".`);
  }

  // P0 keeps the legacy URL lint. A URL quoted only as data does not
  // become an actionable browser step in the separate Recovery assessment.
  const blockedForLint = blocked ?? (!agent.browser && WEB_URL.test(text) ? 'a web page' : null);
  if (blockedForLint) {
    const namedTool = recoveryTool ?? mentionedTool(text, sample.tools);
    if (namedTool) {
      add('recover/agent-reachable',
        `Next step still mentions ${blockedForLint} beside tool \`${namedTool}\`. Agents follow that step and stop. Leave only the tool call.`,
        'warning');
    } else {
      add('recover/agent-reachable',
        `Next step asks for ${blockedForLint}, which this agent cannot do with its tools. Name a tool from this server instead.`);
    }
  }

  if (retryInstruction && safety === 'verified-unsafe') {
    add('recover/retry-unsafe',
      `The message tells the agent to retry \`${sample.tool}\`, which is declared non-idempotent or to have committed side effects. A retry can repeat the side effect. Name a tool that reads the current state instead.`);
  }
  if (retryInstruction && (safety === 'unverified' || safety === 'conflict')) {
    add('recover/retry-unverified',
      `The message tells the agent to retry \`${sample.tool}\`, but nothing declares the retry safe. Declare readOnlyHint or idempotentHint, or name a tool that reads the current state.`,
      'warning');
  }

  if (safety !== 'verified-safe' && (sample.kind === 'timeout' || TIMEOUT_TEXT.test(text) || UNKNOWN_STATE.test(text))) {
    unknownStateWarning();
  }

  // Omitted isError means true, so only an explicit `false` can be success-shaped.
  if (sample.isError === false && text && FAILURE_WORD.test(text)) {
    add('recover/ambiguous-status',
      'The result is not marked isError, but the text reports a failure. Set isError: true when the call failed, so the agent does not read it as success.',
      'warning');
  }

  if (foreignTool) {
    add('recover/wrong-recovery-tool',
      `Next step names \`${foreignTool}\`, which is not a tool on this server. Name a tool from tools/list.`,
      NAMED_TOOL_KINDS.has(sample.kind) ? 'error' : 'warning');
  }

  const textKind = textFailureKind(sample, hangMs);
  if ((NAMED_TOOL_KINDS.has(sample.kind) && RETRY_KINDS.has(textKind))
    || (RETRY_KINDS.has(sample.kind) && NAMED_TOOL_KINDS.has(textKind))) {
    add('recover/durability-disagrees',
      `Declared kind \`${sample.kind}\` is ${classifyDurability(sample.kind)}, but the text reads as \`${textKind}\`. A retry and an access fix need different next steps. Make the kind and the text agree.`,
      'warning');
  }

  addAnnotationConflict();

  const handoff = HUMAN_HANDOFF.exec(text);
  if (handoff && mentionedTool(text, sample.tools) === null) {
    add('recover/human-handoff',
      `Next step needs a person ("${handoff[0]}"). ${agent.human ? 'The agent should stop and ask.' : 'This agent has no person to ask, so it can only stop and report.'}`,
      'warning');
  }

  if (generic && !recoveryTool && !silent) {
    add('recover/no-next-step', `"${generic.phrase}" gives the agent nothing to do next. Say what failed and which tool or argument to change.`, 'warning');
    evidence.push(`generic "${generic.phrase}"`);
  }

  const incomplete = incompleteResult(sample, text);
  if (incomplete) add('recover/incomplete-result', incomplete);

  // The verdict answers "what can the agent do next", from the text it received.
  // Message-quality findings (names-tool, names-retry, not-silent) do not decide it:
  // a vague rate-limit message is still a rate limit an agent can back off from.
  // Only a step that is unsafe to take (`recover/retry-unsafe`) blocks recovery.
  const accessProblem = !empty && (NAMED_TOOL_KINDS.has(contentKind) || Boolean(credential));
  const unsafe = findings.some((f) => f.ruleId === 'recover/retry-unsafe');
  const nextStep: NextStep = recoveryTool
    ? (statusTool && executionState === 'unknown' ? 'check_status' : 'call_tool')
    : human || blocked || (forbidden && executionState === 'unknown')
      ? 'ask_human'
      : accessProblem
        ? 'ask_human'
        : fixArgs && !executionUncertain
          ? 'fix_arguments'
          : empty || forbidden || unsafe
            ? 'none'
            : (retryInvited || transient) && retrySafety !== 'unsafe'
              ? 'retry'
              : notFound && !generic && !executionUncertain
                ? 'fix_arguments'
                : 'none';
  if (accessProblem && nextStep === 'ask_human' && !human && !blocked) {
    evidence.push('access problem with no tool to fix it: the account owner has to act');
  }

  let verdict: RecoveryVerdict;
  if (unsafe) verdict = 'unrecoverable';
  else if (nextStep === 'ask_human') verdict = 'needs_human';
  else if (nextStep !== 'none') verdict = 'recoverable';
  else if (executionState === 'unknown' && !forbidden && !empty) verdict = 'undetermined';
  else if (empty || generic || forbidden) verdict = 'unrecoverable';
  else if (refineDurability(contentKind, text) === 'permanent') verdict = 'unrecoverable';
  else verdict = 'undetermined';

  const explicitSignal = Boolean(recoveryTool || human || fixArgs || timing || sample.retryAfterMs !== undefined || forbidden
    || blocked || (empty && silent) || notApplied || credential);
  const confidence: RecoveryAssessment['confidence'] = verdict === 'undetermined'
      || (nextStep === 'fix_arguments' && !fixArgs)
    ? 'low'
    : explicitSignal ? 'high' : 'medium';

  const seen = new Set<RecoveryRuleId>();
  const deduped = findings.filter((f) => (seen.has(f.ruleId) ? false : (seen.add(f.ruleId), true)));
  // A timeout with an empty body carries no more evidence than one with no message at all:
  // nothing says whether the call ran. Both get the same assessment. Findings stay as scored.
  if (sample.kind === 'timeout' && empty) {
    if (!evidence.includes('empty message')) evidence.push('empty message');
    return { findings: deduped, assessment: noEvidenceAssessment(sample, evidence) };
  }
  return {
    findings: deduped,
    assessment: {
      sampleId: sample.id ?? sample.tool,
      tool: sample.tool,
      verdict,
      confidence,
      nextStep,
      recoveryTool,
      durability: refineDurability(contentKind, text),
      executionState,
      retrySafety,
      evidence,
    },
  };
}

/**
 * Assessment when there is no text to read: the message was not recorded, or a timeout
 * returned an empty body. A timeout leaves the execution state unknown, so a retry is
 * unsafe unless consistent tool hints or the result contract declare it safe.
 */
function noEvidenceAssessment(sample: RecoverySample, evidence: string[]): RecoveryAssessment {
  const safety = safetyState(sample.annotations, sample.contract);
  const executionState: ExecutionState = sample.kind === 'timeout'
    ? 'unknown'
    : REJECTED_BEFORE_RUN.has(sample.kind) ? 'not_executed' : 'failed';
  return {
    sampleId: sample.id ?? sample.tool,
    tool: sample.tool,
    verdict: 'undetermined',
    confidence: 'low',
    nextStep: 'none',
    recoveryTool: null,
    durability: refineDurability(sample.kind, ''),
    executionState,
    retrySafety: applySafetyClaims(safety, executionState === 'unknown' ? 'unsafe' : 'unknown'),
    evidence,
  };
}

/**
 * `recover/incomplete-result`: a result not marked isError that breaks its declared contract.
 * Runs only with a contract. Omitted isError means true, so only an explicit `false` is checked.
 * Returns the finding text, or null.
 */
function incompleteResult(sample: RecoverySample, text: string): string | null {
  const contract = sample.contract;
  if (!contract || sample.isError !== false) return null;
  const structured = sample.structuredContent;
  const emptyList = Array.isArray(structured) && structured.length === 0
    || (structured === undefined && /^\[\s*\]$/.test(text));
  const paths = contract.requiredPaths ?? [];
  if (emptyList && contract.allowsEmpty === false) {
    return 'The contract does not allow an empty list. Return a non-empty result or set isError: true.';
  }
  if (paths.length > 0) {
    if (typeof structured !== 'object' || structured === null) {
      return `The contract requires ${paths.join(', ')} in structuredContent, but structuredContent is ${structured === undefined ? 'absent' : structured === null ? 'null' : `a ${typeof structured}`}. Return the declared structure or set isError: true.`;
    }
    const missing = paths.find((path) => !resolvesPointer(structured, path));
    if (missing !== undefined) {
      return `The contract requires \`${missing}\` in structuredContent, and it is missing. Return the full result or set isError: true.`;
    }
  }
  if (contract.requiresBody === true && text.length === 0 && structured === undefined) {
    return 'The contract requires a body, but the result has no text and no structuredContent. Return the result or set isError: true.';
  }
  return null;
}

/** Whether an RFC 6901 JSON pointer resolves in `value`. "" is the whole value. */
function resolvesPointer(value: unknown, pointer: string): boolean {
  if (pointer === '') return true;
  if (!pointer.startsWith('/') || /~(?![01])/.test(pointer)) return false;
  let current: unknown = value;
  for (const raw of pointer.slice(1).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9]\d*)$/.test(key) || Number(key) >= current.length) return false;
      current = current[Number(key)];
    } else if (typeof current === 'object' && current !== null && Object.prototype.hasOwnProperty.call(current, key)) {
      current = (current as Record<string, unknown>)[key];
    } else {
      return false;
    }
  }
  return true;
}

/**
 * What `classifyFailure` reads from the text alone. `timedOut` is never forced from the
 * declared kind. A declared timeout passes duration as absent, so a `403` can surface.
 */
function textFailureKind(sample: RecoverySample, hangMs: number): FailureKind {
  const duration = sample.kind === 'timeout' ? undefined : sample.durationMs;
  return classifyFailure({
    message: sample.message ?? '',
    isError: sample.isError,
    durationMs: duration ?? 0,
    hangMs: duration === undefined ? Number.POSITIVE_INFINITY : hangMs,
  });
}

function refineDurability(kind: FailureKind, text: string): 'transient' | 'permanent' | 'unknown' {
  if (RETRY_KINDS.has(kind) || signals.transient(text)) return 'transient';
  if (NAMED_TOOL_KINDS.has(kind) || signals.permanent(text) || signals.fixArguments(text)) return 'permanent';
  return 'unknown';
}

function reachableBlocker(text: string, agent: AgentEnvironment, caller?: RecoveryCaller): BlockedStep | null {
  if (!text.trim()) return null;
  // Each step is checked on its own, so clearing one does not hide another.
  // A shell caller clears only the terminal step. It does not clear config edits or web pages.
  if (TERMINAL.test(text) && !(agent.shell || caller === 'shell')) return 'a terminal command';
  if (CONFIG.test(text) && !agent.fileEdit) return 'a config change';
  if (WEB.test(text) && !agent.browser) return 'a web page';
  return null;
}

function finding(
  sample: RecoverySample,
  ruleId: RecoveryRuleId,
  message: string,
  severity: 'error' | 'warning' = 'error',
): RecoveryFinding {
  return {
    ruleId,
    severity,
    tool: sample.tool,
    sampleId: sample.id ?? sample.tool,
    message,
    durability: classifyDurability(sample.kind),
  };
}

/** 1.0.x helper, kept for SDK users: returns any listed tool the text names, the failing tool included. */
export function mentionedTool(message: string, tools: string[]): string | null {
  const visible = actionableText(message);
  const ordered = [...tools].filter((tool) => tool.trim().length > 0).sort((a, b) => b.length - a.length);
  for (const tool of ordered) {
    const pattern = new RegExp(`(^|[^A-Za-z0-9_-])${escapeRegExp(tool)}(?![A-Za-z0-9_-])`);
    if (pattern.test(visible)) return tool;
  }
  return null;
}

export type BlockedStep = 'a terminal command' | 'a config change' | 'a web page';

export function unreachableStep(message: string): BlockedStep | null {
  if (!message.trim()) return null;
  if (TERMINAL.test(message)) return 'a terminal command';
  if (CONFIG.test(message)) return 'a config change';
  if (WEB.test(message)) return 'a web page';
  return null;
}

/** Description lint ignores a bare URL. Error text still treats a URL as a step the agent cannot open. */
export function instructionBlocker(message: string): BlockedStep | null {
  if (!message.trim()) return null;
  if (TERMINAL.test(message)) return 'a terminal command';
  if (CONFIG.test(message)) return 'a config change';
  if (WEB_INSTRUCTION.test(message)) return 'a web page';
  return null;
}

const TERMINAL = /\b(npm|npx|pnpm|yarn|pip|brew|sudo)\s+\S|\b(in (your |the )?terminal|command line|shell command)\b|`[^`]*(npm |npx |sudo |export )/i;
const CONFIG = /\b(?:config(?:uration)? file|environment variable|env var|edit your config)\b|(?:^|[\s`'"(])\.env\b|\b[Ss]et [A-Z][A-Z0-9_]{2,}\b|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\s*=/;
// A URL is a step only when the text tells the reader to go there. A quoted request
// (`GET https://api.example.com/x: 404`) is the failed call, not an instruction.
const WEB_URL = /\bhttps?:\/\/\S/i;
const WEB = /\b(?:open|visit|go to|navigate to|see|sign in at|log in at|sign up at|authori[sz]e at|install from|download from)\s+(?:\w+\s+){0,3}<?https?:\/\/\S|\b(open|visit|go to|sign in at|log in at)\b[^.]{0,80}\b(browser|page|dashboard)\b/i;
const WEB_INSTRUCTION = /\b(open|visit|go to|sign in at|log in at)\b[^.]{0,80}\b(browser|page|dashboard)\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function classifyFailure(input: {
  message: string;
  isError?: boolean;
  durationMs: number;
  hangMs: number;
  timedOut?: boolean;
}): FailureKind {
  const text = input.message.trim();
  if (input.timedOut || input.durationMs >= input.hangMs || TIMEOUT_TEXT.test(text)) {
    return 'timeout';
  }
  // Not "try again later" or "Wait before retrying.": those do not prove a rate limit.
  if (/rate limit|too many requests|\b429\b|rate limiting/i.test(text)) return 'rate_limit';
  if (/unauthori[sz]ed|invalid (token|api key|credential)|expired (token|credential)|\b401\b/i.test(text)) {
    return 'credential';
  }
  if (/\bforbidden\b|permission denied|\b403\b/i.test(text)) return 'permission';
  if (input.isError === false && text.length === 0) return 'silent';
  if (text.length === 0) return 'malformed';
  return 'explicit';
}
