import { useState } from "react";
import { useParams, useRouter } from "@/lib/navigation";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Pencil, CheckCircle, Send, ShieldCheck, ShieldAlert, Truck, Mail, Undo2, FileCode2, Repeat, AlertTriangle } from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Badge,
  getInvoiceStatusVariant,
  getStatusLabel,
} from "@/components/ui";
import { EmailDialog } from "@/components/email";
import { PDFViewer } from "@/features/pdf/PDFViewerLazy";
import { PaymentsList } from "./components";
import { CreateCreditNoteModal } from "./components/CreateCreditNoteModal";
import { RecurringInvoiceModal } from "./components/RecurringInvoiceModal";
import { MarkPaidModal } from "./components/MarkPaidModal";
import { useRecurringRhythmLabel } from "./components/recurring-labels";
import { useInvoice, useMarkInvoicePaid, useIssueInvoice, useVerifyInvoiceIntegrity, useConvertInvoiceToDeliveryNote } from "./hooks/useInvoices";
import { useDemoMode } from "@/components/providers/DemoModeProvider";
import { useCompanySettings, useLogoBase64 } from "@/features/settings";
import { claimDownloadTab, deliverPdf, reportPdfFailure } from "@/features/pdf/pdf-delivery";
import { useAuthStore } from "@/stores/useAuthStore";
import { DocumentTagsRow } from "@/components/documents/DocumentTagsRow";
import { formatCurrency, formatDate } from "@/lib/utils";
import { toast } from "@/stores/useToastStore";
import { apiErrorCode, getApiErrorMessage } from "@/lib/api-adapter";
import { DocumentLinesTable } from "@/components/documents/DocumentLinesTable";
import { companyComplianceIssues, invoiceComplianceIssues } from "@/lib/legal-mentions";

export function InvoiceViewPage() {
  const { t } = useTranslation(["invoices", "common", "settings"]);
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [showEmailDialog, setShowEmailDialog] = useState(false);
  const [showCreditNoteModal, setShowCreditNoteModal] = useState(false);
  const [showMarkPaid, setShowMarkPaid] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const rhythmLabel = useRecurringRhythmLabel();
  const [facturxPending, setFacturxPending] = useState(false);
  const { data: logoBase64 } = useLogoBase64();

  const { isDemoMode, showSubscribePrompt } = useDemoMode();
  const { hasPermission } = useAuthStore();
  const canEdit = hasPermission("invoices", "edit");
  const canCreate = hasPermission("invoices", "create");
  const { data: invoice, isLoading } = useInvoice(id ?? "");
  const { data: company } = useCompanySettings();
  const { data: isIntegrityValid } = useVerifyInvoiceIntegrity(id ?? "");
  const markPaid = useMarkInvoicePaid();
  const issueInvoice = useIssueInvoice();
  const convertToDeliveryNote = useConvertInvoiceToDeliveryNote();

  if (isLoading || !invoice) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" />
      </div>
    );
  }

  const handleMarkPaid = async (paymentMethod: string) => {
    if (isDemoMode) { showSubscribePrompt(); return; }
    await markPaid.mutateAsync({ id: invoice.id, paymentMethod });
    setShowMarkPaid(false);
  };

  const handleIssue = async () => {
    if (isDemoMode) { showSubscribePrompt(); return; }
    try {
      await issueInvoice.mutateAsync(invoice.id);
    } catch (err) {
      toast.error(
        apiErrorCode(err) === "VARIANT_REQUIRED"
          ? t("common:documentLines.variantRequiredToIssue")
          : getApiErrorMessage(err, t("common:messages.error"))
      );
    }
  };

  const handleConvertToDeliveryNote = async () => {
    if (isDemoMode) { showSubscribePrompt(); return; }
    const deliveryNote = await convertToDeliveryNote.mutateAsync(invoice.id);
    router.push(`/delivery-notes/${deliveryNote.id}`);
  };

  const handleSendEmail = () => {
    if (!invoice.client?.email) {
      toast.error(t("invoices:noClientEmail"));
      return;
    }
    setShowEmailDialog(true);
  };

  // Before it is issued, say what the law requires and the invoice lacks:
  // afterwards it is frozen and nothing can be added to it.
  const complianceIssues =
    invoice.status === "DRAFT" && company
      ? [
          ...companyComplianceIssues(company),
          ...invoiceComplianceIssues(company, invoice.client, invoice),
        ]
      : [];

  // Factur-X: the French electronic invoice (PDF/A-3 + EN 16931 XML). Loaded on
  // the click, like every PDF: the renderer is heavy.
  const handleFacturx = async () => {
    if (!company || facturxPending) return;
    setFacturxPending(true);
    const tab = claimDownloadTab();
    try {
      const { renderFacturxPdf } = await import("@/features/pdf/facturx-download");
      const blob = await renderFacturxPdf(invoice, company, logoBase64);
      deliverPdf(blob, `${invoice.invoice_number}-factur-x.pdf`, tab, t("common:pdfViewer.openPdf"));
    } catch (err) {
      tab?.close();
      toast.error(reportPdfFailure(err, "download", t("invoices:facturx.failed")));
    } finally {
      setFacturxPending(false);
    }
  };

  const getEmailSubject = () => `${t("invoices:title")} ${invoice.invoice_number}`;

  const getEmailBody = () =>
    `${t("invoices:emailGreeting")},\n\n${t("invoices:emailBody", { number: invoice.invoice_number, amount: formatCurrency(invoice.total), date: formatDate(invoice.due_date) })}\n\n${t("invoices:emailClosing")},\n${company?.company_name || ""}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="sm" onClick={() => router.push("/invoices")}>
            <ArrowLeft className="h-4 w-4 me-2" />
            {t("common:buttons.back")}
          </Button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold text-(--color-text-primary)">
                {invoice.invoice_number}
              </h1>
              <Badge variant={getInvoiceStatusVariant(invoice.status)}>
                {getStatusLabel(invoice.status)}
              </Badge>
            </div>
            <p className="text-(--color-text-secondary) truncate">{invoice.client?.name}</p>
            {/* Labels are editable here even once the invoice is issued and
                frozen: they are not part of what the document declares. */}
            <div className="mt-2">
              <DocumentTagsRow
                document="invoices"
                id={invoice.id}
                tags={invoice.tags}
                canEdit={canEdit}
              />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {invoice.status === "DRAFT" && canEdit && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => router.push(`/invoices/${id}/edit`)}
              >
                <Pencil className="h-4 w-4 me-2" />
                {t("common:buttons.edit")}
              </Button>
              <Button size="sm" onClick={handleIssue} isLoading={issueInvoice.isPending}>
                <Send className="h-4 w-4 me-2" />
                {t("invoices:actions.markAsIssued")}
              </Button>
            </>
          )}
          {invoice.status === "ISSUED" && (
            <>
              <Button variant="secondary" size="sm" onClick={handleSendEmail}>
                <Mail className="h-4 w-4 me-2" />
                {t("invoices:actions.sendByEmail")}
              </Button>
              {canEdit && (
                <Button size="sm" onClick={() => setShowMarkPaid(true)}>
                  <CheckCircle className="h-4 w-4 me-2" />
                  {t("invoices:actions.markAsPaid")}
                </Button>
              )}
            </>
          )}
          {invoice.status !== "DRAFT" && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleConvertToDeliveryNote}
              isLoading={convertToDeliveryNote.isPending}
            >
              <Truck className="h-4 w-4 me-2" />
              {t("invoices:actions.createDeliveryNote")}
            </Button>
          )}
          {invoice.status !== "DRAFT" && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowCreditNoteModal(true)}
            >
              <Undo2 className="h-4 w-4 me-2" />
              {t("invoices:creditNotes.create")}
            </Button>
          )}
          {/* A deposit bills part of one quote: it has nothing to repeat. */}
          {canCreate && !invoice.recurring_invoice_id && !invoice.is_down_payment_invoice && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => (isDemoMode ? showSubscribePrompt() : setShowRecurringModal(true))}
            >
              <Repeat className="h-4 w-4 me-2" />
              {t("invoices:recurring.makeRecurring")}
            </Button>
          )}
        </div>
      </div>

      {complianceIssues.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-warning-200 bg-warning-50 p-3 text-sm text-warning-800 dark:border-warning-800 dark:bg-warning-950 dark:text-warning-200"
        >
          <p className="flex items-center gap-2 font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            {t("settings:legalCompliance.invoiceTitle")}
          </p>
          <p className="mt-1">{t("settings:legalCompliance.missing")}</p>
          <ul className="mt-1 list-disc ps-5">
            {complianceIssues.map((issue) => (
              <li key={issue.key}>{t(`settings:legalCompliance.issues.${issue.key}`)}</li>
            ))}
          </ul>
          {complianceIssues.some((issue) => issue.scope === "company") && (
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => router.push("/settings")}>
              {t("settings:legalCompliance.fixSettings")}
            </Button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("invoices:invoiceDetails")}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4 mb-6">
                <div>
                  <p className="text-sm text-(--color-text-secondary)">{t("invoices:fields.issueDate")}</p>
                  <p className="font-medium">{formatDate(invoice.issue_date)}</p>
                </div>
                <div>
                  <p className="text-sm text-(--color-text-secondary)">{t("invoices:fields.dueDate")}</p>
                  <p className="font-medium">{formatDate(invoice.due_date)}</p>
                </div>
              </div>

              <DocumentLinesTable
                lines={invoice.lines}
                variant="priced"
                labels={{
                  description: t("invoices:lines.description"),
                  quantity: t("invoices:lines.quantity"),
                  unitPrice: t("invoices:lines.unitPriceHt"),
                  total: t("invoices:lines.totalTtc"),
                }}
              />

              <div className="mt-4 flex justify-end">
                <div className="w-full sm:w-64 space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-(--color-text-secondary)">{t("invoices:fields.totalHt")}</span>
                    <span>{formatCurrency(invoice.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-(--color-text-secondary)">{t("common:labels.vat")}</span>
                    <span>{formatCurrency(invoice.tax_amount)}</span>
                  </div>
                  <div className="flex justify-between text-base sm:text-lg font-bold border-t pt-2">
                    <span>{t("invoices:fields.totalTtc")}</span>
                    <span>{formatCurrency(invoice.total)}</span>
                  </div>
                  {invoice.stamp_duty > 0 && (
                    <>
                      <div className="flex justify-between text-sm">
                        <span className="text-(--color-text-secondary)">
                          {t("invoices:fields.stampDuty")}
                          {company?.stamp_duty_rate ? ` (${company.stamp_duty_rate}%)` : ""}
                        </span>
                        <span>{formatCurrency(invoice.stamp_duty)}</span>
                      </div>
                      <div className="flex justify-between text-base sm:text-lg font-bold border-t pt-2">
                        <span>{t("invoices:fields.totalWithStamp")}</span>
                        <span>{formatCurrency(invoice.total + invoice.stamp_duty)}</span>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {invoice.notes && (
                <div className="mt-6 p-4 bg-yellow-50 dark:bg-yellow-900/30 rounded-lg">
                  <p className="text-sm font-medium text-yellow-800 dark:text-yellow-200">{t("invoices:fields.notes")}</p>
                  <p className="text-sm text-yellow-700 dark:text-yellow-300">{invoice.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{t("invoices:fields.client")}</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <p className="font-medium text-sm">{invoice.client?.name}</p>
              {invoice.client?.address && (
                <p className="text-sm text-(--color-text-secondary)">{invoice.client.address}</p>
              )}
              {(invoice.client?.postal_code || invoice.client?.city) && (
                <p className="text-sm text-(--color-text-secondary)">
                  {invoice.client.postal_code} {invoice.client.city}
                </p>
              )}
              {invoice.client?.email && (
                <p className="text-sm text-(--color-text-secondary) mt-2">{invoice.client.email}</p>
              )}
              {invoice.client?.phone && (
                <p className="text-sm text-(--color-text-secondary)">{invoice.client.phone}</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{t("invoices:pdfDocument")}</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {company && (
                <PDFViewer type="invoice" document={invoice} company={company} />
              )}
              {company?.fiscal_profile === "FR" && invoice.status !== "DRAFT" && (
                <div className="mt-3">
                  <Button variant="secondary" size="sm" onClick={handleFacturx} isLoading={facturxPending}>
                    <FileCode2 className="h-4 w-4 me-2" />
                    {t("invoices:facturx.download")}
                  </Button>
                  <p className="mt-1 text-xs text-(--color-text-secondary)">{t("invoices:facturx.hint")}</p>
                </div>
              )}
            </CardContent>
          </Card>

          <PaymentsList invoice={invoice} />

          {invoice.recurring_invoice && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Repeat className="h-4 w-4" />
                  {t("invoices:recurring.panelTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-0 space-y-1 text-sm">
                <p className="font-medium">
                  {rhythmLabel(invoice.recurring_invoice.frequency, invoice.recurring_invoice.interval)}
                  {" · "}
                  {invoice.recurring_invoice.auto_issue
                    ? t("invoices:recurring.modeAuto")
                    : t("invoices:recurring.modeDraft")}
                </p>
                <p className="text-(--color-text-secondary)">
                  {invoice.recurring_invoice.status === "ACTIVE" && invoice.recurring_invoice.next_run_date
                    ? t("invoices:recurring.panelNext", { date: formatDate(invoice.recurring_invoice.next_run_date) })
                    : t(`invoices:recurring.status.${invoice.recurring_invoice.status}`)}
                </p>
                {invoice.recurring_invoice.last_error && (
                  <p className="flex items-start gap-1 text-xs text-warning-700 dark:text-warning-300">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <span>{t(`invoices:recurring.lastErrors.${invoice.recurring_invoice.last_error}`)}</span>
                  </p>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-2"
                  onClick={() => router.push("/invoices/recurring")}
                >
                  {t("invoices:recurring.manage")}
                </Button>
              </CardContent>
            </Card>
          )}

          {invoice.integrity_hash && (
            <Card>
              <CardHeader>
                <CardTitle>{t("invoices:documentIntegrity")}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-3">
                  {isIntegrityValid ? (
                    <>
                      <div className="p-2 bg-green-100 dark:bg-green-900/30 rounded-full">
                        <ShieldCheck className="h-5 w-5 text-green-600" />
                      </div>
                      <div>
                        <p className="font-medium text-green-700 dark:text-green-300">{t("invoices:integrityValid")}</p>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                          {t("invoices:signatureValid")}
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="p-2 bg-red-100 dark:bg-red-900/30 rounded-full">
                        <ShieldAlert className="h-5 w-5 text-red-600" />
                      </div>
                      <div>
                        <p className="font-medium text-red-700 dark:text-red-300">{t("invoices:integrityInvalid")}</p>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                          {t("invoices:documentModified")}
                        </p>
                      </div>
                    </>
                  )}
                </div>
                <p className="mt-3 text-xs text-gray-400 font-mono break-all">
                  Hash: {invoice.integrity_hash.slice(0, 32)}...
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <MarkPaidModal
        invoice={showMarkPaid ? invoice : null}
        onClose={() => setShowMarkPaid(false)}
        onConfirm={handleMarkPaid}
        isLoading={markPaid.isPending}
      />

      {/* Create Credit Note Modal */}
      <CreateCreditNoteModal
        invoice={invoice}
        isOpen={showCreditNoteModal}
        onClose={() => setShowCreditNoteModal(false)}
      />

      <RecurringInvoiceModal
        invoice={invoice}
        isOpen={showRecurringModal}
        onClose={() => setShowRecurringModal(false)}
      />

      {/* Email Dialog */}
      {invoice.client?.email && (
        <EmailDialog
          isOpen={showEmailDialog}
          onClose={() => setShowEmailDialog(false)}
          recipientEmail={invoice.client.email}
          recipientName={invoice.client.name}
          documentType="invoice"
          documentNumber={invoice.invoice_number}
          defaultSubject={getEmailSubject()}
          defaultBody={getEmailBody()}
          companyName={company?.company_name}
        />
      )}
    </div>
  );
}
