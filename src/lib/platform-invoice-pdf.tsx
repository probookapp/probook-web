import { renderToBuffer } from "@react-pdf/renderer";
import { SubscriptionInvoicePDF } from "@/features/pdf/SubscriptionInvoicePDF";
import type { IssuedInvoiceData } from "@/lib/platform-invoices-types";

/**
 * The same PDF the business downloads, drawn on the server to travel with the
 * e-mail. From the frozen snapshot only, like every copy of it.
 */
export async function renderPlatformDocument(data: IssuedInvoiceData): Promise<Buffer> {
  return renderToBuffer(<SubscriptionInvoicePDF data={data} />);
}
