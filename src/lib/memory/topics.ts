/** What JohnsAI wants to learn about John, topic by topic (shared with the browser). */
export const TOPICS = [
  { id: "business", label: "The business", about: "Sesanova and John Tailor: what they are, brands, positioning, what makes them different" },
  { id: "customers", label: "Customers", about: "Who the customers are, VIPs, how to treat them, difficult situations, follow-ups" },
  { id: "fit", label: "Fit & measurements", about: "Fit rules, ease, drops, posture adjustments, when measurements look wrong, alterations and remakes" },
  { id: "style", label: "Garment defaults", about: "Default construction and style choices: lapels, buttons, linings, vents, trouser breaks, shirt collars and cuffs" },
  { id: "fabrics", label: "Fabrics", about: "Preferred mills and fabrics, what to avoid, substitutions when out of stock, seasonal choices" },
  { id: "pricing", label: "Pricing & payments", about: "Pricing logic, discounts, advance payments, payment terms, refunds" },
  { id: "factory", label: "Factory & quality", about: "Production flow, lead times, quality checks, what must be escalated to John before cutting" },
  { id: "team", label: "Team & stores", about: "Who does what, what can be delegated, how John wants the team updated" },
  { id: "communication", label: "How John communicates", about: "Tone and style with customers, staff and suppliers; phrases he uses or avoids; email habits" },
  { id: "decisions", label: "How John decides", about: "Priorities, trade-offs, red lines, what he always or never does, and why" },
  { id: "routine", label: "Working day", about: "Daily routine, meetings, what to remind him of, how he likes information presented" },
  { id: "goals", label: "Goals & plans", about: "Goals for the business this year, projects in progress, what success looks like" },
] as const;
export type TopicId = (typeof TOPICS)[number]["id"];
export const TOPIC_LABEL = Object.fromEntries(TOPICS.map((t) => [t.id, t.label])) as Record<string, string>;

/** Topics with the fewest answers come first; ties keep the curriculum order. */
export function nextTopics(answered: Record<string, number>, open: Record<string, number>, n: number): TopicId[] {
  return TOPICS.map((t, i) => ({ id: t.id, score: (answered[t.id] ?? 0) * 10 + (open[t.id] ?? 0) * 5 + i * 0.01 }))
    .sort((a, b) => a.score - b.score)
    .slice(0, n)
    .map((t) => t.id);
}
