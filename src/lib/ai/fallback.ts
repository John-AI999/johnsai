import "server-only";
import { wrapLanguageModel } from "ai";
import type { LanguageModelV4, LanguageModelV4Middleware } from "@ai-sdk/provider";
import { chatModel, modelIdFor, type Provider } from "./models";

export interface AnsweredBy {
  provider: Provider;
  modelId: string;
  fellBack: boolean;
  errors: string[];
}

/**
 * Wraps the primary model so that if its API call fails (outage, bad key,
 * rate limit, timeout before streaming starts), the same request is sent to
 * the next provider. `answeredBy` records which one actually replied.
 */
export function withFallback(primary: Provider, fallbacks: Provider[], fast = false) {
  const answeredBy: AnsweredBy = { provider: primary, modelId: modelIdFor(primary, fast), fellBack: false, errors: [] };

  const middleware: LanguageModelV4Middleware = {
    specificationVersion: "v4",
    wrapStream: async ({ doStream, params }) => {
      try {
        return await doStream();
      } catch (err) {
        answeredBy.errors.push(`${primary}: ${err instanceof Error ? err.message : String(err)}`);
        for (const p of fallbacks) {
          try {
            const m = chatModel(p, fast) as LanguageModelV4;
            // xAI's built-in search tools only run on Grok; drop them for other providers.
            const tools = params.tools?.filter((t) => p === "grok" || !(t.type === "provider" && t.id.startsWith("xai.")));
            const res = await m.doStream({ ...params, tools });
            answeredBy.provider = p;
            answeredBy.modelId = modelIdFor(p, fast);
            answeredBy.fellBack = true;
            return res;
          } catch (e) {
            answeredBy.errors.push(`${p}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
        throw err;
      }
    },
  };

  const model = wrapLanguageModel({ model: chatModel(primary, fast) as LanguageModelV4, middleware });
  return { model, answeredBy };
}
