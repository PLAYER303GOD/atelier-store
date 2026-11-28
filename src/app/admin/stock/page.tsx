import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, ViewTransition } from "react";

import { AdminHeader, AdminSectionSkeleton } from "@/components/admin/admin-page";
import { AdminStockStatus } from "@/components/admin/admin-stock-status";
import { StockAdjustInline, StockFeedback } from "@/components/admin/stock-adjust";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { countAdminStock, listAdminStock } from "@/lib/admin";
import { isStockView, type StockView } from "@/lib/admin-validation";
import { LOW_STOCK_THRESHOLD } from "@/lib/catalog";
import { cn } from "@/lib/cn";
import { requireAdmin } from "@/lib/session";

export const metadata: Metadata = { title: "Stock — Admin — Atelier Store", robots: { index: false } };

const VIEWS: { view: StockView; label: string; empty: string }[] = [
  { view: "all", label: "All", empty: "No products yet." },
  { view: "low", label: "Low", empty: "Nothing is running low." },
  { view: "out", label: "Out of stock", empty: "Nothing is out of stock." },
];

/**
 * Admin: stock for every product (?view=all|low|out). requireAdmin() inside <Suspense>;
 * adjustProductStock checks again.
 */
export default function AdminStockPage({ searchParams }: PageProps<"/admin/stock">) {
  return (
    <>
      <Breadcrumbs className="mb-6 md:mb-10" items={[{ label: "Home", href: "/" }, { label: "Admin", href: "/admin" }, { label: "Stock" }]} />
      <Suspense
        fallback={
          <ViewTransition exit="slide-down" default="none">
            <AdminSectionSkeleton label="Loading stock" />
          </ViewTransition>
        }
      >
        <ViewTransition enter="slide-up" default="none">
          <StockContent searchParams={searchParams} />
        </ViewTransition>
      </Suspense>
    </>
  );
}

async function StockContent({ searchParams }: Pick<PageProps<"/admin/stock">, "searchParams">) {
  await requireAdmin("/admin/stock");
  const { view: raw = "all" } = await searchParams;
  if (!isStockView(raw)) notFound();
  const view = raw;
  const [rows, counts] = await Promise.all([listAdminStock(view), countAdminStock()]);
  const held = rows.reduce((sum, row) => sum + row.held, 0);

  return (
    <>
      <AdminHeader
        title="Stock"
        intro={`Low means ${LOW_STOCK_THRESHOLD} or fewer left.${held ? ` ${held} ${held === 1 ? "unit is" : "units are"} held in open checkouts here.` : ""}`}
      />
      <p className="mb-6 max-w-2xl text-body-sm text-muted">
        Available is what can be sold now. Held units are reserved by customers who are paying; they come back automatically if
        the checkout isn&rsquo;t completed, and can&rsquo;t be removed here. Adjust by a change (+5 for a delivery, -1 for a
        damaged piece), never a total, so a checkout in progress can&rsquo;t be overwritten.
      </p>

      <nav aria-label="Filter stock" className="mb-6">
        <ul role="list" className="no-scrollbar -mx-gutter flex gap-6 overflow-x-auto border-b px-gutter md:mx-0 md:px-0">
          {VIEWS.map((item) => {
            const current = item.view === view;
            return (
              <li key={item.view} className="shrink-0">
                <Link
                  href={item.view === "all" ? "/admin/stock" : `/admin/stock?view=${item.view}`}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "-mb-px block border-b py-3 text-label font-medium whitespace-nowrap uppercase transition-colors duration-200",
                    current ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink",
                  )}
                >
                  {item.label} <span className="tabular-nums text-subtle">{counts[item.view]}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <StockFeedback>
        {rows.length === 0 ? (
          <p className="py-8 text-body text-muted">{VIEWS.find((item) => item.view === view)!.empty}</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left text-body-sm">
              <thead>
                <tr className="border-b text-label font-medium text-muted uppercase">
                  <th scope="col" className="py-3 pr-4 font-medium">
                    Product
                  </th>
                  <th scope="col" className="py-3 pr-4 font-medium">
                    Status
                  </th>
                  <th scope="col" className="py-3 pr-4 text-right font-medium">
                    Available
                  </th>
                  <th scope="col" className="py-3 pr-4 text-right font-medium">
                    Held
                  </th>
                  <th scope="col" className="py-3 pr-4 text-right font-medium">
                    Waiting
                  </th>
                  <th scope="col" className="py-3 font-medium">
                    Adjust by
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.slug} className="border-b align-top">
                    <td className="py-4 pr-4">
                      <Link href={`/admin/products/edit?product=${row.slug}`} className="text-body underline-offset-4 hover:underline">
                        {row.name}
                      </Link>
                      <span className="block text-caption text-muted">
                        {row.category}
                        {row.status === "hidden" && " · Hidden"}
                      </span>
                    </td>
                    <td className="py-4 pr-4">
                      <AdminStockStatus stock={row.stock} />
                    </td>
                    <td className="py-4 pr-4 text-right text-body tabular-nums">{row.stock}</td>
                    <td className="py-4 pr-4 text-right tabular-nums text-muted">{row.held || "–"}</td>
                    <td className="py-4 pr-4 text-right tabular-nums text-muted">{row.waiting || "–"}</td>
                    <td className="py-3">
                      <StockAdjustInline slug={row.slug} name={row.name} view={view} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StockFeedback>
    </>
  );
}
