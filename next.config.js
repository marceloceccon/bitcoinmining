/** @type {import('next').NextConfig} */
const { execSync } = require('child_process');

/**
 * Commit shown in the footer. Resolved once, in the main build process, and
 * exported through process.env so Next's build workers (which re-load this file)
 * inherit the same value. Otherwise a worker whose git call fails renders "dev"
 * on the server while the client bundle has the real hash: a hydration error.
 */
function getGitInfo() {
  if (process.env.NEXT_PUBLIC_COMMIT_HASH && process.env.NEXT_PUBLIC_COMMIT_DATE) {
    return { hash: process.env.NEXT_PUBLIC_COMMIT_HASH, date: process.env.NEXT_PUBLIC_COMMIT_DATE };
  }
  const run = (cmd) => execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  try {
    return { hash: run('git rev-parse --short HEAD'), date: run('git log -1 --format=%cd --date=short') };
  } catch {
    // Vercel builds may not have git metadata, but expose the commit SHA.
    const sha = process.env.VERCEL_GIT_COMMIT_SHA;
    return { hash: sha ? sha.slice(0, 7) : 'dev', date: new Date().toISOString().split('T')[0] };
  }
}

const { hash, date } = getGitInfo();
process.env.NEXT_PUBLIC_COMMIT_HASH = hash;
process.env.NEXT_PUBLIC_COMMIT_DATE = date;

const nextConfig = {
  output: 'standalone', // Required for Docker deployment
  poweredByHeader: false, // no X-Powered-By: Next.js on every response
  outputFileTracingRoot: __dirname, // single-package repo; don't let a stray parent lockfile move the root
  // The MCP methodology resource reads ARCHITECTURE.md at runtime
  outputFileTracingIncludes: { '/api/mcp': ['./ARCHITECTURE.md'] },
  experimental: {
    serverActions: {
      bodySizeLimit: '2mb',
    },
  },
  env: {
    NEXT_PUBLIC_COMMIT_HASH: hash,
    NEXT_PUBLIC_COMMIT_DATE: date,
  },
  // www is canonical (lib/site.ts). The apex is proxied to the same Worker, so redirect it here
  // rather than serve a duplicate of every page.
  // Two rules, not one `/:path*`: OpenNext leaves an empty `:path*` unsubstituted, so the apex root
  // would redirect to a literal "/:path*".
  // The host value must be anchored: OpenNext tests it as an unanchored regex (Next anchors it), so a
  // bare "bitcoinminingfarmcalculator.com" also matched www and redirected www to itself in a loop.
  async redirects() {
    const apex = [{ type: 'host', value: '^bitcoinminingfarmcalculator\\.com$' }];
    const www = 'https://www.bitcoinminingfarmcalculator.com';
    return [
      { source: '/', has: apex, destination: `${www}/`, permanent: true },
      { source: '/:path+', has: apex, destination: `${www}/:path+`, permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // The app uses none of these (the site picker is a map click, not device location).
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()' },
        ],
      },
      // Machine-readable endpoints: crawlable for agents, kept out of search results.
      { source: '/api/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex' }] },
      { source: '/openapi.json', headers: [{ key: 'X-Robots-Tag', value: 'noindex' }] },
      // The 3D farm's yard props keep their URLs between builds: a day in the cache (public/_headers says the same for Workers).
      { source: '/twin/props/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] },
    ];
  },
};

module.exports = nextConfig;
