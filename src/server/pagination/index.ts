// Returning to a list rereads every page the member had loaded. Reading that
// cursor chain here costs one request instead of one round trip per page.

// The most pages one request may read; clients ask again for deeper lists.
export const MAX_CHAINED_PAGES = 5;

// The `pages` query value: absent means a single page in the list's normal
// response shape. Returns null when invalid.
export function chainedPages(value: string | undefined): number | null {
  if (value === undefined) return 1;
  if (!/^[1-9]$/.test(value)) return null;
  const pages = Number(value);
  return pages <= MAX_CHAINED_PAGES ? pages : null;
}

// Reads up to `count` pages from `cursor`, stopping at the end of the list.
// Each page is read with the list's own authorization, in order, so the
// pages stay contiguous.
export async function readChain<Page extends { next: string | null }>(
  count: number,
  cursor: string,
  read: (cursor: string) => Promise<Page>,
): Promise<Page[]> {
  const pages: Page[] = [];
  let next: string | null = cursor;
  while (next !== null && pages.length < count) {
    const page: Page = await read(next);
    pages.push(page);
    next = page.next;
  }
  return pages;
}

// A list's response for its `pages` query value: one page in its normal
// shape when absent, otherwise `{ pages }`. Returns null when the value is
// invalid.
export async function chainResponse<Page extends { next: string | null }>(
  pagesQuery: string | undefined,
  cursor: string,
  read: (cursor: string) => Promise<Page>,
): Promise<Page | { pages: Page[] } | null> {
  const count = chainedPages(pagesQuery);
  if (count === null) return null;
  const pages = await readChain(count, cursor, read);
  return pagesQuery === undefined ? pages[0]! : { pages };
}
