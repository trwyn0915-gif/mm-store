# MM WORLD Survival and Combat Implementation Plan

> **For agentic workers:** Native execution in this session. Steps use checkbox syntax.

**Goal:** Add per-character health, hunger, food consumption and secure player combat to MM WORLD.

**Architecture:** Keep authoritative state in a private PostgreSQL table and perform all damage, cooldown, safe-zone and respawn decisions in locked database RPCs. The browser only renders server responses and sends target IDs; the shop uses the same documented 0–100 character health catalog.

**Tech Stack:** Existing vanilla JavaScript modules, Supabase Postgres RPCs, HTML/CSS, Node.js built-in test runner.

**Spec:** `docs/superpowers/specs/2026-12-03-mm-world-survival-combat-design.md`

## Global Constraints
- Health and hunger are always clamped to 0–100.
- Browser code must never submit a health value or damage amount.
- Keep the existing Google-only restriction for coin transfers.
- Support existing Supabase anonymous guest sessions for game play.
- Do not expose survival state through public tables or unrestricted RPCs.
- Do not edit the excluded repository `۲۰۲۶ خدمات MM`.

## Review Focus
- Unauthenticated caller or missing profile: RPC must reject without creating state.
- Guest auth session: survival and player-ID methods must still work.
- Self-target, stale target, cross-room target, out-of-range target: attack must reject.
- Safe-zone target or attacker: attack must reject.
- Concurrent attacks and cooldown spam: row locks and server timestamps must prevent duplicate damage.
- Character switch: current health percentage is preserved against the new maximum.
- Offline gap: hunger drain is capped so reconnecting does not cause a large penalty.

---

### Task 1: Character stat catalog and tests

**Files:**
- Create: `online/survival-config.js`
- Create: `tests/survival-config.test.mjs`

**Interfaces:**
- Export `CHARACTER_SURVIVAL_STATS` with each of the eight character IDs and a `maxHealth` value.
- Export `clampSurvivalValue(value)` returning an integer from 0 to 100.

- [ ] Write tests for all eight exact values and clamping.
- [ ] Run `node --test tests/survival-config.test.mjs` and verify the missing-module failure.
- [ ] Implement the catalog and helper.
- [ ] Run the test and require all assertions to pass.

### Task 2: Database-authoritative survival and combat

**Files:**
- Create: `supabase/migrations/20261203090000_add_mm_world_survival_and_combat.sql`

**Interfaces:**
- `public.mm_get_survival()` returns the caller's health, max health, hunger, food count, death and respawn state.
- `public.mm_eat_food()` consumes one serving and restores 25 hunger.
- `public.mm_attack_player(p_target_user_id uuid)` validates the target and applies fixed 10-point damage.

- [ ] Add SQL assertions/test cases for health mapping, bounds, and rejected attacks.
- [ ] Create private state table with no direct client write grants.
- [ ] Create private SECURITY DEFINER helpers with empty search_path and explicit ownership checks.
- [ ] Create public SECURITY INVOKER wrappers; revoke PUBLIC/anon and grant authenticated only.
- [ ] Verify migration SQL syntax and run Supabase security checks before deployment.

### Task 3: RPC client and guest compatibility

**Files:**
- Modify: `online/multiplayer.js`

**Interfaces:**
- Export methods `loadSurvival()`, `eatFood()`, and `attackPlayer(targetUserId)`.
- `loadPlayerId()` must verify the live session but allow anonymous game identities; bank functions keep using `requireVerifiedCurrentUser()`.

- [ ] Add tests for guest-compatible session guard behavior.
- [ ] Change only player-ID verification to allow guests.
- [ ] Add validated wrappers for the three survival RPCs.
- [ ] Verify no bank method changes its Google-only check.

### Task 4: HUD, food and shop

**Files:**
- Modify: `online-test/index.html`

**Interfaces:**
- Bottom HUD shows health and hunger bars from 0–100.
- Shop cards show each character's max-health chart.
- Attack button targets the nearest visible player within candidate range; the database makes the final range decision.
- Food button calls the server and renders returned state.

- [ ] Add accessible health/food bars and action buttons.
- [ ] Add character charts using `CHARACTER_SURVIVAL_STATS`.
- [ ] Poll survival state while connected and refresh after eat/attack.
- [ ] Show dead/respawn state without allowing actions while dead.
- [ ] Verify mobile and desktop layout, no duplicate IDs, and no console errors.

### Task 5: Integration verification and review

**Files:**
- Modify only if tests reveal defects.

- [ ] Run the Node test suite.
- [ ] Run JavaScript syntax checks on changed modules.
- [ ] Run Supabase security and performance issue checks.
- [ ] Review the final diff for secrets, unsafe grants, client-authoritative values and unrelated edits.
- [ ] Open a pull request; do not claim live gameplay is tested until a two-client test is completed.
