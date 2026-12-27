# Hardware catalogs

`data/*.json` is the **single source** for the engine, the REST API, MCP and the UI (loaded through `lib/catalog.ts`). Edit the JSON here, never a copy.

| File | Contents |
|---|---|
| `miners.json` | SHA-256 ASIC miners (schema v2, below) |
| `dryCoolers.json` | Dry coolers for hydro/immersion loops (kW at 35 °C, cost, deploy hours) |
| `airFans.json` | Exhaust fans for air-cooled farms (airflow, power, cost) |
| `updates.json` | When each catalog was last refreshed, plus a one-line note |
| `minerDimensions.json` | Physical size of every miner in `miners.json`: the 3D twin draws to it and the engine counts shelving from it (below) |
| `siteEquipment.json` | Container, shelving bay, transformer and PV module envelopes. The 3D twin draws them; the engine counts rack units from the shelving bay |
| `twinProps.json` | The three third-party 3D models the twin's detailed look uses as yard props: author, licence, source and what was changed (below). No calculation reads it |

## Miner fields (schema v2)

Every row carries the original fields (`id`, `name`, `manufacturer`, `algorithm`, `hash_rate_ths`, `power_watts`, `price_usd`, `efficiency_jth`, `release_year`, `watercooled`, `degradation_*`) plus the fields below. The three `degradation_*` fields are deprecated: every row carries the same unsourced 2, 5 and 8, and no calculation reads them. Do not treat them as data or refresh them; new rows copy the same values until the fields are removed from the API.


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


## Dry coolers

The table has no maker's sheet on file. One value in it is derived, not copied:

- `D4-267-6X800` → `air_flow_m3h: 130154`. The row listed 13,054 m³/h, a tenth of its six-fan siblings (124,786 and 119,924). In this series the lowest-capacity coil of every fan count moves the same air per fan: 21,693 m³/h in the 4-fan unit, 21,692 in the 8-fan, 21,694 in the 10-fan and 21,693 in the 12-fan. Six fans at that rate is 130,150 to 130,163 m³/h, and 130,154 is the figure in that range that loses one digit to become 13,054. Replace it with the maker's number when a sheet turns up.

`tests/cooling.test.ts` keeps every D4 row between 19,000 and 22,000 m³/h per fan, so a slipped digit in this column fails the suite.

## Physical dimensions (3D twin)

`minerDimensions.json` and `siteEquipment.json` feed the to-scale model in `lib/twin/` (ARCHITECTURE.md, section 23). One engine figure reads them too: the number of rack units, which follows from each miner's width and height and the size of the shelving bay (ARCHITECTURE.md, section 3). A wrong width or height in a row therefore moves rack cost and rack labor for that model, and nothing else.

One row per miner id, in millimetres, `length_mm` along the airflow:

| Field | Meaning |
|---|---|
| `basis` | `spec`: the maker's own manual, datasheet or product page for this model · `reseller`: a third-party listing for this exact model · `family`: the maker's document for a sibling in the same series (`borrowed_from`) · `estimate`: nothing published, borrowed from the reference model of its class |
| `source`, `document` | Where the figure was read |
| `as_of` | When it was read |
| `coolant_lpm` | Coolant flow per unit the maker asks for, litres per minute `[min, max]` (liquid-cooled units, where published) |
| `height_basis` | Set when only the board outline is published and the height is an estimate (open-frame home miners) |

At 2026-12-26: 74 rows are `spec`, 4 `family`, 2 `reseller` and 10 `estimate`. The twin lists every borrowed size among its findings. `tests/twin.data.test.ts` checks that every catalog miner has a row, every row has a source, and no source is a site whose terms forbid reuse.

`siteEquipment.json` holds the 20 ft container (ISO 668, inside and outside), one bay of long-span shelving (2400 × 2000 × 600 mm, standard sizes from a maker's page), one transformer envelope for each rating the engine can select, and a 400 W PV module, each with its source document. The shelving bay is the engine's rack unit: `lib/racking.ts` counts how many miners of each size it holds, so changing its size changes rack cost and rack labor.

To add a miner: add its row to `miners.json`, then a row here from the maker's document. Without one the twin borrows the reference model of its cooling class and says so.

## Third-party 3D models (3D twin)

Everything the calculator sizes is drawn from geometry built in code. Three yard props are not: a pallet, a plywood crate and a steel guard rail from NVIDIA's SimReady assets, licensed CC BY 4.0. Their files are in `public/twin/props/` and `twinProps.json` holds one row for each:

- `asset`, `name`, `author`, `collection`, `license`, `license_url`: what the credit on the methodology page is built from. The page reads this file, so a row without them cannot ship uncredited.
- `source`: the asset's folder in NVIDIA's dataset, which carries its own licence file. `converted_copy`: the glTF conversion the file here was made from.
- `changes`: what was done to the file (CC BY asks that changes are stated), by the conversion and then here. At present: converted from USD to glTF with duplicate geometry removed and textures reduced; then textures resized from 1024 to 512 px and re-encoded, and physics data removed.
- `bounds_m`, `triangles`: the model's size and weight, checked against the file by `tests/twin.props.test.ts`, which also requires each file to be one self-contained glTF with no required extension and no reference to another file.

To add a prop: check the asset's own licence file, keep the file small (the three together are 0.7 MB, and the whole scene without them is under 100,000 triangles for most farms), add its row, and place it in `lib/twin/props.ts`. A prop is set dressing: it must not enter the layout or any finding.
