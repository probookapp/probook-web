import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import { withPlatformAdmin, withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { validateBody, isValidationError } from "@/lib/validate";
import { getBillingSettings, missingSellerFields } from "@/lib/platform-invoices";

// Probook's identity as the seller on the invoices it issues (lib/platform-invoices.ts).

const text = z.string().trim().max(500).nullable().optional();
// No .default(): an update writes only what it is sent (see validations.ts).
const billingSettingsSchema = z.object({
  company_name: text,
  legal_form: text,
  capital: text,
  address: text,
  city: text,
  postal_code: text,
  country: text,
  phone: text,
  email: text,
  nif: text,
  rc: text,
  nis: text,
  art: text,
  bank_name: text,
  rib: text,
  vat_rate: z.coerce.number().min(0).max(100).optional(),
  prices_include_vat: z.boolean().optional(),
  vat_exempt: z.boolean().optional(),
  vat_exemption_mention: text,
  stamp_duty_on_cash: z.boolean().optional(),
  email_invoices: z.boolean().optional(),
  invoice_prefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{1,8}$/, "1 to 8 letters or digits")
    .optional(),
  footer_note: z.string().trim().max(1000).nullable().optional(),
});

const FIELDS: Record<string, string> = {
  company_name: "companyName",
  legal_form: "legalForm",
  capital: "capital",
  address: "address",
  city: "city",
  postal_code: "postalCode",
  country: "country",
  phone: "phone",
  email: "email",
  nif: "nif",
  rc: "rc",
  nis: "nis",
  art: "art",
  bank_name: "bankName",
  rib: "rib",
  vat_rate: "vatRate",
  prices_include_vat: "pricesIncludeVat",
  vat_exempt: "vatExempt",
  vat_exemption_mention: "vatExemptionMention",
  stamp_duty_on_cash: "stampDutyOnCash",
  email_invoices: "emailInvoices",
  invoice_prefix: "invoicePrefix",
  footer_note: "footerNote",
};

async function respond() {
  const settings = await getBillingSettings();
  return NextResponse.json(
    toSnakeCase({
      ...(settings ?? { id: "default", vatRate: 19, pricesIncludeVat: true, vatExempt: false, stampDutyOnCash: true, emailInvoices: true, invoicePrefix: "PB" }),
      // What still blocks issuing invoices, in snake_case keys.
      missing: missingSellerFields(settings).map((k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)),
    })
  );
}

export const GET = withPlatformAdmin(async () => respond());

export const PUT = withSuperAdmin(async (req, ctx) => {
  const body = await validateBody(req, billingSettingsSchema);
  if (isValidationError(body)) return body;
  const data: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(FIELDS)) {
    const value = (body as Record<string, unknown>)[key];
    if (value === undefined) continue;
    data[column] = typeof value === "string" ? value || null : value;
  }
  if (data.invoicePrefix === null) delete data.invoicePrefix;
  await prisma.platformBillingSettings.upsert({
    where: { id: "default" },
    create: { id: "default", ...data },
    update: data,
  });
  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "billing_settings.update",
    targetType: "billing_settings",
    targetId: "default",
    metadata: { fields: Object.keys(data) },
    ipAddress: getClientIp(req),
  });
  return respond();
});
