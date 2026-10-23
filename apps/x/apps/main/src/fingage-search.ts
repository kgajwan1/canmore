export function normalizeFinGageSearch(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function searchableValues(record: unknown): string[] {
  if (record === null || record === undefined) return [];
  if (typeof record !== 'object') return [String(record)];
  return Object.values(record).flatMap(searchableValues);
}

export function matchesFinGageSearch(record: unknown, query: string): boolean {
  const terms = normalizeFinGageSearch(query).split(' ').filter(Boolean);
  const text = normalizeFinGageSearch(searchableValues(record).join(' '));
  return terms.every((term) => text.includes(term));
}
