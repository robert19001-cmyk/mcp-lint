export type FailureKind =
  | 'credential'
  | 'permission'
  | 'rate_limit'
  | 'explicit'
  | 'silent'
  | 'timeout'
  | 'malformed';

export type RecoveryRuleId =
  | 'recover/names-tool'
  | 'recover/names-retry'
  | 'recover/agent-reachable'
  | 'recover/not-silent'
  | 'recover/bounded-hang'
  | 'recover/retry-unsafe'
  | 'recover/retry-unverified'
  | 'recover/unknown-state'
  | 'recover/annotation-conflict'
  | 'recover/ambiguous-status'
  | 'recover/wrong-recovery-tool'
  | 'recover/durability-disagrees'
  | 'recover/human-handoff'
  | 'recover/incomplete-result'
  /** @deprecated Not emitted since the rule specification. Replaced by `recover/human-handoff`. Kept so old reports type-check. */
  | 'recover/human-required'
  | 'recover/no-next-step'
  /** @deprecated Not emitted since the rule specification. Replaced by `recover/retry-unsafe`. Kept so old reports type-check. */
  | 'recover/unsafe-retry'
  /** @deprecated Not emitted since the rule specification. Replaced by `recover/unknown-state`. Kept so old reports type-check. */
  | 'recover/unknown-outcome';

/**
 * Behavior hints of the failing tool, as declared in tools/list. Absent hints are not false.
 * These are claims by the server, not observations of the tool.
 */
export interface RecoveryToolHints {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

/**
 * Result contract, version 1. Every field is optional. `sideEffects` is a retry-safety claim.
 * The other fields drive `recover/incomplete-result` on a result that is not marked isError.
 */
export interface RecoveryContract {
  /** A success must carry non-empty text or structuredContent. */
  requiresBody?: boolean;
  /** JSON pointers (RFC 6901) that must resolve in structuredContent. */
  requiredPaths?: string[];
  /** Default true. */
  allowsEmpty?: boolean;
  sideEffects?: 'none' | 'unknown' | 'committed';
}

/** Retry safety claimed by annotations and contract. Not proof of behavior. */
export type SafetyState = 'verified-safe' | 'verified-unsafe' | 'conflict' | 'unverified';

/**
 * What the agent that reads the error can actually do. Every field is optional.
 * Unset means "not available", except `tools`, which adds to the server tool list.
 */
export interface AgentEnvironment {
  /** Tools from other servers or built-ins the agent can also call. */
  tools?: string[];
  /** The agent can run shell commands. */
  shell?: boolean;
  /** The agent can edit config files or environment variables. */
  fileEdit?: boolean;
  /** The agent can open and operate a web page. */
  browser?: boolean;
  /** A person is reachable to approve, sign in, or grant access. */
  human?: boolean;
}

export interface RecoverySample {
  id?: string;
  tool: string;
  kind: FailureKind;
  message?: string;
  isError?: boolean;
  durationMs?: number;
  tools: string[];
  annotations?: RecoveryToolHints;
  retryAfterMs?: number;
  contract?: RecoveryContract;
  structuredContent?: unknown;
  caller?: RecoveryCaller;
}

/** Who reads the error. `shell` suppresses only the terminal step, and does not authorize the command. */
export type RecoveryCaller = 'tools-only' | 'shell';

export interface RecoverySampleInput {
  id?: string;
  tool: string;
  kind: FailureKind;
  message?: string;
  /** Omitted means true. */
  isError?: boolean;
  durationMs?: number;
  tools?: string[];
  /**
   * Hints of the failing tool, either directly or as a map from tool name to hints.
   * Falls back to RecoveryFile.annotations[tool].
   */
  annotations?: RecoveryToolHints | Record<string, RecoveryToolHints>;
  /** A Retry-After value the transport reported, in milliseconds. */
  retryAfterMs?: number;
  /** Absent means `recover/incomplete-result` does not run. */
  contract?: RecoveryContract;
  /** Any JSON value. Read only when a contract is present. */
  structuredContent?: unknown;
  /** Absent means `tools-only`. `shell` suppresses only the terminal step; config edits and web pages stay blocked. */
  caller?: RecoveryCaller;
}

export interface RecoveryFile {
  tools: string[];
  hangMs?: number;
  samples: RecoverySampleInput[];
  /** What the agent can do besides calling the listed tools. */
  agent?: AgentEnvironment;
  /** Hints per tool name, as declared in tools/list. */
  annotations?: Record<string, RecoveryToolHints>;
}

export type RecoveryVerdict = 'recoverable' | 'needs_human' | 'unrecoverable' | 'undetermined';
export type NextStep = 'call_tool' | 'retry' | 'fix_arguments' | 'check_status' | 'ask_human' | 'none';
export type ExecutionState = 'not_executed' | 'unknown' | 'failed';
export type RetrySafety = 'safe' | 'unsafe' | 'unknown';

/** Per-sample reasoning. Deterministic, heuristic, and not a guarantee that recovery works. */
export interface RecoveryAssessment {
  sampleId: string;
  tool: string;
  verdict: RecoveryVerdict;
  confidence: 'high' | 'medium' | 'low';
  nextStep: NextStep;
  /** A tool other than the failing one that the message points to, if any. */
  recoveryTool: string | null;
  durability: 'transient' | 'permanent' | 'unknown';
  executionState: ExecutionState;
  retrySafety: RetrySafety;
  /** The phrases that drove the verdict, quoted from the message or the sample. */
  evidence: string[];
}

export type FailureDurability = 'transient' | 'permanent';

export interface RecoveryFinding {
  ruleId: RecoveryRuleId;
  severity: 'error' | 'warning';
  tool: string;
  sampleId: string;
  message: string;
  durability: FailureDurability;
}

export interface RecoveryReport {
  samples: number;
  errors: number;
  warnings: number;
  recoverable: number;
  transient: number;
  permanent: number;
  findings: RecoveryFinding[];
  /** Scorer version. Absent in reports from 1.0.x. */
  scorer?: 'recovery-v2';
  /** Count of each verdict. `recoverable` above stays "samples without an error finding". */
  verdicts?: Record<RecoveryVerdict, number>;
  assessments?: RecoveryAssessment[];
}

export const DEFAULT_HANG_MS = 15_000;

export const FAILURE_KINDS: readonly FailureKind[] = [
  'credential',
  'permission',
  'rate_limit',
  'explicit',
  'silent',
  'timeout',
  'malformed',
];
