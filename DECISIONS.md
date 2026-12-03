# Design & Implementation Decisions

All minor ambiguities resolved using defaults from `SPEC.md`:

1. **5–6 Player Board Axial Coordinates (`packages/shared/src/board/geometry.ts`)**
   - Uses pointy-top axial coordinates `(q, r)` with `q ∈ [-3, 2]`, `r ∈ [-3, 3]`, `s = -q - r ∈ [-2, 3]`.
   - Produces exact 30 land hexes in row counts `3-4-5-6-5-4-3` (rows `r = -3` to `+3`) and 38 coastal edges around the perimeter.
   - 11 harbors are placed along the clockwise coastal edge ring with alternating steps of 3 and 4 edges (`6×3 + 5×4 = 38`), leaving 2 or 3 empty coastal edges between harbors so no two harbors share a vertex.

2. **5–6 Player Harbor Bag (`packages/shared/src/board/config.ts`)**
   - Configured per SPEC §4.1: 11 harbors = 6 generic `3:1` + 5 resource-specific `2:1` (one per resource), defined as a single constant (`HARBOR_BAG`) in `packages/shared/src/board/config.ts`. (Physical 5–6 player expansions sometimes vary between 5 generic + 6 specific or 6 generic + 5 specific; easy one-line change if desired.)

3. **Special Building Phase (SBP) Auto-Skip & Victory Check (`packages/shared/src/rules/reducer.ts`, `packages/server/src/room.ts`)**
   - An SBP player is auto-skipped after 1.5s only if they have no legal build/buy/playable-dev-card action AND no pending resource claims that could enable one.
   - Win condition is checked only on a player's own normal turn (including immediately at the start of their turn before rolling if they reached ≥ target VP during SBP or via Longest Road).

4. **Manual Resource Claim Lifecycle (`packages/shared/src/rules/reducer.ts`)**
   - Pending claims from dice production are reserved in the bank and can be collected anytime (including out of turn or during SBP) before the next dice roll.
   - At the start of ANY dice roll (including rolling a 7, before the `>7` discard check), any remaining unclaimed cards return to the bank.
   - Toggling `autoCollect` to `true` immediately claims any currently pending claims for that player.

5. **Deterministic Rigged 3D Dice (`packages/client/src/components/dice/DiceTray3D.tsx`)**
   - The server rolls `{rollId, seed, d1, d2}` using `crypto.randomInt`.
   - Each client runs `cannon-es` synchronously for the throw using the shared `seed` (< 2 ms), inspects which local cube faces ended up on top, assigns canvas-generated die face textures (with opposite faces summing to 7) so the settled top faces display `d1` and `d2`, and then plays back the recorded trajectory at 60 fps with zero visual pop.

6. **Assets & Fallbacks (`tools/build-assets.ts`, `packages/client/src/assets/`)**
   - Reference art repo is cloned to `assets-src/` (gitignored).
   - `tools/build-assets.ts` converts usable sprites to hashed WebP files, recolors/generates SVG assets for all 6 player colors and missing 5–6 player items, and emits `packages/client/public/assets/manifest.json`.
   - Procedural vector fallbacks exist for every logical asset in `packages/client/src/assets/fallbacks.ts` so the game still runs cleanly even with an empty `assets-src/`.
