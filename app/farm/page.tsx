import type { Metadata } from "next";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import FarmExperience from "@/components/twin/FarmExperience";
import { PAGE_UPDATED, SITE_URL, breadcrumbJsonLd, pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  path: "/farm",
  title: { absolute: "Bitcoin Mining Farm in 3D, to Scale | MineForge" },
  socialTitle: "A Bitcoin Mining Farm in 3D, to Scale",
  description:
    "Walk your Bitcoin mining farm in 3D: miners, containers, fans, dry coolers and transformers at real size, with airflow, a thermal view and the forecast played through the next halving.",
});

const PAGE_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    breadcrumbJsonLd("Farm in 3D", "/farm"),
    {
      "@type": "WebPage",
      name: "Bitcoin mining farm in 3D, to scale",
      url: `${SITE_URL}/farm`,
      dateModified: PAGE_UPDATED["/farm"],
      inLanguage: "en",
      isPartOf: { "@id": `${SITE_URL}/#website` },
      about: { "@id": `${SITE_URL}/#app` },
    },
  ],
};

export default function FarmPage() {
  return (
    <div className="min-h-screen">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }} />
      <SiteHeader />
      <main>
        <FarmExperience />
      </main>
      <SiteFooter />
    </div>
  );
}
