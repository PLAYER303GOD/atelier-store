// Admin reads (server-only). Uncached on purpose: admins need live stock, holds and statuses,
// and these pages render per request behind requireAdmin() anyway. Includes hidden products.

import "server-only";

import { and, asc, desc, eq, type SQL, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  categories,
  collections,
  orderItems,
  orders,
  type OrderStatus,
  type ProductImage,
  type ProductStatus,
  products,
  stockAlerts,
  stocks,
  users,
} from "@/db/schema";
import type { StockView } from "@/lib/admin-validation";
import { LOW_STOCK_THRESHOLD } from "@/lib/catalog";
import { findOrderSummaryByReference, type OrderSummary } from "@/lib/order-store";

/** Units of a product held by open checkouts (pending / processing orders). */
const heldFor = sql<number>`(
  select coalesce(sum(oi.quantity), 0) from ${orderItems} oi
  join ${orders} o on o.id = oi.order_id
  where oi.product_id = ${products.id} and o.status in ('pending', 'processing')
)`.mapWith(Number);

const stockOf = sql<number>`coalesce(${stocks.quantity}, 0)`.mapWith(Number);

/** Customers waiting for a restock email (signed up, not yet notified). */
const waitingFor = sql<number>`(
  select count(*) from ${stockAlerts} sa where sa.product_id = ${products.id} and sa.notified_at is null
)`.mapWith(Number);

export type AdminProductRow = {
  slug: string;
  name: string;
  category: string;
  priceCents: number;
  status: ProductStatus;
  /** Available to sell now (holds already taken out). */
  stock: number;
  /** Held in open checkouts; comes back if they aren't paid. */
  held: number;
  /** Customers waiting to be emailed when it's back. */
  waiting: number;
  image: ProductImage;
};

/** Every product, hidden ones included, newest first. */
export async function listAdminProducts(): Promise<AdminProductRow[]> {
  const rows = await db
    .select({
      slug: products.slug,
      name: products.name,
      category: categories.name,
      priceCents: products.priceCents,
      status: products.status,
      stock: stockOf,
      held: heldFor,
      waiting: waitingFor,
      images: products.images,
    })
    .from(products)
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(stocks, eq(stocks.productId, products.id))
    .orderBy(desc(products.createdAt), asc(products.id));
  return rows.map(({ images, ...row }) => ({ ...row, image: images[0] }));
}

export type AdminProduct = {
  slug: string;
  name: string;
  categorySlug: string;
  priceCents: number;
  colour: string;
  description: string;
  details: string[];
  badge: string | null;
  status: ProductStatus;
  images: ProductImage[];
  stock: number;
  held: number;
  waiting: number;
  /** ISO, millisecond precision: the edit form sends it back so a stale save is refused. */
  updatedAt: string;
};

export async function getAdminProduct(slug: string): Promise<AdminProduct | undefined> {
  const [row] = await db
    .select({
      slug: products.slug,
      name: products.name,
      categorySlug: categories.slug,
      priceCents: products.priceCents,
      colour: products.colour,
      description: products.description,
      details: products.details,
      badge: products.badge,
      status: products.status,
      images: products.images,
      stock: stockOf,
      held: heldFor,
      waiting: waitingFor,
      updatedAt: products.updatedAt,
    })
    .from(products)
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(stocks, eq(stocks.productId, products.id))
    .where(eq(products.slug, slug))
    .limit(1);
  return row && { ...row, updatedAt: row.updatedAt.toISOString() };
}

// ── Stock ───────────────────────────────────────────────────────────────

export type AdminStockRow = Pick<AdminProductRow, "slug" | "name" | "category" | "status" | "stock" | "held" | "waiting">;

const stockFilter: Record<StockView, SQL | undefined> = {
  all: undefined,
  low: sql`coalesce(${stocks.quantity}, 0) between 1 and ${LOW_STOCK_THRESHOLD}`,
  out: sql`coalesce(${stocks.quantity}, 0) <= 0`,
};

/**
 * Stock for every product in the view, hidden ones included. Ordered by category then name, never
 * by quantity, so a row doesn't jump away from the admin after an adjustment.
 */
export async function listAdminStock(view: StockView): Promise<AdminStockRow[]> {
  return db
    .select({
      slug: products.slug,
      name: products.name,
      category: categories.name,
      status: products.status,
      stock: stockOf,
      held: heldFor,
      waiting: waitingFor,
    })
    .from(products)
    .innerJoin(categories, eq(categories.id, products.categoryId))
    .leftJoin(stocks, eq(stocks.productId, products.id))
    .where(stockFilter[view])
    .orderBy(asc(categories.name), asc(products.name), asc(products.id));
}

/** How many products each stock view lists (hidden ones included, as in listAdminStock). */
export async function countAdminStock(): Promise<Record<StockView, number>> {
  const [row] = await db
    .select({
      all: sql<number>`count(*)`.mapWith(Number),
      low: sql<number>`count(*) filter (where ${stockFilter.low})`.mapWith(Number),
      out: sql<number>`count(*) filter (where ${stockFilter.out})`.mapWith(Number),
    })
    .from(products)
    .leftJoin(stocks, eq(stocks.productId, products.id));
  return row;
}

export type AdminOverview = {
  /** Active products (what customers can see). */
  forSale: number;
  categories: number;
  collections: number;
  /** Active products with nothing available. */
  outOfStock: number;
  /** Active products out of stock or at LOW_STOCK_THRESHOLD or fewer, lowest first. */
  alerts: { slug: string; name: string; category: string; stock: number }[];
};

/** Catalogue health for /admin, read live (the storefront's cached reads can lag a minute). */
export async function getAdminOverview(): Promise<AdminOverview> {
  const forSale = eq(products.status, "active");
  const [[counts], [{ categoryCount }], [{ collectionCount }], alerts] = await Promise.all([
    db
      .select({
        forSale: sql<number>`count(*)`.mapWith(Number),
        outOfStock: sql<number>`count(*) filter (where ${stockFilter.out})`.mapWith(Number),
      })
      .from(products)
      .leftJoin(stocks, eq(stocks.productId, products.id))
      .where(forSale),
    db.select({ categoryCount: sql<number>`count(*)`.mapWith(Number) }).from(categories),
    db.select({ collectionCount: sql<number>`count(*)`.mapWith(Number) }).from(collections),
    db
      .select({ slug: products.slug, name: products.name, category: categories.name, stock: stockOf })
      .from(products)
      .innerJoin(categories, eq(categories.id, products.categoryId))
      .leftJoin(stocks, eq(stocks.productId, products.id))
      .where(and(forSale, sql`coalesce(${stocks.quantity}, 0) <= ${LOW_STOCK_THRESHOLD}`))
      .orderBy(asc(stockOf), asc(products.name)),
  ]);
  return { ...counts, categories: categoryCount, collections: collectionCount, alerts };
}

/** Categories for the product form's select, A–Z. */
export async function listCategoryOptions(): Promise<{ slug: string; name: string }[]> {
  return db.select({ slug: categories.slug, name: categories.name }).from(categories).orderBy(asc(categories.name));
}

export type AdminCategoryRow = { slug: string; name: string; products: number; hidden: number };

/** Every category, A–Z, with how many products use it (hidden ones counted separately). */
export async function listCategoriesWithCounts(): Promise<AdminCategoryRow[]> {
  return db
    .select({
      slug: categories.slug,
      name: categories.name,
      products: sql<number>`count(${products.id})`.mapWith(Number),
      hidden: sql<number>`count(${products.id}) filter (where ${products.status} = 'hidden')`.mapWith(Number),
    })
    .from(categories)
    .leftJoin(products, eq(products.categoryId, categories.id))
    .groupBy(categories.id)
    .orderBy(asc(categories.name));
}

// ── Orders ──────────────────────────────────────────────────────────────

export const ADMIN_ORDER_LIMIT = 100;

export type AdminOrderRow = {
  reference: string;
  status: OrderStatus;
  totalCents: number;
  createdAt: Date;
  customerName: string;
  customerEmail: string;
  itemCount: number;
};

/** The latest orders across all customers (optionally one status), newest first. */
export async function listAllOrders(status?: OrderStatus): Promise<AdminOrderRow[]> {
  return db
    .select({
      reference: orders.reference,
      status: orders.status,
      totalCents: orders.totalCents,
      createdAt: orders.createdAt,
      customerName: users.name,
      customerEmail: users.email,
      itemCount: sql<number>`(select coalesce(sum(oi.quantity), 0) from ${orderItems} oi where oi.order_id = ${orders.id})`.mapWith(Number),
    })
    .from(orders)
    .innerJoin(users, eq(users.id, orders.userId))
    .where(status ? eq(orders.status, status) : undefined)
    .orderBy(desc(orders.createdAt))
    .limit(ADMIN_ORDER_LIMIT);
}

/** How many orders are in each status (for the filter tabs). */
export async function countOrdersByStatus(): Promise<Partial<Record<OrderStatus, number>>> {
  const rows = await db
    .select({ status: orders.status, count: sql<number>`count(*)`.mapWith(Number) })
    .from(orders)
    .groupBy(orders.status);
  return Object.fromEntries(rows.map((row) => [row.status, row.count]));
}

export type AdminOrder = OrderSummary & {
  customerName: string;
  customerEmail: string;
  amountPaidCents: number | null;
  stripeCheckoutSessionId: string | null;
  stripePaymentIntentId: string | null;
  expiresAt: Date;
};

/** Any customer's order by reference, with its customer and Stripe ids. Admin pages only. */
export async function getAdminOrder(reference: string): Promise<AdminOrder | undefined> {
  const [order] = await db
    .select({
      customerName: users.name,
      customerEmail: users.email,
      amountPaidCents: orders.amountPaidCents,
      stripeCheckoutSessionId: orders.stripeCheckoutSessionId,
      stripePaymentIntentId: orders.stripePaymentIntentId,
      expiresAt: orders.expiresAt,
    })
    .from(orders)
    .innerJoin(users, eq(users.id, orders.userId))
    .where(eq(orders.reference, reference))
    .limit(1);
  if (!order) return undefined;
  const summary = await findOrderSummaryByReference(reference);
  return summary && { ...summary, ...order };
}
