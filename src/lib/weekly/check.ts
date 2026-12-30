/** Checks AI-written text against the facts it was given. */
const numbers = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => String(Number(n.replace(/,/g, ""))));

/** False when the text has a figure that isn't in the facts, or a link or address (which mail apps would make clickable). */
export function supportedBy(text: string, facts: string): boolean {
  if (/https?:|www\.|@|[<>]|\b[a-z0-9-]+\.(com|net|org|io|co|app|dev|info|biz|xyz)\b/i.test(text)) return false;
  const known = new Set(numbers(facts));
  return numbers(text).every((n) => known.has(n));
}
