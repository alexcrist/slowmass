# Pagination

Lists that load more as you scroll accept an optional `pages` query value. Without it a list returns one page in its normal shape. With `pages=N` (1–5) it returns `{ pages: [...] }`: up to N consecutive pages starting at the given cursor, each in the list's normal shape, ending early at the last page.

Returning to a list rereads every page that was loaded, as one fresh cursor chain. Reading the chain in the Worker replaces one client round trip per page with a single request. Each page is still read through the list's own domain function, so authorization, page size, and snapshot cursors are unchanged; a request does at most five pages' work. Deeper lists ask again from the last cursor.

Routers own the cursor parsing; this module only walks the chain and issues no queries itself. An invalid `pages` value or cursor returns the list's usual invalid-page error.
