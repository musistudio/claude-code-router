// Shared by the stdio MCP server and the gateway. Index only metadata, never
// schemas, arguments, credentials or tool results.
export type SearchDocument = {
  names: string[];
  title?: string;
  description?: string;
};

const stopWords = new Set(["a", "an", "and", "are", "as", "be", "by", "for", "from", "in", "is", "it", "need", "of", "or", "the", "then", "to", "with"]);

function tokenize(text: string) {
  const spaced = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  const words = spaced.replace(/(\p{Script=Han}+)/gu, " $1 ").match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.flatMap(word => {
    if (/\p{Script=Han}/u.test(word) && word.length > 1) {
      return Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2));
    }
    return stopWords.has(word) ? [] : [word];
  });
}

export function rankTools<T>(catalog: T[], query: string, describe: (tool: T) => SearchDocument, context = "") {
  const requested = new Set(query.trim().toLowerCase().replace(/^select:/, "").split(",").map(s => s.trim()).filter(Boolean));
  const terms = new Set(tokenize(query + " " + context));
  const frequency = new Map<string, number>();
  let totalLength = 0;
  const documents = catalog.map(tool => {
    const { names, title, description } = describe(tool);
    const exact = names.some(name => requested.has(name.toLowerCase()));
    const namesOnly = new Set(tokenize(names.join(" ") + " " + (title ?? "")));
    const words = tokenize((description ?? "").slice(0, 16384));
    const length = namesOnly.size + words.length;
    totalLength += length;
    const counts = new Map<string, number>();
    for (const term of namesOnly) if (terms.has(term)) counts.set(term, 4);
    for (const term of words) if (terms.has(term)) counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const term of counts.keys()) frequency.set(term, (frequency.get(term) ?? 0) + 1);
    return { tool, exact, counts, length };
  });
  const average = totalLength / catalog.length || 1;
  // BM25 with a higher term frequency for identifiers and titles.
  return documents.map(({ tool, exact, counts, length }) => {
    let score = 0;
    for (const [term, count] of counts) {
      const df = frequency.get(term)!;
      const idf = Math.log(1 + (catalog.length - df + 0.5) / (df + 0.5));
      score += idf * count * 2.2 / (count + 1.2 * (0.25 + 0.75 * length / average));
    }
    return { tool, exact, score: exact ? Number.MAX_SAFE_INTEGER : score };
  }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score);
}
