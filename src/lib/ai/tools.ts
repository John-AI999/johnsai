import "server-only";
import { tool } from "ai";
import { xai } from "@ai-sdk/xai";
import type { Provider } from "./models";
import { z } from "zod";
import { db } from "@/lib/db/supabase";
import { embedText, toPgVector } from "./embeddings";
import { describeSheet, runSheetQuery, type Row } from "@/lib/files/sheet-query";
import { runChecksFor } from "@/lib/orders/run";
import { airtableTools, crmTools, googleTools, workflowTools } from "./tools-more";

const CATEGORIES = [
  "business", "role", "decision", "tailoring", "operations",
  "people", "problem", "communication", "rule", "other",
] as const;

async function loadSheets(fileId: string): Promise<{ name: string; sheets: Record<string, Row[]> }> {
  const { data, error } = await db().from("ai_files").select("name, sheets").eq("id", fileId).single();
  if (error || !data) throw new Error("File not found");
  if (!data.sheets) throw new Error(`${data.name} is not a spreadsheet`);
  return { name: data.name, sheets: data.sheets as Record<string, Row[]> };
}

/** Tools available to the chat. All are read-only except propose_knowledge, which only creates a draft. */
export function chatTools() {
  return {
    search_knowledge: tool({
      description:
        "Search John's approved knowledge: tailoring rules and conventions, business facts, decisions, preferences. " +
        "Use this for any question about tailoring, measurements, fabrics, Sesanova, John Tailor, or how John works.",
      inputSchema: z.object({ query: z.string().describe("What to look for, in plain words") }),
      execute: async ({ query }) => {
        const { data, error } = await db().rpc("ai_match_knowledge", {
          query_embedding: toPgVector(await embedText(query)),
          match_count: 8,
        });
        if (error) return { error: error.message };
        const items = (data ?? []).filter((d: { similarity: number }) => d.similarity > 0.25);
        return items.length ? { items } : { items: [], note: "No approved knowledge matches. Say so and suggest asking John." };
      },
    }),

    search_files: tool({
      description: "Search the text of files John uploaded (PDF, Word, Excel, images). Returns passages with file name and page or sheet.",
      inputSchema: z.object({ query: z.string() }),
      execute: async ({ query }) => {
        const { data, error } = await db().rpc("ai_match_file_chunks", {
          query_embedding: toPgVector(await embedText(query)),
          match_count: 6,
        });
        if (error) return { error: error.message };
        return { passages: data ?? [] };
      },
    }),

    list_files: tool({
      description: "List John's uploaded files with their ids, names and types. Use before working on a spreadsheet.",
      inputSchema: z.object({}),
      execute: async () => {
        const { data } = await db()
          .from("ai_files")
          .select("id, name, mime, status, created_at")
          .order("created_at", { ascending: false })
          .limit(50);
        return { files: data ?? [] };
      },
    }),

    describe_spreadsheet: tool({
      description: "Show a spreadsheet's sheets, column names and sample rows. Call before query_spreadsheet.",
      inputSchema: z.object({ file_id: z.string() }),
      execute: async ({ file_id }) => {
        const { name, sheets } = await loadSheets(file_id);
        return { name, sheets: Object.fromEntries(Object.entries(sheets).map(([s, rows]) => [s, describeSheet(rows)])) };
      },
    }),

    query_spreadsheet: tool({
      description:
        "Compute exact results from a spreadsheet: filter rows, group, and sum/avg/min/max/count. " +
        "Always use this for any number from a spreadsheet; never calculate totals yourself.",
      inputSchema: z.object({
        file_id: z.string(),
        sheet: z.string().optional().describe("Sheet name; defaults to the first sheet"),
        filters: z
          .array(
            z.object({
              column: z.string(),
              op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "contains"]),
              value: z.union([z.string(), z.number()]),
            }),
          )
          .optional(),
        groupBy: z.array(z.string()).optional(),
        aggregations: z
          .array(
            z.object({
              column: z.string(),
              fn: z.enum(["sum", "avg", "min", "max", "count", "count_distinct"]),
              as: z.string().optional(),
            }),
          )
          .optional(),
        sortBy: z.object({ column: z.string(), direction: z.enum(["asc", "desc"]) }).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        columns: z.array(z.string()).optional(),
      }),
      execute: async ({ file_id, sheet, ...q }) => {
        const { name, sheets } = await loadSheets(file_id);
        const sheetName = sheet ?? Object.keys(sheets)[0];
        const rows = sheets[sheetName];
        if (!rows) return { error: `No sheet named ${sheetName}. Sheets: ${Object.keys(sheets).join(", ")}` };
        return { file: name, sheet: sheetName, ...runSheetQuery(rows, q) };
      },
    }),

    check_order: tool({
      description:
        "Run the order checker on an order number (checks every garment item) or one item like \"SO-1234 / 2\". Applies John's approved rules and compares with the customer's previous order. Read-only.",
      inputSchema: z.object({ order_ref: z.string() }),
      execute: async ({ order_ref }) => {
        try {
          const results = await runChecksFor(order_ref);
          return {
            items: results.map((r) => ({
              item: r.orderRef,
              garment: r.order.garment,
              result: r.result,
              flags: r.flags,
              rulesApplied: r.rulesApplied,
              explanation: r.explanation,
            })),
          };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    }),

    propose_knowledge: tool({
      description:
        "When John states a rule, convention, preference or decision worth remembering, save it as a DRAFT for his approval. " +
        "Use his own words in 'quote'. Never mark it approved; John approves it on the Knowledge page.",
      inputSchema: z.object({
        category: z.enum(CATEGORIES),
        title: z.string().max(120),
        content: z.string(),
        quote: z.string().optional(),
      }),
      execute: async (item) => {
        const { data, error } = await db()
          .from("ai_knowledge_items")
          .insert({ ...item, source: "interview", status: "draft" })
          .select("id")
          .single();
        if (error) return { error: error.message };
        return { saved: true, id: data.id, status: "draft", note: "Tell John it is waiting for his approval on the Knowledge page." };
      },
    }),
  };
}

/**
 * Grok gets xAI's built-in live web and X search on top of the shared tools,
 * so questions about news, prices or weather get current answers.
 * (If Grok fails and another model answers, fallback.ts drops these.)
 */
export function toolsFor(provider: Provider, conversationId?: string) {
  const base = {
    ...chatTools(),
    ...crmTools(),
    ...googleTools(conversationId),
    ...airtableTools(conversationId),
    ...workflowTools(conversationId),
  };
  if (provider !== "grok") return base;
  return { ...base, web_search: xai.tools.webSearch(), x_search: xai.tools.xSearch() };
}
