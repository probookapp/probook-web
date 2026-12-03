import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import { documentAmountInWords } from "./amount-in-words";
import type { IssuedInvoiceData } from "@/lib/platform-invoices-types";

/**
 * Probook's invoice to one of its customers, drawn only from the snapshot
 * frozen when it was issued (lib/platform-invoices.ts): today's settings,
 * prices or names never change an issued invoice. Always in French, the
 * language of the invoices Probook issues.
 */

const styles = StyleSheet.create({
  page: { paddingTop: 36, paddingHorizontal: 40, paddingBottom: 48, fontSize: 9.5, fontFamily: "Helvetica", lineHeight: 1.4, color: "#1f1d1a" },
  header: { flexDirection: "row", justifyContent: "space-between", marginBottom: 20 },
  seller: { width: "55%" },
  sellerName: { fontSize: 13, fontWeight: "bold", marginBottom: 2 },
  muted: { color: "#635e56" },
  titleBox: { width: "40%", alignItems: "flex-end" },
  title: { fontSize: 16, fontWeight: "bold", marginBottom: 4 },
  parties: { flexDirection: "row", justifyContent: "space-between", marginBottom: 18 },
  box: { width: "48%", borderWidth: 1, borderColor: "#d1ccc4", borderRadius: 4, padding: 8 },
  boxTitle: { fontSize: 8, color: "#635e56", textTransform: "uppercase", marginBottom: 4 },
  strong: { fontWeight: "bold" },
  table: { borderWidth: 1, borderColor: "#d1ccc4", borderRadius: 4, marginBottom: 12 },
  row: { flexDirection: "row", paddingVertical: 5, paddingHorizontal: 8 },
  headRow: { backgroundColor: "#f2f0ed" },
  cellDesc: { width: "70%" },
  cellAmount: { width: "30%", textAlign: "right" },
  totals: { alignSelf: "flex-end", width: "50%", marginBottom: 12 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  grand: { borderTopWidth: 1, borderTopColor: "#1f1d1a", marginTop: 4, paddingTop: 4, fontWeight: "bold", fontSize: 11 },
  words: { marginBottom: 10 },
  footer: { position: "absolute", bottom: 20, left: 40, right: 40, fontSize: 7.5, color: "#635e56", textAlign: "center" },
});

// French grouping uses a narrow no-break space Helvetica does not have (it
// printed "16/000,00"): plain spaces instead.
const money = (minor: number, currency: string) =>
  `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(minor / 100)
    .replace(/[\u202f\u00a0]/g, " ")} ${currency}`;

const day = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(iso)) : "";

const METHODS: Record<string, string> = { cash: "Espèces", bank_transfer: "Virement bancaire", online: "Paiement en ligne" };
const CYCLES: Record<string, string> = { monthly: "mensuel", yearly: "annuel" };

/** The buyer's identifiers for its own fiscal regime. */
function buyerIds(b: IssuedInvoiceData["buyer"]): string[] {
  const fr = b.fiscalProfile === "FR";
  const pairs: [string, string | null][] = fr
    ? [["SIRET", b.siret], ["N° TVA", b.vatNumber]]
    : [["NIF", b.siret], ["RC", b.vatNumber], ["NIS", b.nis], ["Art.", b.art]];
  return pairs.filter(([, v]) => v && v.trim()).map(([k, v]) => `${k} : ${v}`);
}

export function SubscriptionInvoicePDF({ data }: { data: IssuedInvoiceData }) {
  // An avoir is drawn from the snapshot of the invoice it cancels.
  const credit = data.kind === "credit_note";
  const s = data.seller;
  const b = data.buyer;
  const l = data.line;
  const words = documentAmountInWords(data.totalToPay / 100, data.currency, "fr", true);
  const sellerIds = [
    ["NIF", s.nif],
    ["RC", s.rc],
    ["NIS", s.nis],
    ["Art.", s.art],
  ].filter(([, v]) => v && String(v).trim());
  return (
    <Document title={`${credit ? "Avoir" : "Facture"} ${data.legalNumber}`}>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View style={styles.seller}>
            <Text style={styles.sellerName}>{s.companyName}</Text>
            {(s.legalForm || s.capital) && (
              <Text style={styles.muted}>
                {[s.legalForm, s.capital ? `au capital de ${s.capital}` : null].filter(Boolean).join(" ")}
              </Text>
            )}
            <Text>{s.address}</Text>
            <Text>{[s.postalCode, s.city, s.country].filter(Boolean).join(" ")}</Text>
            {(s.phone || s.email) && <Text style={styles.muted}>{[s.phone, s.email].filter(Boolean).join(" · ")}</Text>}
            <Text style={styles.muted}>{sellerIds.map(([k, v]) => `${k} : ${v}`).join("  ·  ")}</Text>
          </View>
          <View style={styles.titleBox}>
            <Text style={styles.title}>{credit ? "AVOIR" : "FACTURE"}</Text>
            <Text style={styles.strong}>N° {data.legalNumber}</Text>
            <Text>Date : {day(data.issuedAt)}</Text>
            {credit && data.cancels && (
              <Text style={styles.muted}>
                Annule la facture n° {data.cancels.legalNumber} du {day(data.cancels.issuedAt)}
              </Text>
            )}
          </View>
        </View>

        <View style={styles.parties}>
          <View style={styles.box}>
            <Text style={styles.boxTitle}>Client</Text>
            <Text style={styles.strong}>{[b.name, b.legalForm].filter(Boolean).join(" ")}</Text>
            {b.address && <Text>{b.address}</Text>}
            {(b.postalCode || b.city || b.country) && <Text>{[b.postalCode, b.city, b.country].filter(Boolean).join(" ")}</Text>}
            {buyerIds(b).map((id) => (
              <Text key={id} style={styles.muted}>{id}</Text>
            ))}
          </View>
          <View style={styles.box}>
            <Text style={styles.boxTitle}>Règlement</Text>
            <Text>Mode : {data.paymentMethod ? METHODS[data.paymentMethod] ?? data.paymentMethod : "-"}</Text>
            <Text>Payée le : {day(data.paidAt) || "-"}</Text>
            {s.rib && <Text style={styles.muted}>RIB : {s.rib}{s.bankName ? ` (${s.bankName})` : ""}</Text>}
          </View>
        </View>

        <View style={styles.table}>
          <View style={[styles.row, styles.headRow]}>
            <Text style={[styles.cellDesc, styles.strong]}>Désignation</Text>
            <Text style={[styles.cellAmount, styles.strong]}>Montant</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.cellDesc}>
              Abonnement Probook {l.planName}, {CYCLES[l.billingCycle] ?? l.billingCycle}
              {"\n"}
              <Text style={styles.muted}>Période du {day(l.periodStart)} au {day(l.periodEnd)}</Text>
            </Text>
            <Text style={styles.cellAmount}>{money(l.gross, data.currency)}</Text>
          </View>
          {l.discount > 0 && (
            <View style={styles.row}>
              <Text style={styles.cellDesc}>Remise{l.couponCode ? ` (coupon ${l.couponCode})` : ""}</Text>
              <Text style={styles.cellAmount}>-{money(l.discount, data.currency)}</Text>
            </View>
          )}
        </View>

        <View style={styles.totals}>
          <View style={styles.totalRow}>
            <Text>Total HT</Text>
            <Text>{money(data.ht, data.currency)}</Text>
          </View>
          <View style={styles.totalRow}>
            <Text>{data.vatExempt ? "TVA" : `TVA ${data.vatRate} %`}</Text>
            <Text>{money(data.vat, data.currency)}</Text>
          </View>
          <View style={styles.totalRow}>
            <Text>Total TTC</Text>
            <Text>{money(data.ttc, data.currency)}</Text>
          </View>
          {data.stampDuty > 0 && (
            <View style={styles.totalRow}>
              <Text>Droit de timbre</Text>
              <Text>{money(data.stampDuty, data.currency)}</Text>
            </View>
          )}
          <View style={[styles.totalRow, styles.grand]}>
            <Text>{credit ? "Net à rembourser" : "Net à payer"}</Text>
            <Text>{money(data.totalToPay, data.currency)}</Text>
          </View>
        </View>

        {words && (
          <Text style={styles.words}>
            {credit ? "Arrêté le présent avoir" : "Arrêtée la présente facture"} à la somme de :{" "}
            <Text style={styles.strong}>{words.text}</Text>
          </Text>
        )}
        {credit && data.reason && <Text style={styles.muted}>Motif : {data.reason}</Text>}
        {data.vatExempt && data.vatExemptionMention && <Text style={styles.muted}>{data.vatExemptionMention}</Text>}

        <Text style={styles.footer} fixed>
          {[s.companyName, s.address, data.footerNote].filter(Boolean).join(" · ")}
        </Text>
      </Page>
    </Document>
  );
}
