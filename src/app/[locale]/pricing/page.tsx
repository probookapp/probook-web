import { generatePageMetadata } from "@/lib/seo";
import type { Metadata } from "next";
import { getPublicPlansForRequest } from "@/lib/public-plans";
import { PricingPage } from "@/components/public/PricingPage";
import { SoftwareApplicationJsonLd } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return generatePageMetadata("pricing", locale, { path: "/pricing" });
}

export default async function Page() {
  // Rendered with the offers in it, not a placeholder the browser fills later.
  const initialPlans = await getPublicPlansForRequest();
  return (
    <>
      <SoftwareApplicationJsonLd />
      <PricingPage initialPlans={initialPlans} />
    </>
  );
}
