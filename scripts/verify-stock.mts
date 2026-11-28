// Database-level checks for admin stock adjustments (src/lib/stock-store.ts).
//   pnpm verify:stock
//
// Runs against DATABASE_URL from .env.test, which must be a separate database (e.g. a Neon branch
// of dev with migrations applied). It refuses to run against .env.local's database: it creates a
// throwaway product, drives its stock to 0 and races writes against it. Everything it creates is
// deleted at the end, even on failure.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const testUrl = process.env.DATABASE_URL;
let devUrl: string | undefined;
try {
  devUrl = parseEnv(readFileSync(".env.local", "utf8")).DATABASE_URL;
} catch {
  devUrl = undefined;
}
if (!testUrl) throw new Error("Set DATABASE_URL in .env.test (a separate test database).");
if (devUrl && testUrl.trim() === devUrl.trim()) {
  throw new Error("DATABASE_URL in .env.test is the dev database from .env.local. Use a separate test branch.");
}

// Imported after the checks: src/db reads DATABASE_URL when it loads.
const { eq, sql } = await import("drizzle-orm");
const { db } = await import("../src/db/index");
const { categories, products, stocks } = await import("../src/db/schema");
const { adjustStock, availableStock } = await import("../src/lib/stock-store");

const slug = `verify-stock-${Date.now()}`;
let passed = 0;
let created = false;
async function check(name: string, run: () => Promise<void>) {
  await run();
  passed += 1;
  console.log(`✓ ${name}`);
}
const okAfter = (outcome: Awaited<ReturnType<typeof adjustStock>>) => {
  assert.equal(outcome.kind, "ok", JSON.stringify(outcome));
  return outcome.kind === "ok" ? outcome : assert.fail();
};

try {
  const [category] = await db.select({ id: categories.id }).from(categories).limit(1);
  assert.ok(category, "The test database needs at least one category (run db:migrate and db:seed on it).");
  await db.insert(products).values({
    slug,
    name: "Stock verification piece",
    categoryId: category.id,
    priceCents: 100,
    colour: "Test",
    description: "Created by scripts/verify-stock.mts; deleted when it finishes.",
    images: [{ src: "https://images.unsplash.com/photo-verify", alt: "Test" }],
  });
  created = true;

  await check("unknown product → not_found", async () => {
    assert.deepEqual(await adjustStock(`${slug}-missing`, 1), { kind: "not_found" });
    assert.deepEqual(await adjustStock(`${slug}-missing`, -1), { kind: "not_found" });
  });

  await check("removing from a product with no stock row → too_few 0, no row created", async () => {
    assert.deepEqual(await adjustStock(slug, -1), { kind: "too_few", available: 0 });
    assert.equal(await availableStock(slug), 0);
  });

  await check("+5 with no stock row creates it (0 → 5)", async () => {
    const outcome = okAfter(await adjustStock(slug, 5));
    assert.equal(outcome.before, 0);
    assert.equal(outcome.after, 5);
  });

  await check("+3 then -1 → 7", async () => {
    okAfter(await adjustStock(slug, 3));
    assert.equal(okAfter(await adjustStock(slug, -1)).after, 7);
  });

  await check("over-removal refused, stock unchanged", async () => {
    assert.deepEqual(await adjustStock(slug, -100), { kind: "too_few", available: 7 });
    assert.equal(await availableStock(slug), 7);
  });

  await check("10 concurrent -1 on 7 → exactly 7 apply, ends at 0, never negative", async () => {
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => adjustStock(slug, -1)));
    assert.equal(outcomes.filter((o) => o.kind === "ok").length, 7);
    assert.equal(outcomes.filter((o) => o.kind === "too_few").length, 3);
    assert.equal(await availableStock(slug), 0);
  });

  await check("5 concurrent +3 from 0 → 15, and exactly one reports 0 → N (one back-in-stock)", async () => {
    const outcomes = (await Promise.all(Array.from({ length: 5 }, () => adjustStock(slug, 3)))).map(okAfter);
    assert.equal(outcomes.filter((o) => o.before <= 0 && o.after > 0).length, 1);
    assert.equal(await availableStock(slug), 15);
  });

  await check("an admin add racing a checkout-style hold both apply (no lost update)", async () => {
    const productId = sql`(select ${products.id} from ${products} where ${products.slug} = ${slug})`;
    const hold = () =>
      db.execute(sql`update ${stocks} set quantity = ${stocks.quantity} - 2 where ${stocks.productId} = ${productId}`);
    await Promise.all([adjustStock(slug, 4), hold(), adjustStock(slug, -1), hold()]);
    assert.equal(await availableStock(slug), 15 + 4 - 2 - 1 - 2);
  });

  await check("invalid deltas are rejected before the database", async () => {
    for (const delta of [0, 1.5, Number.NaN]) await assert.rejects(adjustStock(slug, delta), RangeError);
  });

  console.log(`\n${passed} checks passed.`);
} finally {
  // Cascades to the stock row. A cleanup failure is reported without hiding the original error.
  if (created) {
    await db
      .delete(products)
      .where(eq(products.slug, slug))
      .catch((error: unknown) => console.error(`Couldn't delete the test product ${slug}; remove it by hand.`, error));
  }
}
