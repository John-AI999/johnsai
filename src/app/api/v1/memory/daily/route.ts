import { guarded } from "@/lib/api";
import { dailyCycle } from "@/lib/memory/daily";

export const maxDuration = 300;

/**
 * Daily learning cycle, called by n8n each morning:
 *   POST /api/v1/memory/daily   Authorization: Bearer <JOHNSAI_API_KEY>
 */
export const POST = guarded(async () => Response.json(await dailyCycle()));
