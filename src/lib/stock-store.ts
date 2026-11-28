// Stock writes for the admin. Plain DB functions (no `server-only`, no `next/*`) so they can be
// exercised outside Next (scripts/verify-stock.ts). Callers do the admin check, validation,
// back-in-stock notification and cache refresh.
//
// `stocks.quantity` is what can be sold now: open checkouts have already taken their units out
// (createOrderWithHold) and releaseOrder adds them back. So stock only ever moves by a change
// (`quantity + delta`) in one statement, never by writing a total, which could overwrite a hold
// landing at the same moment. The stocks_quantity_non_negative check keeps it at 0 or more.

import { eq, sql } from "drizzle-orm";

import { db } from "@/db";
import { products, stocks } from "@/db/schema";

export type StockAdjustment =
  | { kind: "ok"; productId: number; before: number; after: number }
  /** Removing more than is available; `available` is the live figure. */
  | { kind: "too_few"; available: number }
  | { kind: "not_found" };

/** Units available to sell now (0 when there's no stock row); undefined for an unknown product. */
export async function availableStock(slug: string): Promise<number | undefined> {
  const [row] = await db
    .select({ quantity: sql<number>`coalesce(${stocks.quantity}, 0)`.mapWith(Number) })
    .from(products)
    .leftJoin(stocks, eq(stocks.productId, products.id))
    .where(eq(products.slug, slug))
    .limit(1);
  return row?.quantity;
}

const isCheckViolation = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } };
  return (e?.code ?? e?.cause?.code) === "23514";
};

/**
 * Adds `delta` units (removes them if negative) in one atomic statement. `before`/`after` come
 * from that same statement, so concurrent checkouts or admins can't skew them.
 */
export async function adjustStock(slug: string, delta: number): Promise<StockAdjustment> {
  if (!Number.isInteger(delta) || delta === 0) throw new RangeError("delta must be a non-zero integer");
  let rows: { product_id: number; quantity: number }[];
  try {
    // Removing: a plain UPDATE. (An upsert can't be used here: Postgres checks the >= 0 constraint
    // on the proposed negative row before resolving the conflict, so it always fails.)
    // Adding: an upsert, so a product without a stock row gets one.
    const result =
      delta < 0
        ? await db.execute<{ product_id: number; quantity: number }>(sql`
            update ${stocks} set quantity = ${stocks.quantity} + ${delta}, updated_at = now()
            where ${stocks.productId} = (select ${products.id} from ${products} where ${products.slug} = ${slug})
            returning product_id, quantity
          `)
        : await db.execute<{ product_id: number; quantity: number }>(sql`
            insert into ${stocks} (product_id, quantity)
            select ${products.id}, ${delta} from ${products} where ${products.slug} = ${slug}
            on conflict (product_id) do update
              set quantity = ${stocks.quantity} + excluded.quantity, updated_at = now()
            returning product_id, quantity
          `);
    rows = result.rows;
  } catch (error) {
    if (!isCheckViolation(error)) throw error;
    return { kind: "too_few", available: (await availableStock(slug)) ?? 0 };
  }

  const row = rows[0];
  if (!row) {
    // No row touched: an unknown product, or removing from one with no stock row (0 available).
    const available = await availableStock(slug);
    return available === undefined ? { kind: "not_found" } : { kind: "too_few", available };
  }
  const after = Number(row.quantity);
  return { kind: "ok", productId: Number(row.product_id), before: after - delta, after };
}
