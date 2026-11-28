import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, ViewTransition } from "react";

import { AdminHeader } from "@/components/admin/admin-page";
import { AdminStockStatus } from "@/components/admin/admin-stock-status";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { getAdminOverview } from "@/lib/admin";
import { LOW_STOCK_THRESHOLD } from "@/lib/catalog";
import { requireAdmin } from "@/lib/session";

export const metadata: Metadata = { title: "Admin — Atelier Store", robots: { index: false } };

/**
 * Admin overview (read-only). requireAdmin() inside <Suspense>: signed out → sign-in, not an
 * admin → 404. Admin writes are Server Actions that call getAdminForAction() themselves.
 */
export default function AdminPage() {
  return (
    <>
      <Breadcrumbs className="mb-6 md:mb-10" items={[{ label: "Home", href: "/" }, { label: "Admin" }]} />
      <Suspense
        fallback={
          <ViewTransition exit="slide-down" default="none">
            <AdminSkeleton />
          </ViewTransition>
        }
      >
        <ViewTransition enter="slide-up" default="none">
          <AdminContent />
        </ViewTransition>
      </Suspense>
    </>
  );
}

async function AdminContent() {
  const admin = await requireAdmin("/admin");
  const overview = await getAdminOverview();
  const stats = [
    { label: "Products for sale", value: overview.forSale },
    { label: "Categories", value: overview.categories },
    { label: "Collections", value: overview.collections },
    { label: "Out of stock", value: overview.outOfStock },
  ];

  return (
    <>
      <AdminHeader title="Catalogue overview" intro={`Signed in as ${admin.email}.`} />

      <dl className="grid grid-cols-2 gap-px border border-line bg-line md:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="bg-paper p-5 md:p-6">
            <dt className="text-label font-medium text-muted uppercase">{stat.label}</dt>
            <dd className="mt-2 text-display-sm tabular-nums">{stat.value}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="stock-alerts-title" className="mt-section">
        <h2 id="stock-alerts-title" className="mb-2 text-title">
          Stock alerts
        </h2>
        <p className="mb-6 text-body-sm text-muted">
          Products for sale that are out of stock or have {LOW_STOCK_THRESHOLD} or fewer left, lowest first.{" "}
          <Link href="/admin/stock?view=low" className="underline underline-offset-4 hover:decoration-transparent">
            Adjust stock
          </Link>
        </p>
        {overview.alerts.length === 0 ? (
          <p className="border-t py-6 text-body text-muted">Everything is well stocked.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[32rem] border-t text-left text-body-sm">
              <thead>
                <tr className="border-b text-label font-medium text-muted uppercase">
                  <th scope="col" className="py-3 pr-4 font-medium">Product</th>
                  <th scope="col" className="py-3 pr-4 font-medium">Category</th>
                  <th scope="col" className="py-3 pr-4 text-right font-medium">Stock</th>
                  <th scope="col" className="py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {overview.alerts.map((product) => (
                  <tr key={product.slug} className="border-b">
                    <td className="py-3 pr-4">
                      <Link href={`/admin/products/edit?product=${product.slug}`} className="underline-offset-4 hover:underline">
                        {product.name}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 text-muted">{product.category}</td>
                    <td className="py-3 pr-4 text-right tabular-nums">{product.stock}</td>
                    <td className="py-3">
                      <AdminStockStatus stock={product.stock} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function AdminSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading admin overview">
      <div className="mb-2 h-3 w-16 bg-surface" />
      <div className="mb-8 h-9 w-72 bg-surface md:mb-10" />
      <div className="grid grid-cols-2 gap-px bg-line md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-24 bg-surface" />
        ))}
      </div>
    </div>
  );
}
