# Hardware catalogs

`data/*.json` is the **single source** for the engine, the REST API, MCP and the UI (loaded through `lib/catalog.ts`). Edit the JSON here, never a copy.

| File | Contents |
|---|---|
| `miners.json` | SHA-256 ASIC miners (schema v2, below) |
| `dryCoolers.json` | Dry coolers for hydro/immersion loops (kW at 35 °C, cost, deploy hours) |
| `airFans.json` | Exhaust fans for air-cooled farms (airflow, power, cost) |
| `updates.json` | When each catalog was last refreshed, plus a one-line note |
| `minerDimensions.json` | Physical size of every miner in `miners.json`, for the 3D twin only (below) |
| `siteEquipment.json` | Container, 42U rack, transformer and PV module envelopes, for the 3D twin only |

## Miner fields (schema v2)

Every row carries the original fields (`id`, `name`, `manufacturer`, `algorithm`, `hash_rate_ths`, `power_watts`, `price_usd`, `efficiency_jth`, `release_year`, `watercooled`, `degradation_*`) plus:

| Field | Values | Meaning |
|---|---|---|
| `cooling` | `air` · `hydro` · `immersion` | `watercooled` must equal `cooling !== "air"` |
| `status` | `current` · `legacy` · `announced` | `announced` = not yet shipping: hidden in the UI by default, never used by presets |
| `segment` | `industrial` · `home` | Home units: Bitaxe, NerdQAxe, Avalon Nano/Mini/Q … |
| `price_basis` | `new` · `used` · `index` | How `price_usd` was obtained |
| `price_as_of` | ISO date | When the price was observed |
| `price_source` | URL or index band | Where the price came from |
| `spec_source` | URL | Manufacturer/spec page for the TH/s and W figures |

`tests/data.miners.test.ts` enforces all fields, `|W ÷ TH/s − J/TH| ÷ J/TH < 3 %`, unique URL-safe ids, and that presets never use `announced` units. Prices older than 120 days only print a warning, so the data ages visibly without breaking CI.

## How to refresh prices (quarterly)

1. **Current units** — take the manufacturer shop price (shop.bitmain.com, shop.whatsminer.com, shop.canaan.io, bitdeer.com) or a reputable reseller's new price → `price_basis: "new"`. Price the hash-rate bin you can actually buy; note futures/batch terms in `notes`.
2. **Legacy units** — use the Luxor ASIC price index (via theblock.co or hashrateindex.com): the $/TH of the unit's efficiency band × TH/s → `price_basis: "index"`, and write the band and date in `price_source`. If a band looks anomalous (e.g. cheaper than a less efficient band), don't use it: interpolate or use reseller quotes, and say so in `price_source`. Units outside the index bands → used-market listings, `price_basis: "used"`.
3. **Don't** scrape asicminervalue.com (its terms forbid scraping and business use). The Hashrate Index API needs a paid plan.
4. Re-verify specs against `spec_source`; keep existing ids (external API consumers may use any of them). Only remove a row when it's wrong (e.g. not a SHA-256 miner).
5. Set every touched row's `price_as_of`, update `updates.json` (`lastUpdated` + a note), and run `pnpm test` — including `tests/presets.test.ts`, which checks that every preset is still profitable at $0.05/kWh at the snapshot market. Re-capture golden fixtures (`pnpm test:golden:update`) and explain the deltas in the PR.


## Physical dimensions (3D twin)

`minerDimensions.json` and `siteEquipment.json` feed the to-scale model in `lib/twin/` and nothing else: no price, yield or sizing figure reads them (ARCHITECTURE.md, section 23).

One row per miner id, in millimetres, `length_mm` along the airflow:

| Field | Meaning |
|---|---|
| `basis` | `spec`: the maker's own manual, datasheet or product page for this model · `reseller`: a third-party listing for this exact model · `family`: the maker's document for a sibling in the same series (`borrowed_from`) · `estimate`: nothing published, borrowed from the reference model of its class |
| `source`, `document` | Where the figure was read |
| `as_of` | When it was read |
| `coolant_lpm` | Coolant flow per unit the maker asks for, litres per minute `[min, max]` (liquid-cooled units, where published) |
| `height_basis` | Set when only the board outline is published and the height is an estimate (open-frame home miners) |

At 2026-12-26: 74 rows are `spec`, 4 `family`, 2 `reseller` and 10 `estimate`. The twin lists every borrowed size among its findings. `tests/twin.data.test.ts` checks that every catalog miner has a row, every row has a source, and no source is a site whose terms forbid reuse.

`siteEquipment.json` holds the 20 ft container (ISO 668, inside and outside), the 42U rack (EIA-310), one transformer envelope for each rating the engine can select, and a 400 W PV module, each with its source document.

To add a miner: add its row to `miners.json`, then a row here from the maker's document. Without one the twin borrows the reference model of its cooling class and says so.
