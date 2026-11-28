"use server";

// Admin product writes. Server Actions are public POST endpoints, so each one:
//   1. starts with the admin check (getAdminForAction; `pnpm check:admin` enforces it),
//   2. reads only the form fields it expects and validates them here (validateProduct),
//   3. writes with the database enforcing the rest (unique slug, prices >= 0, stock >= 0),
//   4. refreshes the catalogue cache (updateTag("products")) so the store shows it at once.

import { and, eq, sql } from "drizzle-orm";
import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { db } from "@/db";
import { categories, products, stocks } from "@/db/schema";
import {
  isValidStockDelta,
  type ProductFieldErrors,
  productFormValuesFromFormData,
  PRODUCT_SLUG_PATTERN,
  STOCK_DELTA_ERROR,
  validateProduct,
} from "@/lib/admin-validation";
import { ADMIN_FORBIDDEN, getAdminForAction } from "@/lib/session";
import { notifyBackInStock } from "@/lib/stock-alerts";
import { adjustStock } from "@/lib/stock-store";

export type ProductFormState = {
  status: "idle" | "saved" | "error";
  errors?: ProductFieldErrors;
  /** Form-level message (not tied to one field). */
  message?: string;
  /** After a save: the product's new updated_at, for the next save's stale check. */
  updatedAt?: string;
};

const forbidden = (): ProductFormState => ({ status: "error", message: ADMIN_FORBIDDEN.error });
const failed = (message: string, errors?: ProductFieldErrors): ProductFormState => ({ status: "error", message, errors });
const GENERIC = "We couldn't save the product. Please try again.";

const pgError = (error: unknown): { code?: string; constraint?: string } => {
  const e = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  return { code: e?.code ?? e?.cause?.code, constraint: e?.constraint ?? e?.cause?.constraint };
};

async function categoryIdFor(slug: string): Promise<number | undefined> {
  const [row] = await db.select({ id: categories.id }).from(categories).where(eq(categories.slug, slug)).limit(1);
  return row?.id;
}

/** Creates a product and its stock row together, then opens it for editing. */
export async function createProduct(_previous: ProductFormState, form: FormData): Promise<ProductFormState> {
  const admin = await getAdminForAction();
  if (!admin) return forbidden();

  const result = validateProduct(productFormValuesFromFormData(form), "create");
  if (result.errors) return failed("Please fix the highlighted fields.", result.errors);
  const input = result.data;

  try {
    const categoryId = await categoryIdFor(input.categorySlug);
    if (categoryId === undefined) return failed("Please fix the highlighted fields.", { categorySlug: "That category no longer exists." });

    const productId = sql`(select ${products.id} from ${products} where ${products.slug} = ${input.slug})`;
    await db.batch([
      db.insert(products).values({
        slug: input.slug,
        name: input.name,
        categoryId,
        priceCents: input.priceCents,
        colour: input.colour,
        description: input.description,
        details: input.details,
        images: input.images,
        badge: input.badge,
        status: input.status,
      }),
      db.insert(stocks).values({ productId, quantity: input.initialStock }),
    ]);
  } catch (error) {
    const { code, constraint } = pgError(error);
    if (code === "23505" && constraint === "products_slug_unique") {
      return failed("Please fix the highlighted fields.", { slug: "Another product already uses this web address." });
    }
    console.error("createProduct failed", error);
    return failed(GENERIC);
  }

  updateTag("products");
  redirect(`/admin/products/edit?product=${input.slug}&created=1`); // outside try: works by throwing
}

/**
 * Saves edits to an existing product. The slug can't change (orders, saved items and links use
 * it). Refused if someone saved the product after this form was opened (updated_at check).
 */
export async function updateProduct(_previous: ProductFormState, form: FormData): Promise<ProductFormState> {
  const admin = await getAdminForAction();
  if (!admin) return forbidden();

  const values = productFormValuesFromFormData(form);
  const expected = form.get("updatedAt");
  if (!PRODUCT_SLUG_PATTERN.test(values.slug) || typeof expected !== "string" || Number.isNaN(Date.parse(expected))) {
    return failed("That isn't a valid request.");
  }
  const result = validateProduct(values, "edit");
  if (result.errors) return failed("Please fix the highlighted fields.", result.errors);
  const input = result.data;

  try {
    const categoryId = await categoryIdFor(input.categorySlug);
    if (categoryId === undefined) return failed("Please fix the highlighted fields.", { categorySlug: "That category no longer exists." });

    // The status before this save, to spot hidden → active. Exact: the update below only applies
    // if nobody saved since this form opened (updated_at), so nobody changed the status in between.
    const [before] = await db
      .select({ status: products.status })
      .from(products)
      .where(eq(products.slug, input.slug))
      .limit(1);

    const [saved] = await db
      .update(products)
      .set({
        name: input.name,
        categoryId,
        priceCents: input.priceCents,
        colour: input.colour,
        description: input.description,
        details: input.details,
        images: input.images,
        badge: input.badge,
        status: input.status,
      })
      .where(
        and(
          eq(products.slug, input.slug),
          // Millisecond precision on both sides (JS dates have no microseconds).
          sql`date_trunc('milliseconds', ${products.updatedAt}) = ${expected}::timestamptz`,
        ),
      )
      .returning({ id: products.id, updatedAt: products.updatedAt });

    if (!saved) {
      const [exists] = await db.select({ id: products.id }).from(products).where(eq(products.slug, input.slug)).limit(1);
      return failed(
        exists
          ? "Someone saved this product after you opened it. Reload the page to see their changes, then edit again."
          : "This product no longer exists.",
      );
    }

    // Back on sale: customers waiting for it hear about it, if it has stock (notifyBackInStock checks).
    if (before?.status === "hidden" && input.status === "active") await notifyBackInStock(saved.id);

    updateTag("products");
    refresh();
    return { status: "saved", updatedAt: saved.updatedAt.toISOString() };
  } catch (error) {
    console.error("updateProduct failed", error);
    return failed(GENERIC);
  }
}

export type StockAdjustResult = { ok: true; stock: number } | { ok: false; error: string };

/**
 * Adds (or removes, if negative) units of stock, atomically: `quantity + delta` in one statement
 * (adjustStock in src/lib/stock-store.ts), so it can't overwrite a checkout holding units at the
 * same moment. Never below 0 (the stocks_quantity_non_negative check). A product without a stock
 * row gets one. Hidden products can be adjusted too; customers still can't buy them.
 */
export async function adjustProductStock(slug: string, delta: number): Promise<StockAdjustResult> {
  const admin = await getAdminForAction();
  if (!admin) return ADMIN_FORBIDDEN;

  if (typeof slug !== "string" || !PRODUCT_SLUG_PATTERN.test(slug)) return { ok: false, error: "That isn't a valid request." };
  if (!isValidStockDelta(delta)) return { ok: false, error: STOCK_DELTA_ERROR };

  try {
    const outcome = await adjustStock(slug, delta);
    if (outcome.kind === "not_found") return { ok: false, error: "This product no longer exists." };
    if (outcome.kind === "too_few") {
      return {
        ok: false,
        error:
          outcome.available === 0
            ? "There's nothing available to remove."
            : `Only ${outcome.available} available to remove.`,
      };
    }
    // Sold out until now: tell the customers waiting for it (never fails the adjustment).
    if (outcome.before <= 0 && outcome.after > 0) await notifyBackInStock(outcome.productId);
    updateTag("products");
    refresh();
    return { ok: true, stock: outcome.after };
  } catch (error) {
    console.error("adjustProductStock failed", error);
    return { ok: false, error: "We couldn't update the stock. Please try again." };
  }
}
