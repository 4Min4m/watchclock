/**
 * PostgREST returns at most 1,000 rows per request (the project's "max rows"),
 * silently dropping the rest. fetchAllRows keeps requesting pages until one
 * comes back short. The query MUST have a deterministic ORDER BY (end with a
 * unique column), or pages can overlap or skip rows.
 */
export const PAGE_SIZE = 1000;

type PageResult<T> = { data: T[] | null; error: unknown };

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  maxPages = 50, // 50,000 rows: far above any real show, stops a runaway loop
): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < maxPages; i++) {
    const from = i * PAGE_SIZE;
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}
