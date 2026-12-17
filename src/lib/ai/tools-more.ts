import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { CRM_SCHEMA, customerContact, findCustomers, getOrder, queryCrm } from "@/lib/crm";
import { proposeAction } from "@/lib/actions";
import * as google from "@/lib/integrations/google";
import * as airtable from "@/lib/integrations/airtable";
import { getWorkflow, listWorkflows, runWorkflow } from "@/lib/integrations/n8n";
import { recentEmails } from "@/lib/email-triage";

/** Turns integration errors into a plain message the model can relay. */
async function safe<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/* ----------------------------- CRM (read-only) ---------------------------- */

export function crmTools() {
  return {
    find_customer: tool({
      description:
        "ALWAYS the first step when John mentions a customer or client by name, number or reference. " +
        "Searches the CRM first; if the CRM has no match, it searches every Airtable customer table. " +
        "Returns where the customer was found (source). Only if both find nothing, look in Gmail, files or the calendar.",
      inputSchema: z.object({
        query: z.string().describe("A name (full or partial), customer number or legacy ref"),
        also_airtable: z.boolean().optional().describe("Also search Airtable even when the CRM found the customer (for extra details John keeps there)"),
      }),
      execute: ({ query, also_airtable }) =>
        safe(async () => {
          const crm = await findCustomers(query);
          const found = (crm.customers ?? []).length > 0;
          if (found && !also_airtable) return { source: "crm", ...crm, note: "Found in the CRM. Airtable was not checked (call again with also_airtable for extra details)." };
          if (!airtable.airtableConfigured()) {
            return found
              ? { source: "crm", ...crm }
              : { source: "none", customers: [], note: "Not in the CRM, and Airtable is not connected. Next: gmail_search, search_files or calendar_list for the name; if still nothing, say so." };
          }
          const at = await airtable.searchCustomerTables(query);
          if (found) return { source: "crm+airtable", ...crm, airtable: at.matches, airtable_errors: at.errors };
          if (at.matches.length)
            return { source: "airtable", customers: [], airtable: at.matches, airtable_errors: at.errors, note: "Not in the CRM; found in Airtable. Contact fields are hidden; use airtable_query if John asks for them." };
          return {
            source: "none",
            customers: [],
            airtable_errors: at.errors,
            note: "Not in the CRM or any Airtable customer table. Next: gmail_search, search_files or calendar_list for the name; if still nothing, say so plainly.",
          };
        }),
    }),
    get_order: tool({
      description:
        "Full details of one order by order number: customer, status, dates, total, every garment item with measurements (body, allowance, final), design options, fabrics, notes, factory and payments.",
      inputSchema: z.object({ order_no: z.string() }),
      execute: ({ order_no }) => safe(() => getOrder(order_no)),
    }),
    get_customer_contact: tool({
      description: "A customer's email, phone and address. Use ONLY when John asks for contact details.",
      inputSchema: z.object({ customer_no: z.string() }),
      execute: ({ customer_no }) => safe(() => customerContact(customer_no)),
    }),
    query_crm: tool({
      description:
        "Answer any question about customers, orders, garments, measurements, fabrics, factories or payments from 2020 onwards with ONE read-only PostgreSQL SELECT. " +
        "Use it for counts, totals, trends, lists and comparisons; let SQL do all maths. Max 200 rows returned, so aggregate.\n" +
        CRM_SCHEMA,
      inputSchema: z.object({
        sql: z.string().describe("A single SELECT (or WITH … SELECT) statement"),
        purpose: z.string().describe("One line: what this query answers"),
      }),
      execute: ({ sql }) => queryCrm(sql),
    }),
  };
}

/* --------------------------- Gmail and Calendar --------------------------- */

export function googleTools(conversationId?: string) {
  return {
    gmail_search: tool({
      description:
        "Search John's Gmail with Gmail search syntax, e.g. 'is:unread newer_than:2d', 'from:supplier@x.com', 'subject:invoice after:2026/11/01'. Returns sender, subject, date, snippet and thread ids.",
      inputSchema: z.object({ query: z.string(), max: z.number().int().min(1).max(30).optional() }),
      execute: ({ query, max }) => safe(() => google.gmailSearch(query, max)),
    }),
    gmail_read_thread: tool({
      description: "Read a whole email thread (all messages, plain text).",
      inputSchema: z.object({ thread_id: z.string() }),
      execute: ({ thread_id }) => safe(() => google.gmailThread(thread_id)),
    }),
    gmail_create_draft: tool({
      description: "Save an email as a draft in John's Gmail (nothing is sent). Use when John wants a draft to finish himself.",
      inputSchema: z.object({
        to: z.string(),
        cc: z.string().optional(),
        subject: z.string(),
        body: z.string(),
        reply_to_thread_id: z.string().optional(),
      }),
      execute: (e) => safe(() => google.gmailCreateDraft(e)),
    }),
    gmail_list_labels: tool({
      description: "List John's Gmail labels.",
      inputSchema: z.object({}),
      execute: () => safe(() => google.gmailListLabels()),
    }),
    gmail_label: tool({
      description:
        "Organise email threads: add or remove labels (created if missing, e.g. 'JohnsAI/Factory'), mark read by removing 'UNREAD', archive by removing 'INBOX', star with 'STARRED'. Reversible, so no approval is needed. Never deletes or marks spam.",
      inputSchema: z.object({
        thread_ids: z.array(z.string()).min(1).max(50),
        add: z.array(z.string()).optional(),
        remove: z.array(z.string()).optional(),
      }),
      execute: ({ thread_ids, add, remove }) => safe(() => google.gmailLabelThreads(thread_ids, add ?? [], remove ?? [])),
    }),
    recent_emails: tool({
      description:
        "Emails that came in recently, already sorted by JohnsAI: category, priority, summary, needs-reply and suggested action. Use for 'what came in today?' or 'what needs my reply?'.",
      inputSchema: z.object({ hours: z.number().int().min(1).max(168).optional() }),
      execute: ({ hours }) => safe(() => recentEmails(hours ?? 24)),
    }),
    gmail_send: tool({
      description:
        "Propose sending an email from John's Gmail. Creates an approval card; it is sent only if John approves. Write in John's style. For replies pass reply_to_thread_id.",
      inputSchema: z.object({
        to: z.string(),
        cc: z.string().optional(),
        subject: z.string(),
        body: z.string(),
        reply_to_thread_id: z.string().optional(),
      }),
      execute: (e) => proposeAction("gmail_send", `Email to ${e.to}: ${e.subject}`, e, conversationId),
    }),
    calendar_list: tool({
      description: `List John's calendar events between two ISO date-times (include the offset). His time zone is ${google.TIMEZONE}.`,
      inputSchema: z.object({ from: z.string(), to: z.string() }),
      execute: ({ from, to }) => safe(() => google.calendarList(from, to)),
    }),
    calendar_free_slots: tool({
      description:
        "Free gaps of at least N minutes between John's events in a window. Pass the window as working hours (e.g. 10:00–19:00 his time) day by day.",
      inputSchema: z.object({ from: z.string(), to: z.string(), minutes: z.number().int().min(10).max(480) }),
      execute: ({ from, to, minutes }) => safe(() => google.calendarFreeSlots(from, to, minutes)),
    }),
    calendar_create_event: tool({
      description: "Propose a new calendar event. Creates an approval card; created only if John approves. Invites go out only if attendees are given.",
      inputSchema: z.object({
        title: z.string(),
        start: z.string().describe("ISO date-time with offset"),
        end: z.string().describe("ISO date-time with offset"),
        description: z.string().optional(),
        location: z.string().optional(),
        attendees: z.array(z.string()).optional(),
      }),
      execute: (e) => proposeAction("calendar_create", `${e.title} — ${e.start}`, e, conversationId),
    }),
    calendar_update_event: tool({
      description: "Propose changing an event (time, title, place, attendees). Creates an approval card.",
      inputSchema: z.object({
        event_id: z.string(),
        changes: z.object({
          title: z.string().optional(),
          start: z.string().optional(),
          end: z.string().optional(),
          description: z.string().optional(),
          location: z.string().optional(),
          attendees: z.array(z.string()).optional(),
        }),
      }),
      execute: async ({ event_id, changes }) => {
        const cur = await safe(() => google.calendarGet(event_id));
        const title = "title" in cur ? cur.title : event_id;
        return proposeAction("calendar_update", `Change "${title}"`, { event_id, changes }, conversationId);
      },
    }),
    calendar_delete_event: tool({
      description: "Propose cancelling an event. Creates an approval card.",
      inputSchema: z.object({ event_id: z.string() }),
      execute: async ({ event_id }) => {
        const cur = await safe(() => google.calendarGet(event_id));
        const title = "title" in cur ? cur.title : undefined;
        return proposeAction("calendar_delete", `Cancel "${title ?? event_id}"`, { event_id, title }, conversationId);
      },
    }),
  };
}

/* -------------------------------- Airtable -------------------------------- */

export function airtableTools(conversationId?: string) {
  return {
    airtable_list_bases: tool({
      description: "List John's Airtable bases.",
      inputSchema: z.object({}),
      execute: () => safe(() => airtable.listBases()),
    }),
    airtable_get_schema: tool({
      description: "Tables and fields of an Airtable base. Call before querying or writing.",
      inputSchema: z.object({ base_id: z.string() }),
      execute: ({ base_id }) => safe(() => airtable.baseSchema(base_id)),
    }),
    airtable_query: tool({
      description: "Read records from an Airtable table, optionally with an Airtable formula filter, e.g. {Status}='Open'.",
      inputSchema: z.object({
        base_id: z.string(),
        table: z.string(),
        filter_formula: z.string().optional(),
        fields: z.array(z.string()).optional(),
        max_records: z.number().int().min(1).max(100).optional(),
        sort_field: z.string().optional(),
        sort_direction: z.enum(["asc", "desc"]).optional(),
      }),
      execute: (q) =>
        safe(() =>
          airtable.queryRecords(q.base_id, q.table, {
            filterByFormula: q.filter_formula,
            fields: q.fields,
            maxRecords: q.max_records,
            sortField: q.sort_field,
            sortDirection: q.sort_direction,
          }),
        ),
    }),
    airtable_create_record: tool({
      description: "Propose adding a record to an Airtable table. Creates an approval card.",
      inputSchema: z.object({ base_id: z.string(), table: z.string(), fields: z.record(z.string(), z.unknown()) }),
      execute: (p) => proposeAction("airtable_create", `Add a record to ${p.table}`, p, conversationId),
    }),
    airtable_update_record: tool({
      description: "Propose changing fields of an Airtable record. Creates an approval card showing old and new values.",
      inputSchema: z.object({ base_id: z.string(), table: z.string(), record_id: z.string(), fields: z.record(z.string(), z.unknown()) }),
      execute: async (p) => {
        const cur = await safe(() => airtable.getRecord(p.base_id, p.table, p.record_id));
        const before = "error" in cur ? undefined : Object.fromEntries(Object.keys(p.fields).map((k) => [k, (cur as Record<string, unknown>)[k] ?? null]));
        return proposeAction("airtable_update", `Update a record in ${p.table}`, { ...p, before }, conversationId);
      },
    }),
  };
}

/* ---------------------------------- n8n ----------------------------------- */

export function workflowTools(conversationId?: string) {
  return {
    list_workflows: tool({
      description: "List the n8n workflows John has connected to JohnsAI, with what each does.",
      inputSchema: z.object({}),
      execute: () => safe(async () => (await listWorkflows()).map(({ name, description, needs_approval }) => ({ name, description, needs_approval }))),
    }),
    run_workflow: tool({
      description: "Start one of John's n8n workflows by name with input values. Workflows marked as needing approval show a card first.",
      inputSchema: z.object({ workflow: z.string(), input: z.record(z.string(), z.unknown()) }),
      execute: async ({ workflow, input }) => {
        const w = await getWorkflow(workflow);
        if (!w) return { error: `No active workflow named "${workflow}". Use list_workflows.` };
        if (w.needs_approval) return proposeAction("workflow_run", `Run "${w.name}"`, { workflow: w.name, input }, conversationId);
        return safe(() => runWorkflow(w, input));
      },
    }),
  };
}
