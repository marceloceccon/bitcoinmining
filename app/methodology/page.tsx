import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import SeoContent from "@/components/SeoContent";
import { PAGE_UPDATED, SITE_URL, breadcrumbJsonLd, pageMetadata } from "@/lib/site";
import { PROP_MODELS } from "@/lib/twin/props";

export const metadata: Metadata = pageMetadata({
  path: "/methodology",
  title: { absolute: "How the Bitcoin Mining Farm Calculator Works | MineForge" },
  socialTitle: "How the Bitcoin Mining Farm Calculator Works",
  description:
    "How MineForge calculates Bitcoin mining profitability: transformer sizing, climate-derated cooling, itemized CAPEX/OPEX and halving-aware revenue.",
});

const PAGE_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    breadcrumbJsonLd("Methodology", "/methodology"),
    {
      "@type": "TechArticle",
      headline: "How MineForge works: the Bitcoin mining farm calculator's methodology",
      url: `${SITE_URL}/methodology`,
      mainEntityOfPage: `${SITE_URL}/methodology`,
      dateModified: PAGE_UPDATED["/methodology"],
      image: `${SITE_URL}/opengraph-image`,
      inLanguage: "en",
      author: { "@id": `${SITE_URL}/#person` },
      publisher: { "@id": `${SITE_URL}/#org` },
      about: { "@id": `${SITE_URL}/#app` },
      isPartOf: { "@id": `${SITE_URL}/#website` },
    },
  ],
};

const ENDPOINTS = [
  ["POST /api/calculate", "CAPEX, OPEX, cooling and spot revenue for a farm config"],
  ["POST /api/forecast", "Multi-year forecast with price scenarios and the assumptions used"],
  ["GET /api/miners", "The ASIC catalog with specs, prices and their sources"],
  ["GET /api/network", "Live BTC price, hashrate, tip height, fees and hashprice"],
];

export default function MethodologyPage() {
  return (
    <div className="min-h-screen">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(PAGE_JSON_LD) }} />
      <SiteHeader />
      <main className="mx-auto max-w-4xl space-y-10 px-4 py-10">
        <header className="space-y-3">
          <p className="label">Methodology</p>
          <h1 className="text-3xl font-semibold tracking-tight text-fg">How the MineForge Bitcoin mining calculator works</h1>
          <p className="max-w-2xl text-fg-2">
            MineForge is a free planning tool for Bitcoin mining operations, from a single home unit to an industrial
            farm. It models hardware, deployment labor, electrical infrastructure, cooling at your site&apos;s climate,
            solar offset and multi-year cash flow from live network data. Built by Marcelo Ceccon. Every formula is
            documented in{" "}
            <a href="https://github.com/marceloceccon/bitcoinmining/blob/main/ARCHITECTURE.md" className="text-fg underline underline-offset-2">
              ARCHITECTURE.md
            </a>
            .
          </p>
        </header>

        <section className="panel space-y-4 p-6" aria-labelledby="api">
          <h2 id="api" className="text-lg font-semibold text-fg">Free API for developers and AI agents</h2>
          <p className="text-sm text-fg-2">
            The REST API runs the same engine as this site. Market inputs are filled from the live snapshot unless you
            pin them, and every response echoes the assumptions it used.
          </p>
          <dl className="grid gap-2 sm:grid-cols-2">
            {ENDPOINTS.map(([path, desc]) => (
              <div key={path} className="inset p-3">
                <dt className="font-mono text-xs font-semibold text-fg">{path}</dt>
                <dd className="mt-1 text-xs text-muted">{desc}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted">
            60 requests per minute per IP for external callers (best-effort), no API key, CORS enabled. Spec:{" "}
            <code className="font-mono">/openapi.json</code> ·{" "}
            <Link href="/api-docs" className="text-fg underline underline-offset-2">API documentation</Link>
          </p>
        </section>

        <section className="grid gap-6 sm:grid-cols-2">
          <div className="panel p-6">
            <h2 className="mb-2 text-lg font-semibold text-fg">Privacy</h2>
            <p className="text-sm text-fg-2">
              No accounts. No cookies. Anonymous page analytics only. Calculations run in your browser; the only request
              is for live market data, and your farm configuration is never sent or stored.
            </p>
          </div>
          <div className="panel p-6">
            <h2 className="mb-2 text-lg font-semibold text-fg">Open source</h2>
            <p className="text-sm text-fg-2">
              MIT-licensed on{" "}
              <a href="https://github.com/marceloceccon/bitcoinmining" className="text-fg underline underline-offset-2">GitHub</a>.
              Anyone can contribute, fork it, maintain the miner database, or host their own instance.
            </p>
          </div>
        </section>

        <section className="panel space-y-3 p-6 text-sm text-fg-2" aria-labelledby="credits">
          <h2 id="credits" className="text-lg font-semibold text-fg">3D model credits</h2>
          <p>
            Everything the calculator sizes is drawn in code in the{" "}
            <Link href="/farm" className="text-fg underline underline-offset-2">3D farm</Link>: housing, miners, fans,
            dry coolers, transformers and the solar field, each to its published dimensions. A few yard props that the
            calculator neither sizes nor prices are third-party models, shown in the detailed Site view only:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {PROP_MODELS.map((model) => (
              <li key={model.id}>
                {model.name}:{" "}
                <a href={model.source} className="text-fg underline underline-offset-2">
                  <span className="font-mono">{model.asset}</span>
                </a>{" "}
                from {model.author}&apos;s {model.collection}, licensed{" "}
                <a href={model.licenseUrl} className="text-fg underline underline-offset-2">{model.license}</a>.
              </li>
            ))}
          </ul>
          <p>
            Changes: the files are the glTF conversions in{" "}
            <a href="https://huggingface.co/datasets/codepawl/simready-glb" className="text-fg underline underline-offset-2">codepawl/simready-glb</a>{" "}
            (also CC BY 4.0), which removed duplicate geometry and reduced the texture size. Here the textures were
            resized again, to 512 px, and the physics data removed. Where each file came from is recorded in{" "}
            <a href="https://github.com/marceloceccon/bitcoinmining/blob/main/data/twinProps.json" className="text-fg underline underline-offset-2">
              data/twinProps.json
            </a>
            .
          </p>
        </section>

        <section className="note-warn space-y-2 rounded p-6 text-sm text-fg-2">
          <h2 className="text-lg font-semibold text-fg">Disclaimer</h2>
          <p>
            Provided as-is for informational and educational purposes. All figures are estimates, not financial,
            investment or engineering advice. Prices, availability, difficulty and electricity costs change constantly:
            verify with real supplier quotes and a licensed electrician before committing capital.
          </p>
        </section>

        <SeoContent />
      </main>
      <SiteFooter />
    </div>
  );
}
