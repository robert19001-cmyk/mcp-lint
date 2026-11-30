/**
 * Deterministic text signals in a tool error message.
 *
 * Every detector returns the matched phrase so the scorer can quote its evidence.
 * These are English-language heuristics. A missing match means "not stated",
 * never "not true".
 */

export interface Signal {
  phrase: string;
}

function first(pattern: RegExp, text: string): Signal | null {
  const match = pattern.exec(text);
  return match ? { phrase: match[0].trim() } : null;
}

/** Explicit retry timing: "retry after 30s", "try again in 5 minutes", "Retry-After: 12". */
const RETRY_TIMING = /\b(?:retry[- ]after|try again (?:in|after)|wait(?: for)?|retry in|resets? (?:in|at)|available again in)\s*:?\s*(?:about\s+)?\d+(?:\.\d+)?\s*(?:ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hours?)?\b|\bretry[- ]after\b[^.]{0,40}\d/i;
/** Any instruction to repeat the call. */
const RETRY_WORD = /\b(?:retry|retrying|re-try|try again|try it again|call (?:it|this|the tool) again|again later|resubmit|re-run|rerun)\b/i;
/** The message forbids a retry. */
const RETRY_FORBIDDEN = /\b(?:do not|don't|must not|never|should not|cannot safely|not safe to)\s+(?:retry|re-try|resubmit|repeat|call (?:it|this) again|try again)\b/i;
/** The message says whether a side effect happened is not known. */
const OUTCOME_UNKNOWN = /\b(?:may|might|could) (?:have )?(?:already )?(?:been |be )?(?:applied|processed|executed|charged|sent|created|completed|committed|succeeded|gone through)\b|\b(?:status|outcome|result) (?:is )?(?:unknown|uncertain|unclear)\b|\bunknown whether\b|\bcould not (?:confirm|verify) (?:whether|if)\b|\bin an unknown state\b/i;
/** The message says the operation definitely did not happen. */
const NOT_APPLIED = /\b(?:no changes? (?:were|was) made|nothing was (?:changed|charged|sent|created|written)|was not (?:applied|processed|executed|charged|sent|created)|has not been (?:applied|processed|charged|sent|created)|rolled back|not executed)\b/i;
const IDEMPOTENCY = /\b(?:idempotency[- _]?key|idempotent|safe to retry|request[_ -]?id\b[^.]{0,30}\bretry)\b/i;

/** A person must act: grant, approve, pay, sign in interactively. */
const HUMAN = /\b(?:administrator|admin(?:s)? (?:must|needs? to|has to|should)|ask (?:the|your) (?:user|admin|administrator|owner)|(?:the )?user (?:must|needs? to|has to|should)|requires? (?:human|manual|user|admin) (?:approval|action|intervention|review)|approval (?:is )?required|needs? (?:approval|to be approved)|contact (?:support|your (?:admin|administrator|organization|workspace owner))|grant (?:access|permission|the app)|(?:upgrade|change) (?:your )?(?:plan|subscription|billing)|(?:add|update) (?:a )?payment method|billing (?:issue|required|limit)|insufficient (?:credits|balance|funds|quota)|quota exceeded|exceeded (?:your |the )?(?:\w+ ){0,3}quota|consent (?:is )?required|re-?authori[sz]e (?:the )?(?:app|integration) in)\b/i;

/** The agent can fix its own call. */
const FIX_ARGUMENTS = /\b(?:invalid (?:argument|arguments|parameter|parameters|input|value|params?|request body|format)|(?:is|are) required|missing (?:required )?(?:field|parameter|argument|value|property)|must be (?:a|an|one of|between|at least|at most|less|greater|non-empty|positive|provided|specified|set)|expected (?:a |an )?\w+[^.]{0,30}\b(?:got|received|but)\b|not a valid|validation (?:error|failed)|unknown (?:field|parameter|argument|property)|(?:value|parameter|argument) out of range|unrecognized (?:field|parameter|argument)|malformed (?:argument|input|request|json)|failed validation|no (?:\w+ ){0,2}(?:parameters?|arguments?|fields?|values?) (?:were |was )?(?:provided|given|specified)|outside (?:the |of )?allowed|(?:allowed|valid|supported) values? (?:are|is)|must be within)\b/i;

/** Transient conditions that are not a rate limit or a timeout. */
const TRANSIENT = /\b(?:temporar(?:y|ily)|try again later|service unavailable|\b503\b|\b502\b|\b504\b|bad gateway|overloaded|unavailable right now|connection (?:reset|refused|closed)|ECONNRESET|ETIMEDOUT|network error)\b/i;
/** Conditions that a retry does not change. */
const PERMANENT = /\b(?:not found|does not exist|doesn't exist|no such|already exists|conflict|unsupported|not supported|not allowed|forbidden|permission denied|unauthori[sz]ed|invalid (?:token|credential|api key)|expired|deleted|archived|too large|larger than|exceeds? (?:the )?(?:\w+ ){0,2}(?:size|byte|length) limit)\b/i;
/** The credential itself is wrong or missing: a person has to supply a working one. */
const CREDENTIAL = /\b(?:unauthori[sz]ed|bad credentials|authentication (?:failed|required)|invalid (?:api[ _-]?key|token|access token|credentials?)|(?:api[ _-]?key|token|access token|credentials?) (?:is |are |was |has )?(?:invalid|expired|revoked|missing|been revoked))\b/i;
/** The referenced object is not there. Usually the agent passed a wrong id, path or URL. */
const NOT_FOUND = /\b(?:not found|could not find|couldn't find|does not exist|doesn't exist|no such)\b/i;
/** An HTTP status in the text: `"status":404`, `statusCode: 429`, `status code 404`, `404 Not Found`. */
const HTTP_STATUS = /"status(?:Code)?"\s*:\s*([45]\d\d)\b|\bstatus(?:[ _]?code)?\s*:?\s*([45]\d\d)\b|(?:^|[\s:(])([45]\d\d)\s+[A-Z][a-z]/;
/** Generic failure with no next step. */
const GENERIC = /^(?:error|internal (?:server )?error|unknown error|an? (?:unexpected |unknown )?error (?:occurred|has occurred)|something went wrong|failed|request failed|operation failed|tool (?:execution )?failed)\.?$/i;

export const signals = {
  retryTiming: (text: string) => first(RETRY_TIMING, text),
  retryWord: (text: string) => first(RETRY_WORD, text),
  retryForbidden: (text: string) => first(RETRY_FORBIDDEN, text),
  outcomeUnknown: (text: string) => first(OUTCOME_UNKNOWN, text),
  notApplied: (text: string) => first(NOT_APPLIED, text),
  idempotency: (text: string) => first(IDEMPOTENCY, text),
  human: (text: string) => first(HUMAN, text),
  fixArguments: (text: string) => first(FIX_ARGUMENTS, text),
  transient: (text: string) => first(TRANSIENT, text),
  permanent: (text: string) => first(PERMANENT, text),
  generic: (text: string) => (GENERIC.test(text.trim()) ? { phrase: text.trim() } : null),
  credential: (text: string) => first(CREDENTIAL, text),
  notFound: (text: string) => first(NOT_FOUND, text),
};

/** First HTTP 4xx/5xx status the text reports, or null. */
export function httpStatus(text: string): number | null {
  const match = HTTP_STATUS.exec(text);
  if (!match) return null;
  return Number(match[1] ?? match[2] ?? match[3]);
}

const NEGATION_BEFORE = /\b(?:do not|don't|never|must not|should not|cannot|can't|instead of|not)\s+(?:\w+\s+){0,3}$/i;
const STATUS_TOOL = /(?:^|[_.-])(?:get|status|check|list|find|lookup|search|read|fetch|retrieve|describe|show|verify|query|view)(?:$|[_.-])/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Strip text the agent cannot act on as a tool call: shell commands and URLs. */
export function actionableText(message: string): string {
  // Inline code that holds a command goes first, whole. Stripping only `npx pkg`
  // used to leave `login` from `npx pkg login` behind as if it were a tool call.
  return message
    .replace(/`[^`]*(?:npm |npx |pnpm |yarn |pip |brew |sudo |export )[^`]*`/gi, ' ')
    .replace(/\b(npm|npx|pnpm|yarn|pip|brew|sudo)\s+\S+(?:\s+[a-z][\w:-]*)?/gi, ' ')
    .replace(/\bhttps?:\/\/\S+/gi, ' ');
}

/** All positions where `tool` is mentioned as a whole word, with whether the mention is negated. */
export function toolMentions(message: string, tool: string): Array<{ index: number; negated: boolean }> {
  if (!tool.trim()) return [];
  const visible = actionableText(message);
  const pattern = new RegExp(`(^|[^A-Za-z0-9_-])${escapeRegExp(tool)}(?![A-Za-z0-9_-])`, 'g');
  const found: Array<{ index: number; negated: boolean }> = [];
  for (let match = pattern.exec(visible); match; match = pattern.exec(visible)) {
    const index = match.index + match[1].length;
    const before = visible.slice(Math.max(0, index - 40), index);
    found.push({ index, negated: NEGATION_BEFORE.test(before) });
  }
  return found;
}

/**
 * The tool the message tells the agent to call next. Never the failing tool:
 * naming the tool that just failed is not a recovery step. Negated mentions
 * ("do not call login") do not count. Longest names win, so `search_issues`
 * beats `search`.
 */
export function findRecoveryTool(message: string, failingTool: string, available: string[]): string | null {
  const ordered = [...new Set(available)]
    .filter((tool) => tool.trim().length > 0 && tool !== failingTool)
    .sort((a, b) => b.length - a.length);
  const taken: Array<[number, number]> = [];
  let best: { tool: string; index: number } | null = null;
  for (const tool of ordered) {
    for (const mention of toolMentions(message, tool)) {
      const end = mention.index + tool.length;
      if (taken.some(([s, e]) => mention.index < e && end > s)) continue;
      taken.push([mention.index, end]);
      if (mention.negated) continue;
      if (!best || mention.index < best.index) best = { tool, index: mention.index };
    }
  }
  return best?.tool ?? null;
}

/** Whether the failing tool is named in a non-negated way. */
export function namesFailingTool(message: string, failingTool: string): boolean {
  return toolMentions(message, failingTool).some((mention) => !mention.negated);
}

/** Whether a tool name reads like a lookup the agent can use to check state. */
export function looksLikeStatusTool(tool: string): boolean {
  return STATUS_TOOL.test(tool);
}
