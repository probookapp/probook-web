import { generatePageMetadata } from "@/lib/seo";
import type { Metadata } from "next";
import { getPublicPlansForRequest } from "@/lib/public-plans";
import { LandingPage } from "@/components/landing/LandingPage";
import { OrganizationJsonLd, SoftwareApplicationJsonLd } from "@/lib/structured-data";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return generatePageMetadata("home", locale);
}

export default async function Home() {
  // Rendered with the offers in it, not a placeholder the browser fills later.
  const initialPlans = await getPublicPlansForRequest();
  return (
    <>
      <OrganizationJsonLd />
      <SoftwareApplicationJsonLd />
      <LandingPage initialPlans={initialPlans} />
    </>
  );
}
