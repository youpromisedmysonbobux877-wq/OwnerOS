/** Deterministic key-fact extraction from document text. It only quotes what is in the text;
 *  the AI assistant can add a written summary on top, which is stored separately and labeled. */
export interface DocFact { label: string; value: string }

const MONEY = /\$\s?\d[\d,]*(?:\.\d{2})?(?:\s?(?:k|m|million|thousand))?/gi;
const SENTENCES = (t: string) => t.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

export function extractFacts(text: string | null): DocFact[] {
  if (!text) return [];
  const facts: DocFact[] = [];
  const sentences = SENTENCES(text);
  const find = (re: RegExp) => sentences.find((s) => re.test(s));
  const fee = find(/fee|rent|value|investment|price|cost|retainer/i);
  if (fee) { const m = fee.match(MONEY); if (m) facts.push({ label: /rent/i.test(fee) ? "Rent" : /retainer/i.test(fee) ? "Retainer" : /investment|price|cost/i.test(fee) ? "Price" : "Value", value: `${m[0].replace(/\s/g, "")} — “${fee}”` }); }
  const term = find(/\bterm\b|months|years/i);
  if (term) facts.push({ label: "Term", value: term });
  const renew = find(/renew/i);
  if (renew && renew !== term) facts.push({ label: "Renewal", value: renew });
  const notice = find(/notice|terminate/i);
  if (notice && notice !== renew && notice !== term) facts.push({ label: "Termination / notice", value: notice });
  const pay = find(/payment terms|net \d+|due within/i);
  if (pay && pay !== fee) facts.push({ label: "Payment terms", value: pay });
  const coverage = find(/coverage|indemnity|liability/i);
  if (coverage) facts.push({ label: "Coverage", value: coverage });
  const timeline = find(/timeline|weeks|deliver/i);
  if (timeline && timeline !== term) facts.push({ label: "Timeline", value: timeline });
  return facts.slice(0, 6);
}

export function prettySize(bytes: number | null) {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
