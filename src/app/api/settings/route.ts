import { NextResponse } from "next/server";
import { withAuth, toSnakeCase, markOnboardingStep } from "@/lib/api-utils";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/permissions-server";
import { validateBody, isValidationError } from "@/lib/validate";
import { settingsSchema } from "@/lib/validations";
import { DEFAULT_CURRENCY } from "@/lib/currencies";
import { parseReminderSteps } from "@/lib/reminder-sweep";

export const GET = withAuth(async (req, { tenantId }) => {
  let settings = await prisma.companySettings.findFirst({ where: { tenantId } });
  if (!settings) {
    settings = await prisma.companySettings.create({ data: { tenantId, currency: DEFAULT_CURRENCY } });
  }
  return NextResponse.json(toSnakeCase(settings));
});

export const PUT = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "settings", "edit");
  if (denied) return denied;

  const body = await validateBody(req, settingsSchema);
  if (isValidationError(body)) return body;

  const updateData: Record<string, unknown> = {};
  if (body.company_name !== undefined) updateData.companyName = body.company_name;
  if (body.address !== undefined) updateData.address = body.address;
  if (body.city !== undefined) updateData.city = body.city;
  if (body.postal_code !== undefined) updateData.postalCode = body.postal_code;
  if (body.country !== undefined) updateData.country = body.country;
  if (body.phone !== undefined) updateData.phone = body.phone;
  if (body.email !== undefined) updateData.email = body.email;
  if (body.website !== undefined) updateData.website = body.website;
  if (body.siret !== undefined) updateData.siret = body.siret;
  if (body.vat_number !== undefined) updateData.vatNumber = body.vat_number;
  if (body.nis !== undefined) updateData.nis = body.nis;
  if (body.art !== undefined) updateData.art = body.art;
  if (body.fiscal_profile !== undefined) updateData.fiscalProfile = body.fiscal_profile;
  if (body.logo_path !== undefined) updateData.logoPath = body.logo_path;
  if (body.default_tax_rate !== undefined) updateData.defaultTaxRate = body.default_tax_rate;
  if (body.default_payment_terms !== undefined) updateData.defaultPaymentTerms = body.default_payment_terms;
  if (body.default_payment_method) updateData.defaultPaymentMethod = body.default_payment_method;
  if (body.invoice_prefix !== undefined) updateData.invoicePrefix = body.invoice_prefix;
  if (body.quote_prefix !== undefined) updateData.quotePrefix = body.quote_prefix;
  if (body.next_invoice_number !== undefined) updateData.nextInvoiceNumber = body.next_invoice_number;
  if (body.next_quote_number !== undefined) updateData.nextQuoteNumber = body.next_quote_number;
  if (body.legal_mentions !== undefined) updateData.legalMentions = body.legal_mentions;
  if (body.legal_mentions_html !== undefined) updateData.legalMentionsHtml = body.legal_mentions_html;
  if (body.bank_details !== undefined) updateData.bankDetails = body.bank_details;
  if (body.delivery_note_prefix !== undefined) updateData.deliveryNotePrefix = body.delivery_note_prefix;
  if (body.next_delivery_note_number !== undefined) updateData.nextDeliveryNoteNumber = body.next_delivery_note_number;
  if (body.currency !== undefined) updateData.currency = body.currency;
  if (body.pos_ticket_prefix !== undefined) updateData.posTicketPrefix = body.pos_ticket_prefix;
  if (body.pos_auto_print_receipt !== undefined) updateData.posAutoPrintReceipt = body.pos_auto_print_receipt;
  if (body.pos_show_stock_warning !== undefined) updateData.posShowStockWarning = body.pos_show_stock_warning;
  if (body.pos_low_stock_threshold !== undefined) updateData.posLowStockThreshold = body.pos_low_stock_threshold;
  if (body.stamp_duty_enabled !== undefined) updateData.stampDutyEnabled = body.stamp_duty_enabled;
  if (body.stamp_duty_rate !== undefined) updateData.stampDutyRate = body.stamp_duty_rate;
  if (body.stamp_duty_threshold !== undefined) updateData.stampDutyThreshold = body.stamp_duty_threshold;
  if (body.print_bundle_detail !== undefined) updateData.printBundleDetail = body.print_bundle_detail;
  if (body.legal_form !== undefined) updateData.legalForm = body.legal_form || null;
  // 0 means "none stated", never a capital of zero.
  if (body.share_capital !== undefined) updateData.shareCapital = body.share_capital ? body.share_capital : null;
  if (body.activity !== undefined) updateData.activity = body.activity || null;
  if (body.vat_franchise !== undefined) updateData.vatFranchise = body.vat_franchise;
  if (body.late_penalty_rate !== undefined) updateData.latePenaltyRate = body.late_penalty_rate || null;
  if (body.early_payment_discount !== undefined) updateData.earlyPaymentDiscount = body.early_payment_discount || null;
  if (body.vat_on_debits !== undefined) updateData.vatOnDebits = body.vat_on_debits;
  // Stored normalised, so what the screen shows back is what the sweep uses.
  if (body.reminder_steps !== undefined) updateData.reminderSteps = parseReminderSteps(body.reminder_steps).join(",");
  if (body.auto_send_reminders !== undefined) updateData.autoSendReminders = body.auto_send_reminders;
  if (body.dashboard_layout !== undefined) updateData.dashboardLayout = body.dashboard_layout;

  const settings = await prisma.companySettings.upsert({
    where: { tenantId },
    update: updateData,
    create: { tenantId, currency: DEFAULT_CURRENCY, ...updateData },
  });

  // Rearranging the dashboard also saves settings; that is not setting up the
  // company, and must not tick the step on the getting-started checklist.
  if (Object.keys(updateData).some((key) => key !== "dashboardLayout")) {
    markOnboardingStep(tenantId, "company_setup");
  }
  return NextResponse.json(toSnakeCase(settings));
});
