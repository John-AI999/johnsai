import "server-only";

/** Airtable over REST with a personal access token (AIRTABLE_TOKEN). */

const API = "https://api.airtable.com/v0";

function token() {
  const t = process.env.AIRTABLE_TOKEN;
  if (!t) throw new Error("Airtable is not set up: add AIRTABLE_TOKEN to .env.local");
  return t;
}

/** Optional allow-list of base ids (AIRTABLE_BASES=app1,app2). Empty = every base the token can see. */
function allowed(baseId: string) {
  const list = (process.env.AIRTABLE_BASES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (list.length && !list.includes(baseId)) throw new Error(`Base ${baseId} is not in AIRTABLE_BASES`);
}

async function at<T = Record<string, unknown>>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token()}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = (j as { error?: { message?: string; type?: string } | string }).error;
    throw new Error(`Airtable error ${r.status}: ${typeof e === "string" ? e : (e?.message ?? e?.type ?? "")}`);
  }
  return j as T;
}

export const airtableConfigured = () => Boolean(process.env.AIRTABLE_TOKEN);

export async function listBases() {
  const r = await at<{ bases: { id: string; name: string }[] }>("/meta/bases");
  const list = (process.env.AIRTABLE_BASES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return r.bases.filter((b) => !list.length || list.includes(b.id));
}

export async function baseSchema(baseId: string) {
  allowed(baseId);
  const r = await at<{ tables: { id: string; name: string; primaryFieldId: string; fields: { name: string; type: string }[] }[] }>(
    `/meta/bases/${baseId}/tables`,
  );
  return r.tables.map((t) => ({ table: t.name, id: t.id, fields: t.fields.map((f) => `${f.name} (${f.type})`) }));
}

export async function queryRecords(
  baseId: string,
  table: string,
  opts: { filterByFormula?: string; maxRecords?: number; fields?: string[]; sortField?: string; sortDirection?: "asc" | "desc" } = {},
) {
  allowed(baseId);
  const p = new URLSearchParams({ maxRecords: String(Math.min(opts.maxRecords ?? 20, 100)) });
  if (opts.filterByFormula) p.set("filterByFormula", opts.filterByFormula);
  opts.fields?.forEach((f) => p.append("fields[]", f));
  if (opts.sortField) {
    p.set("sort[0][field]", opts.sortField);
    p.set("sort[0][direction]", opts.sortDirection ?? "asc");
  }
  const r = await at<{ records: { id: string; createdTime: string; fields: Record<string, unknown> }[] }>(
    `/${baseId}/${encodeURIComponent(table)}?${p}`,
  );
  return r.records.map((x) => ({ id: x.id, ...x.fields }));
}

export async function getRecord(baseId: string, table: string, recordId: string) {
  allowed(baseId);
  const r = await at<{ id: string; fields: Record<string, unknown> }>(`/${baseId}/${encodeURIComponent(table)}/${recordId}`);
  return { id: r.id, ...r.fields };
}

export async function createRecord(baseId: string, table: string, fields: Record<string, unknown>) {
  allowed(baseId);
  const r = await at<{ id: string; fields: Record<string, unknown> }>(`/${baseId}/${encodeURIComponent(table)}`, {
    method: "POST",
    body: JSON.stringify({ fields, typecast: true }),
  });
  return { id: r.id, ...r.fields };
}

export async function updateRecord(baseId: string, table: string, recordId: string, fields: Record<string, unknown>) {
  allowed(baseId);
  const r = await at<{ id: string; fields: Record<string, unknown> }>(`/${baseId}/${encodeURIComponent(table)}/${recordId}`, {
    method: "PATCH",
    body: JSON.stringify({ fields, typecast: true }),
  });
  return { id: r.id, ...r.fields };
}

// ---- Customer search across every Airtable customer table ------------------

type TableMeta = { name: string; primary: string; fields: { name: string; type: string }[] };
let schemaCache: { at: number; bases: { id: string; name: string; tables: TableMeta[] }[] } | null = null;

const CUSTOMER_TABLE = /customer|client|contact|buyer|account/i;
const NAME_FIELD = /name|customer|client|person|ref|id\b|number|no\b/i;
const TEXT_TYPES = new Set(["singleLineText", "multilineText", "richText", "autoNumber", "formula", "number"]);
/** Contact details are only shown when John asks (same rule as the CRM). */
export const CONTACT_FIELD = /e-?mail|phone|mobile|whats ?app|address|street|pin ?code|zip/i;

async function allSchemas() {
  if (schemaCache && Date.now() - schemaCache.at < 10 * 60 * 1000) return schemaCache.bases;
  const bases = [];
  for (const b of await listBases()) {
    const r = await at<{ tables: { name: string; primaryFieldId: string; fields: { id: string; name: string; type: string }[] }[] }>(
      `/meta/bases/${b.id}/tables`,
    );
    bases.push({
      id: b.id,
      name: b.name,
      tables: r.tables.map((t) => ({
        name: t.name,
        primary: t.fields.find((f) => f.id === t.primaryFieldId)?.name ?? t.fields[0]?.name ?? "",
        fields: t.fields.map((f) => ({ name: f.name, type: f.type })),
      })),
    });
  }
  schemaCache = { at: Date.now(), bases };
  return bases;
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

/** Formula matching every word of the query in any name-like field (case-insensitive). */
export function nameSearchFormula(query: string, fields: string[]): string {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 4);
  const hay = `LOWER(${fields.map((f) => `{${f.replace(/[{}]/g, "")}}&""`).join('&" "&')})`;
  return `AND(${words.map((w) => `SEARCH("${esc(w)}", ${hay})`).join(", ")})`;
}

/** Looks for a customer by name in every Airtable table that holds customers. */
export async function searchCustomerTables(query: string, perTable = 5) {
  const out: { base: string; base_id: string; table: string; records: Record<string, unknown>[] }[] = [];
  const errors: string[] = [];
  for (const b of await allSchemas()) {
    for (const t of b.tables.filter((t) => CUSTOMER_TABLE.test(t.name))) {
      const fields = [...new Set([t.primary, ...t.fields.filter((f) => NAME_FIELD.test(f.name) && TEXT_TYPES.has(f.type) && !CONTACT_FIELD.test(f.name)).map((f) => f.name)])].filter(Boolean);
      if (!fields.length) continue;
      try {
        const recs = await queryRecords(b.id, t.name, { filterByFormula: nameSearchFormula(query, fields), maxRecords: perTable });
        if (recs.length)
          out.push({
            base: b.name,
            base_id: b.id,
            table: t.name,
            records: recs.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !CONTACT_FIELD.test(k)))),
          });
      } catch (e) {
        errors.push(`${b.name}/${t.name}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  return { matches: out, errors };
}
