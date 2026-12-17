import type { ModelMode, Provider } from "./models";

export type RouteReason = "manual" | "live-web" | "john-data" | "default";

export interface RouteDecision {
  primary: Provider;
  fallbacks: Provider[];
  reason: RouteReason;
}

/**
 * Live public information Grok is good at (it has web and X search).
 * Plain time words ("today", "latest", "current") are NOT enough on their own:
 * "latest order from Shah" or "meetings today" are about John's own data.
 */
const LIVE =
  /\b(news|headlines?|weather|forecast|stock|shares?|sensex|nifty|market (price|rate)s?|exchange rate|gold rate|cotton (price|rate)s?|price of (gold|silver|cotton|wool|oil|petrol|diesel|bitcoin)|trending|on x\b|twitter|tweets?|search (the )?(web|internet|online)|google (it|this|for)|look (it )?up online|election|cricket|football|match score)\b/i;

/** Anything about John's business or accounts stays with Claude, even if it also looks "live". */
const JOHN =
  /\b(my|our|we|i)\b.*\b(order|customer|client|email|mail|inbox|calendar|meeting|invoice|payment|factory|stock (of|in) fabric|fabric|staff|store)s?\b|\b(order|customer|client|measurement|fabric|factory|sesanova|john tailor|airtable|crm|gmail|calendar)s?\b/i;

const ORDER: Provider[] = ["claude", "gpt", "grok"];

function withFallbacks(primary: Provider, reason: RouteReason): RouteDecision {
  return { primary, fallbacks: ORDER.filter((p) => p !== primary), reason };
}

/**
 * Picks a model for a request. Deterministic and free: no extra model call.
 * - Claude by default: best with John's tools (CRM, Airtable, Gmail, calendar, files) and memory.
 * - Grok only for live public information (news, weather, markets, X), when the
 *   message is not about John's own data.
 * - GPT is the first fallback if Claude fails.
 * A manual pick always wins.
 */
export function route(mode: ModelMode, text: string, hasFiles: boolean): RouteDecision {
  if (mode !== "auto") return withFallbacks(mode, "manual");
  if (!hasFiles && LIVE.test(text) && !JOHN.test(text)) return withFallbacks("grok", "live-web");
  if (hasFiles || JOHN.test(text)) return withFallbacks("claude", "john-data");
  return withFallbacks("claude", "default");
}
