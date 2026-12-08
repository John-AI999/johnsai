import type { ModelMode, Provider } from "./models";

export type RouteReason =
  | "manual"
  | "current-events"
  | "tailoring-or-business"
  | "files-or-data"
  | "long-or-writing"
  | "simple";

export interface RouteDecision {
  primary: Provider;
  fallbacks: Provider[];
  reason: RouteReason;
}

const CURRENT = /\b(news|today|latest|current|this week|right now|trending|price of|stock|weather|score|election|on x\b|twitter)\b/i;
const TAILORING = /\b(measure|measurement|chest|waist|hip|seat|shoulder|sleeve|inseam|outseam|cuff|collar|lapel|trouser|jacket|suit|shirt|blazer|waistcoat|fabric|fit|alteration|remake|pattern|order|customer|factory|sesanova|john tailor|tailor)\w*/i;
const DATA = /\b(excel|sheet|spreadsheet|csv|pdf|document|file|attached|total|sum|average|report|table|chart)\b/i;
const WRITING = /\b(draft|write|rewrite|email|letter|proposal|summar(y|ise|ize)|explain in detail)\b/i;

const ORDER: Provider[] = ["claude", "gpt", "grok"];

function withFallbacks(primary: Provider, reason: RouteReason): RouteDecision {
  return { primary, fallbacks: ORDER.filter((p) => p !== primary), reason };
}

/**
 * Picks a model for a request. Deterministic and free: no extra model call.
 * - Real-time questions go to Grok (live search).
 * - Tailoring, business, files, data and writing go to Claude.
 * - Short simple chat goes to Grok's fast model.
 * A manual pick always wins.
 */
export function route(mode: ModelMode, text: string, hasFiles: boolean): RouteDecision {
  if (mode !== "auto") return withFallbacks(mode, "manual");
  if (CURRENT.test(text)) return withFallbacks("grok", "current-events");
  if (TAILORING.test(text)) return withFallbacks("claude", "tailoring-or-business");
  if (hasFiles || DATA.test(text)) return withFallbacks("claude", "files-or-data");
  if (WRITING.test(text) || text.length > 400) return withFallbacks("claude", "long-or-writing");
  return withFallbacks("grok", "simple");
}
