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
import { CATEGORIES, createItem } from "@/lib/knowledge";
import { sourceLine, type MemoryItem } from "@/lib/memory/text";
import { autoApprove } from "@/lib/memory/learn";

async function loadSheets(fileId: string): Promise<{ name: string; sheets: Record<string, Row[]> }> {
  const { data, error } = await db().from("ai_files").select("name, sheets").eq("id", fileId).single();
  if (error || !data) throw new Error("File not found");
  if (!data.sheets) throw new Error(`${data.name} is not a spreadsheet`);
  return { name: data.name, sheets: data.sheets as Record<string, Row[]> };
}

/** Tools available to the chat. All are read-only except propose_knowledge, which only creates a draft. */
export function chatTools(conversationId?: string) {
  return {
    search_knowledge: tool({
      description:
        "Search John's approved memory: tailoring rules, business facts, decisions, preferences, corrections. " +
        "The most relevant items are already listed in your instructions; use this to look further. " +
        "Set include_outdated when John asks what he used to say or what changed.",
      inputSchema: z.object({
        query: z.string().describe("What to look for, in plain words"),
        include_outdated: z.boolean().optional().describe("Also return replaced (outdated) versions"),
      }),
      execute: async ({ query, include_outdated }) => {
        const vec = toPgVector(await embedText(query));
        const { data, error } = await db().rpc("ai_match_knowledge", { query_embedding: vec, match_count: 8 });
        if (error) return { error: error.message };
        const tz = process.env.APP_TIMEZONE ?? "Asia/Kolkata";
        const items = ((data ?? []) as MemoryItem[])
          .filter((d) => (d.similarity ?? 0) > 0.25)
          .map((d) => ({ id: d.id, category: d.category, title: d.title, content: d.content, quote: d.quote, version: d.version, source: sourceLine(d, tz) }));
        let outdated: unknown[] = [];
        if (include_outdated) {
          const r = await db().rpc("ai_match_retired_knowledge", { query_embedding: vec, match_count: 5 });
          outdated = ((r.data ?? []) as { similarity: number; title: string; content: string; valid_to: string | null }[])
            .filter((d) => d.similarity > 0.25)
            .map((d) => ({ title: d.title, content: d.content, outdated_since: d.valid_to, note: "OUTDATED: replaced by a newer approved version" }));
        }
        return items.length || outdated.length
          ? { items, outdated }
          : { items: [], note: "No approved knowledge matches. Say so plainly and ask John; do not guess." };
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
        "Save something to John's memory when he explicitly asks you to remember it. Use his own words in 'quote'. " +
        "(JohnsAI also learns from every chat automatically after the reply; don't call this otherwise.)",
      inputSchema: z.object({
        category: z.enum(CATEGORIES),
        title: z.string().max(120),
        content: z.string(),
        quote: z.string().optional(),
      }),
      execute: async (item) => {
        try {
          const status = (await autoApprove()) ? "approved" : "draft";
          const id = await createItem({ ...item, source: "interview", confidence: "normal", status });
          if (conversationId) await db().from("ai_knowledge_items").update({ conversation_id: conversationId, source_at: new Date().toISOString() }).eq("id", id);
          return {
            saved: true,
            id,
            status,
            note: status === "approved" ? "Saved to memory and used from now on." : "Saved as a draft; John approves it on the Knowledge page.",
          };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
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
    ...chatTools(conversationId),
    ...crmTools(),
    ...googleTools(conversationId),
    ...airtableTools(conversationId),
    ...workflowTools(conversationId),
  };
  if (provider !== "grok") return base;
  return { ...base, web_search: xai.tools.webSearch(), x_search: xai.tools.xSearch() };
}
