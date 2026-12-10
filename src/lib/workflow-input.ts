import { z } from "zod";

export const WorkflowInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(500).default(""),
  webhook_url: z.string().url().refine((u) => /^https?:\/\//.test(u), "Must be an http(s) URL"),
  needs_approval: z.boolean().default(true),
  active: z.boolean().default(true),
});
