import "server-only";
import * as XLSX from "xlsx";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import { generateText } from "ai";
import { fastModel, MODEL_IDS } from "@/lib/ai/models";
import { logUsage } from "@/lib/ai/usage";
import type { Row } from "./sheet-query";

export interface Extracted {
  text: string;
  /** Spreadsheet rows by sheet name, for exact maths. */
  sheets?: Record<string, Row[]>;
  /** Text segments with location info, used as search chunks. */
  segments: { text: string; meta: Record<string, unknown> }[];
}

export const ACCEPTED = {
  pdf: ["application/pdf"],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  sheet: [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
    "text/csv",
  ],
  image: ["image/png", "image/jpeg", "image/webp", "image/gif"],
  text: ["text/plain", "text/markdown"],
};

/** By file extension first: browsers often send .docx/.xlsx as "application/octet-stream" or nothing. */
const BY_EXT: Record<string, keyof typeof ACCEPTED> = {
  pdf: "pdf",
  docx: "docx",
  xlsx: "sheet",
  xlsm: "sheet",
  xls: "sheet",
  csv: "sheet",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  txt: "text",
  md: "text",
};

export const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

export function kindOf(mime: string, name: string): keyof typeof ACCEPTED | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (BY_EXT[ext]) return BY_EXT[ext];
  for (const [k, list] of Object.entries(ACCEPTED)) if (list.includes(mime)) return k as keyof typeof ACCEPTED;
  return null;
}

export async function extract(buf: Buffer, mime: string, name: string): Promise<Extracted> {
  const kind = kindOf(mime, name);
  switch (kind) {
    case "pdf":
      return extractPdf(buf);
    case "docx": {
      const { value } = await mammoth.extractRawText({ buffer: buf });
      return { text: value, segments: [{ text: value, meta: {} }] };
    }
    case "sheet":
      return extractSheet(buf, name);
    case "image":
      return describeImage(buf, mime.startsWith("image/") ? mime : (IMAGE_MIME[name.toLowerCase().split(".").pop() ?? ""] ?? "image/png"));
    case "text": {
      const t = buf.toString("utf8");
      return { text: t, segments: [{ text: t, meta: {} }] };
    }
    default:
      throw new Error(`Unsupported file type: ${mime}`);
  }
}

async function extractPdf(buf: Buffer): Promise<Extracted> {
  const parser = new PDFParse({ data: new Uint8Array(buf) });
  try {
    const result = await parser.getText();
    const pages = (result.pages ?? []) as { num: number; text: string }[];
    const segments = pages.length
      ? pages.map((p) => ({ text: p.text, meta: { page: p.num } }))
      : [{ text: result.text, meta: {} }];
    return { text: result.text, segments };
  } finally {
    await parser.destroy();
  }
}

function extractSheet(buf: Buffer, name: string): Extracted {
  const wb = name.toLowerCase().endsWith(".csv")
    ? XLSX.read(buf.toString("utf8"), { type: "string" })
    : XLSX.read(buf, { type: "buffer", cellDates: true });
  const sheets: Record<string, Row[]> = {};
  const segments: Extracted["segments"] = [];
  const textParts: string[] = [];
  for (const sheetName of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Row>(wb.Sheets[sheetName], { defval: null, raw: true });
    sheets[sheetName] = rows;
    const csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheetName]);
    textParts.push(`# Sheet: ${sheetName}\n${csv}`);
    // Search chunks of ~40 rows each, with the header repeated.
    const header = csv.split("\n")[0] ?? "";
    const lines = csv.split("\n").slice(1);
    for (let i = 0; i < lines.length; i += 40) {
      segments.push({
        text: `Sheet ${sheetName} rows ${i + 2}-${i + 41}\n${header}\n${lines.slice(i, i + 40).join("\n")}`,
        meta: { sheet: sheetName, fromRow: i + 2 },
      });
    }
  }
  return { text: textParts.join("\n\n"), sheets, segments };
}

async function describeImage(buf: Buffer, mime: string): Promise<Extracted> {
  const { text, usage } = await generateText({
    model: fastModel(),
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              "Describe this image for a searchable archive. Transcribe all visible text exactly " +
              "(numbers, measurements, names of items). Then describe what it shows in 2-4 sentences.",
          },
          { type: "image", image: buf, mediaType: mime },
        ],
      },
    ],
  });
  await logUsage("anthropic", MODEL_IDS.claudeFast, "image-describe", usage.inputTokens ?? 0, usage.outputTokens ?? 0);
  return { text, segments: [{ text, meta: { image: true } }] };
}

/** Splits long text into ~1,500-character chunks on paragraph boundaries. */
export function chunk(text: string, size = 1500): string[] {
  const paras = text.split(/\n{2,}/);
  const out: string[] = [];
  let cur = "";
  for (const p of paras) {
    if ((cur + "\n\n" + p).length > size && cur) {
      out.push(cur);
      cur = "";
    }
    if (p.length > size) {
      for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size));
    } else cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur.trim()) out.push(cur);
  return out.filter((c) => c.trim().length > 0);
}
