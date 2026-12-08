import { prisma } from "@/lib/db";
import { deleteTenantFiles, readStoredImage } from "@/lib/storage";
import { strToU8, zipSync } from "fflate";
import { holdsAccountingRecords } from "@/lib/tenant-data-kinds";

export { holdsAccountingRecords };

/**
 * Everything a business owns, for a data export (portability) and for the
 * legal archive kept when it is deleted. Secrets never leave: password
 * hashes, TOTP secrets, session and reset tokens are not selected.
 */

/** Users without credentials: who did what, never how to log in as them. */
const USERS = {
  select: {
    id: true,
    username: true,
    displayName: true,
    email: true,
    role: true,
    isActive: true,
    createdAt: true,
    permissions: { select: { permissionKey: true, granted: true } },
  },
} as const;

/** The whole business: every table that belongs to it, lines included. */
const FULL_EXPORT = {
  companySettings: true,
  users: USERS,
  clients: true,
  clientContacts: true,
  suppliers: true,
  productSuppliers: true,
  productCategories: true,
  products: true,
  productPrices: true,
  productVariants: true,
  bundleComponents: true,
  locations: true,
  stockLevels: true,
  stockMovements: true,
  stockTransfers: { include: { lines: true } },
  tags: true,
  quotes: { include: { lines: true, tags: true } },
  invoices: { include: { lines: true, tags: true } },
  payments: true,
  creditNotes: { include: { lines: true } },
  deliveryNotes: { include: { lines: true, tags: true } },
  reminders: true,
  expenses: true,
  expenseCategories: true,
  purchaseOrders: { include: { lines: true } },
  supplierPayments: true,
  supplierAdjustments: true,
  supplierReturns: { include: { lines: true } },
  posRegisters: true,
  posPrinterConfigs: true,
  posSessions: true,
  posTransactions: { include: { lines: true, payments: true } },
  posCashMovements: true,
  posJournalEntries: true,
  posClosures: true,
  staffDebts: true,
  staffRepayments: true,
  treasuryMovements: true,
  // Credit notes ride with the invoices they cancel.
  subscriptions: { include: { invoices: { include: { creditNotes: true } } } },
  subscriptionRequests: true,
  onboardingSteps: true,
} as const;

/**
 * What the law requires keeping 10 years after the business is gone: the
 * accounting documents and their supporting records, the issuer identity
 * printed on them, and the parties they name. Quotes, the catalogue, stock,
 * settings beyond identity and user accounts are not accounting records and
 * go with the business.
 */
const LEGAL_RETENTION = {
  companySettings: true,
  // Operators named in the till journal (NF525-style attribution) — names only.
  users: { select: { id: true, username: true, displayName: true, role: true } },
  clients: true,
  suppliers: true,
  invoices: { include: { lines: true } },
  payments: true,
  creditNotes: { include: { lines: true } },
  deliveryNotes: { include: { lines: true } },
  expenses: true,
  expenseCategories: true,
  purchaseOrders: { include: { lines: true } },
  supplierPayments: true,
  supplierAdjustments: true,
  supplierReturns: { include: { lines: true } },
  posRegisters: true,
  posSessions: true,
  posTransactions: { include: { lines: true, payments: true } },
  posCashMovements: true,
  posJournalEntries: true,
  posClosures: true,
  staffDebts: true,
  staffRepayments: true,
  treasuryMovements: true,
  // Probook's own invoices to this business: our accounting records too.
  // Credit notes ride with the invoices they cancel.
  subscriptions: { include: { invoices: { include: { creditNotes: true } } } },
} as const;

/** Years accounting records are kept (Algeria: commercial code art. 12; France: L123-22). */
export const LEGAL_RETENTION_YEARS = 10;

export async function buildTenantExport(tenantId: string) {
  return prisma.tenant.findUnique({ where: { id: tenantId }, include: FULL_EXPORT });
}

/**
 * The export as a ZIP: `data.json` with every table, and the business's files
 * themselves (logo, product photos) under `files/`, not just their addresses
 * — an address stops working once the business is deleted. `files.json` says
 * which record each file belongs to. Null when the tenant does not exist.
 */
export async function buildTenantExportArchive(tenantId: string): Promise<Uint8Array | null> {
  const data = await buildTenantExport(tenantId);
  if (!data) return null;
  const entries: Record<string, Uint8Array> = {};
  const manifest: { file: string; table: string; id: string; field: string; source: string }[] = [];

  const add = async (stored: string | null | undefined, path: string, table: string, id: string, field: string) => {
    const image = await readStoredImage(stored);
    if (!image) return;
    const file = `files/${path}.${image.ext}`;
    entries[file] = image.bytes;
    manifest.push({ file, table, id, field, source: stored!.startsWith("data:") ? "inline" : stored! });
  };
  await add(data.companySettings?.logoPath, "logo", "companySettings", data.companySettings?.id ?? "", "logoPath");
  for (const p of data.products) {
    if (p.photoPath) await add(p.photoPath, `products/${p.id}`, "products", p.id, "photoPath");
  }

  entries["data.json"] = strToU8(JSON.stringify(data, null, 2));
  entries["files.json"] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(entries, { level: 6 });
}

/** Rows per kind, so a list can say what an archive holds without opening it. */
function countRows(data: Record<string, unknown>): Record<string, number> {
  const summary: Record<string, number> = {};
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) summary[key] = value.length;
  }
  // Probook's own invoices sit under the subscriptions: counted on their own.
  const subs = (data.subscriptions ?? []) as { invoices?: unknown[] }[];
  summary.subscriptionInvoices = subs.reduce((n, s) => n + (s.invoices?.length ?? 0), 0);
  return summary;
}


/**
 * Retention runs to the end of the tenth year after the deletion: the law
 * counts from the close of the financial year, and keeping a little longer is
 * never the fault.
 */
export function retainUntilFrom(deletedAt: Date): Date {
  // Noon UTC, not 23:59: shown in Algiers (UTC+1) the latter read 1 January.
  return new Date(Date.UTC(deletedAt.getUTCFullYear() + LEGAL_RETENTION_YEARS, 11, 31, 12));
}

export interface TenantDeletionResult {
  /** Null when the business held no accounting record: nothing to keep. */
  archiveId: string | null;
  summary: Record<string, number>;
  /** Files removed from storage, or why that step failed (the data is gone either way). */
  files: { deleted: number } | { error: string };
}

/**
 * Delete a business for good, keeping what the law requires.
 *
 * The legal archive is written in the same transaction as the delete, so a
 * business is never deleted without its records kept. Its files in storage
 * (logo, product photos) are removed afterwards: a failure there is reported,
 * not rolled back — the rows are already gone and the files are no longer
 * referenced by anything.
 */
export async function deleteTenantWithRetention(
  tenantId: string,
  opts: { deletedBy: string; dataRequestId?: string }
): Promise<TenantDeletionResult | null> {
  const retained = await prisma.tenant.findUnique({
    where: { id: tenantId },
    include: LEGAL_RETENTION,
  });
  if (!retained) return null;

  const now = new Date();
  const summary = countRows(retained as unknown as Record<string, unknown>);
  // A business that never issued a document (a test account, a signup that
  // went no further) leaves nothing behind: the law asks to keep accounting
  // records, not every account that ever existed.
  const keep = holdsAccountingRecords(summary);
  const archive = await prisma.$transaction(async (tx) => {
    const created = !keep ? null : await tx.legalArchive.create({
      data: {
        tenantId,
        tenantName: retained.name,
        tenantSlug: retained.slug,
        data: JSON.stringify(retained),
        summary,
        deletedBy: opts.deletedBy,
        dataRequestId: opts.dataRequestId ?? null,
        retainUntil: retainUntilFrom(now),
      },
      select: { id: true },
    });
    await tx.tenant.delete({ where: { id: tenantId } });
    return created;
    // A large business cascades through tens of thousands of rows.
  }, { timeout: 120_000, maxWait: 10_000 });

  let files: TenantDeletionResult["files"];
  try {
    files = { deleted: await deleteTenantFiles(tenantId) };
  } catch (error) {
    files = { error: error instanceof Error ? error.message : String(error) };
  }

  return { archiveId: archive?.id ?? null, summary, files };
}
