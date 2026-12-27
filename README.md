# MineForge · Bitcoin Mining Farm Calculator

**Plan a Bitcoin mining farm down to the transformer and the last fan.** Pick a site and your hardware; MineForge sizes the power and cooling for that site's real climate, itemizes CAPEX and OPEX, and forecasts cash flow from live network data. The same tested engine runs in the browser, behind a free REST API, and as an **MCP server your AI agent can call**.

**Live:** [bitcoinminingfarmcalculator.com](https://www.bitcoinminingfarmcalculator.com) · **For agents:** [/mcp](https://www.bitcoinminingfarmcalculator.com/mcp) · **Methodology:** [ARCHITECTURE.md](ARCHITECTURE.md)

![Presets morph the live farm schematic; a pin in West Texas vs northern Norway changes the dry-cooler count; Projections compares the break-even BTC price with today's price](docs/media/demo.gif)

<sub>[MP4](docs/media/demo.mp4) · [WebM](docs/media/demo.webm)</sub>

## What the engine does that other calculators don't

- **Thermal sizing for a real site.** Drop a pin and MineForge pulls a year of ERA5 reanalysis (Open-Meteo): design max temperature and humidity derate dry coolers (−3 %/°C above the 35 °C rating) and set exhaust airflow, then auto-size fans or dry coolers and price them into CAPEX. Hashrate Index, Braiins, WhatToMine, NiceHash and ASIC Miner Value don't do this.
- **Electrical sizing.** Miner count and parasitic load set kW, amps and transformer kVA (single- to three-phase tiers), cabling and breakers.
- **Itemized economics.** 12 CAPEX lines (miners, transformer, racks or containers, cooling, labor, import taxes …) and an itemized OPEX that the forecast reuses.
- **Live-network forecasts.** Revenue is your share of the live network hashrate × (block subsidy + transaction fees); halvings come from block height; network growth defaults to the trailing 12-month trend; the BTC price follows a scenario you choose (flat, ±% per year, or a target) — no Stock-to-Flow.
- **The farm in 3D, to scale.** The hero and the [/farm](https://www.bitcoinminingfarmcalculator.com/farm) route draw the configured farm from maker dimensions: miners on their shelves, containers or racks, fans, dry coolers, transformers. Air and coolant move at the engine's own flow figures, a thermal view shows the design-day temperatures, the sun follows the site's latitude, and the forecast plays through the next halving. Where real sizes disagree with a rule of thumb (250 units in a container, 50 in a rack), it says so. On a wide screen with a graphics card the full-screen view is drawn in detail: containers that open, shelving, transformers, fans and coolers, each a model built in code on the same sourced size.
- **One tested engine, three surfaces.** Pure TypeScript, run in the browser (no calculation requests), by `/api/*`, and by MCP. Golden fixtures pin every number; any change that moves one is explained.
- **Documented.** [ARCHITECTURE.md](ARCHITECTURE.md) gives every formula and its accuracy; [data/README.md](data/README.md) gives every price its source.

## Use it from your AI agent (MCP)

```bash
claude mcp add --transport http mineforge https://www.bitcoinminingfarmcalculator.com/api/mcp
```

Then ask: *"Plan a 1 MW air-cooled farm in Asunción, Paraguay at $0.04/kWh."* Setup for claude.ai, Claude Desktop, Cursor and VS Code is on [/mcp](https://www.bitcoinminingfarmcalculator.com/mcp).

| Tool | What it returns |
|---|---|
| `get_network_stats` | Live market snapshot, hashprice (incl. fees), next halving, trailing hashrate growth |
| `list_miners` / `get_miner` | The ASIC catalog with specs, prices and their sources |
| `compare_miners` | Revenue, power cost and profit per day at your $/kWh; break-even $/kWh, $/TH, payback |
| `calculate_farm` | Power, transformer, cooling for the site, itemized CAPEX/OPEX, spot profit |
| `forecast_farm` | Payback, IRR, NPV, break-even BTC price and yearly cash flow for a price scenario |
| `size_cooling` | Design temperature, derating, recommended dry coolers or fans with CAPEX |

Stateless Streamable HTTP, read-only, no key. Every result echoes the market snapshot and assumptions it used.

## REST API

| Endpoint | Method | Description |
|---|---|---|
| `/api/calculate` | POST | CAPEX, OPEX, cooling and spot revenue for a farm config (`market` overrides optional) |
| `/api/forecast` | POST | Multi-year forecast with price scenarios; echoes its assumptions |
| `/api/miners` | GET | ASIC catalog with price provenance |
| `/api/dry-coolers`, `/api/air-fans` | GET | Cooling catalogs |
| `/api/network` | GET | Live BTC price, hashrate, tip height, fees, hashprice, next halving |
| `/api/updates` | GET | When each catalog was last refreshed |

Interactive reference: [/api-docs](https://www.bitcoinminingfarmcalculator.com/api-docs) · OpenAPI: [/openapi.json](https://www.bitcoinminingfarmcalculator.com/openapi.json). Rate limit: 60 requests/minute per IP for external callers (best-effort, per serverless instance); the site's own UI gets 600/minute.

## Data

90 SHA-256 miners (current Bitmain, MicroBT, Canaan and Bitdeer units, home miners such as Bitaxe and Avalon Q, and repriced legacy units). Each row records `price_basis` (new, used or index), `price_as_of`, `price_source` and `spec_source`. Prices are refreshed quarterly; see [data/README.md](data/README.md).

## Development

Prerequisites: Node.js 22+ and pnpm (`corepack enable pnpm`; the version is pinned in `package.json`).

```bash
git clone https://github.com/marceloceccon/bitcoinmining.git
cd bitcoinmining
pnpm install
pnpm dev                     # http://localhost:3000

pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm test:e2e                # Playwright: light, dark, reduced-motion and mobile, incl. axe
pnpm test:golden:update      # re-capture golden fixtures after an intended engine change
```

No database or environment variables are required. See [tests/README.md](tests/README.md) for what each suite covers and [CONTRIBUTING.md](CONTRIBUTING.md) to contribute.

### Deploying to Cloudflare

Vercel is the primary target and needs no setup. The app also runs on Cloudflare Workers through [OpenNext](https://opennext.js.org/cloudflare) (`wrangler.jsonc`, `open-next.config.ts`):

```bash
pnpm cf:build                # next build, then bundle the worker into .open-next/
pnpm cf:preview              # run that worker locally in workerd
pnpm cf:deploy               # upload it (wrangler login first)
```

`cf:build` / `cf:preview` pass `--dangerouslyUseUnsupportedNextVersion` because Next.js 15 is past the two-year official support window (OpenNext would otherwise refuse the build). A Next 16 upgrade is a follow-up.

In Cloudflare Workers Builds, set the build command to `pnpm cf:build` and the deploy command to `pnpm cf:deploy`. A bare `npx wrangler deploy` doesn't work. Vercel Analytics has no effect on Cloudflare; Cloudflare Web Analytics is added by a beacon in `app/layout.tsx` (the dashboard's auto-install doesn't reach the Worker's HTML).

## Tech stack

Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS (token-based design system), Zustand, Recharts, Leaflet, motion, Vitest, Playwright + axe, `mcp-handler` + `@modelcontextprotocol/server`, `next-openapi-gen`. Deployed on Vercel; also runs on Cloudflare Workers via OpenNext.

## Privacy

No accounts. No cookies. Anonymous page analytics only (Vercel Analytics, Cloudflare Web Analytics; both cookieless). Calculations run in your browser; the UI only fetches the live market snapshot, and your farm configuration is never sent or stored (it's kept in your own browser's local storage, or in a share link you create).

## License

MIT, with one exception: the three 3D models in `public/twin/props/` (a pallet, a crate and a guard rail) are from NVIDIA's SimReady assets and are licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Their source and the changes made to them are in [`data/twinProps.json`](data/twinProps.json).
