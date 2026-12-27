# Lessons

Patterns to keep (and mistakes not to repeat) on this project.

## Verification
- **Chain verification and commit with `&&`, never `;`.** A `pnpm test:e2e; git commit` once committed a failing build. Gate the commit on the checks.
- **Kill the old `next-server` before restarting on the same port.** A stale server against a fresh build serves mismatched chunks (400s, "Application error"). Use `ps aux | grep "[n]ext-server" | awk '{print $2}' | xargs -r kill`, and never `pkill -f "next start"`, which matches the shell running it.
- **Golden fixtures first.** Capture engine output before any engine change, then re-capture inside the commit that moves numbers and explain the delta.
- **Test the stack you ship.** The e2e console-error check, run against `next build && next start`, found what dev mode hid (hydration, error bodies).
- **Count the largest case the code allows, not only the presets.** The four presets' frames looked cheap; a 12,000-miner site with every container open was 1.9 million triangles, and liquid-cooled miners turned out to be drawn behind closed walls (2026-12-27). Before calling a renderer change done, measure it at the draw caps.
- **The canvas's frame-cost attributes are refreshed every twentieth frame.** In a held frame (reduced motion, software rendering) they are stale and look the same for every farm. Read them with frames moving, and take reports until two in a row agree: a single reading caught a frame that also redrew the shadows and doubled the figure (3.7 million for that same site).

## Shell (zsh in this container)
- **`pkill -f`/`grep | kill` can kill your own shell** when the pattern appears in the command line, heredocs included. Put the kill commands in a script file written with the Write tool.
- Don't name a loop variable `path`: zsh ties it to `$PATH` and every later command "isn't found".
- `$VAR` holding a command doesn't word-split in zsh. Use a function or a bash script file.
- **Never symlink `node_modules` into a second checkout and run `pnpm` there.** pnpm re-links the top-level packages relative to the directory it runs in, so the real `node_modules` ended up pointing through the scratch worktree, and broke when that was removed (2026-12-27; repaired with `pnpm install --frozen-lockfile --offline`). To build another commit for comparison, copy the repo or give the worktree its own install.
- `pnpm cf:build` fails here with `EACCES ... .open-next/.build`: Node 24's native `fs.cpSync` can't write to the virtiofs workspace mount. It's not a project bug (Cloudflare CI is fine). To test locally, copy the repo to the scratchpad and build there.

## Next.js
- **On Cloudflare (OpenNext), `next.config.js` `headers()` never reach `public/` files.** Workers serves static assets before the Worker runs. Put asset headers in `public/_headers` as well.
- **Worker Previews need a `previews` block in `wrangler.jsonc`** that repeats the bindings the code reads (here `images`). The Workers Builds Previews base config also needs the build command (`pnpm cf:build`); it doesn't inherit production's.
- **Don't enable Workers Cache on a host-redirecting Worker.** Its cache key excludes the hostname, so the apex's cached redirect would be served to www.
- **OpenNext tests `has` values as unanchored regexes** (`new RegExp(value).test(host)`), while Next anchors them. Always write host matchers as `^host\\.com$`. A bare apex value also matched `www`, and production looped (2026-10-15, rolled back from the Cloudflare dashboard API).
- **Test host-dependent routing with the real `Host` header.** Hitting `127.0.0.1` on `wrangler dev` hid the loop. `scratchpad/cfcheck.sh`-style checks must send both `www` and apex hosts.
- **OpenNext doesn't substitute an empty `:path*` in redirects.** `/` would redirect to a literal `/:path*`. Use separate `/` and `/:path+` rules, and check redirects on `wrangler dev`, not only `next start`.
- `next.config.js` runs once per build worker. Resolve anything environment-derived (git hash) once and export it through `process.env`, or server and client bundles can disagree.
- Server components can't import plain constants from a `"use client"` module (they get a client reference). Keep shared constants in a neutral module (`lib/theme.ts`).
- Anything that must respect `prefers-reduced-motion` in SSR markup belongs in CSS media queries, not in `useReducedMotion()` (null on the server).

## Data and copy
- Re-verify catalog rows against a spec source. Two "Bitcoin miners" were CKB miners, and two models didn't exist.
- Prefer in-stock market prices over list prices when they diverge a lot, and say which one you used in `price_source`.
