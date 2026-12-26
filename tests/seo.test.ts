import { describe, it, expect } from 'vitest';
import sitemap from '@/app/sitemap';
import { GET as apiDocs } from '@/app/api-docs/route';
import { FAQ, FAQ_JSON_LD } from '@/lib/faq';
import { OG_IMAGE, SITE_URL, pageMetadata } from '@/lib/site';

describe('sitemap', () => {
  it('lists every public page once, with a real (not build-time) lastmod', () => {
    const entries = sitemap();
    expect(entries.map((e) => e.url)).toEqual([
      SITE_URL,
      `${SITE_URL}/methodology`,
      `${SITE_URL}/mcp`,
      `${SITE_URL}/api-docs`,
      `${SITE_URL}/farm`,
    ]);
    for (const e of entries) {
      const d = e.lastModified as Date;
      expect(Number.isNaN(d.getTime())).toBe(false);
      expect(Date.now() - d.getTime()).toBeGreaterThan(0);
    }
  });
});

describe('pageMetadata', () => {
  it('sets canonical, og:url and social titles for the page, not the homepage', () => {
    const m = pageMetadata({ path: '/mcp', socialTitle: 'T', description: 'D' });
    expect(m.alternates?.canonical).toBe('/mcp');
    expect(m.openGraph).toMatchObject({ url: '/mcp', title: 'T', description: 'D' });
    expect(m.twitter).toMatchObject({ title: 'T', description: 'D' });
  });
});

describe('FAQ structured data', () => {
  it('is generated from the visible FAQ, question for question', () => {
    expect(FAQ_JSON_LD.mainEntity.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(
      FAQ.map((f) => [f.question, f.answer]),
    );
  });
});

describe('/api-docs SEO', () => {
  it('has its own Open Graph and Twitter tags (it is a route handler, so the layout metadata never reaches it)', async () => {
    const html = await (await apiDocs()).text();
    expect(html).toContain(`<meta property="og:url" content="${SITE_URL}/api-docs" />`);
    expect(html).toContain(`<meta property="og:image" content="${SITE_URL}/opengraph-image" />`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
  });

  it('declares its canonical and lists every endpoint for no-JS crawlers', async () => {
    const html = await (await apiDocs()).text();
    expect(html).toContain(`<link rel="canonical" href="${SITE_URL}/api-docs" />`);
    for (const ep of ['POST /api/calculate', 'POST /api/forecast', 'GET /api/miners', 'GET /api/network']) {
      expect(html).toContain(ep);
    }
  });
});

describe('apex → www redirect', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nextConfig = require('../next.config.js');
  const hostRules = async () =>
    ((await nextConfig.redirects()) as { has?: { type: string; value: string }[] }[]).flatMap((r) =>
      (r.has ?? []).filter((h) => h.type === 'host'),
    );
  // OpenNext (production on Cloudflare) tests `has.value` unanchored; Next anchors it. Both must agree.
  const openNextMatches = (value: string, host: string) => new RegExp(value).test(host);
  const nextMatches = (value: string, host: string) => new RegExp(`^${value}$`).test(host);

  it('matches only the apex, never www, under both OpenNext and Next semantics', async () => {
    const rules = await hostRules();
    expect(rules.length).toBeGreaterThan(0);
    for (const { value } of rules) {
      for (const matches of [openNextMatches, nextMatches]) {
        expect(matches(value, 'bitcoinminingfarmcalculator.com')).toBe(true);
        expect(matches(value, 'www.bitcoinminingfarmcalculator.com')).toBe(false);
        expect(matches(value, 'bitcoinminingfarmcalculatorXcom')).toBe(false);
      }
    }
  });
});

describe('404 page', () => {
  it('is noindex with its own title, not the homepage metadata', async () => {
    const { metadata } = await import('@/app/not-found');
    expect(metadata.title).toBe('Page not found');
    expect(metadata.robots).toMatchObject({ index: false });
  });
});

describe('social image alt', () => {
  it('is the same text on pages (lib/site.ts) and on the image route', async () => {
    const { alt } = await import('@/app/opengraph-image');
    expect(OG_IMAGE.alt).toBe(alt);
  });
});
