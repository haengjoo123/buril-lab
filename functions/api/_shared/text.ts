/** Key form of the stored normalized name columns: NFKC, trimmed, en-US lower case, single spaces. */
export function normalizeLookupText(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ')
}
