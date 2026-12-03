# MM WORLD Survival and PvP Design

## Intent
Add a Minecraft-inspired survival HUD and player-versus-player contact combat to MM WORLD. Each character has its own maximum health (0–100), the shop previews that health, and hunger/health are visible at the bottom of the game screen.

## Goals
- Show health and hunger bars from 0 to 100 at the bottom of the game screen.
- Give every existing character a distinct base maximum health and show it in the character shop.
- Let a player tap Attack to hit the nearest eligible player in range.
- Let players consume a limited food supply to restore hunger.
- Keep health, hunger, damage, cooldowns, death and respawn authoritative in PostgreSQL.
- Prevent attacks in safe zones and validate range, room, activity, ownership and cooldown on the server.
- Preserve guest gameplay; Google-only bank restrictions remain unchanged.

## Non-goals
- No weapon or inventory system beyond a simple starter food counter.
- No character model or map redesign.
- No client-side authority over health, hunger, damage, player identity or respawn.
- No changes to coin transfers or progression rewards.

## Character base health
All values are on the requested 0–100 scale:
- hero 100
- robot 95
- knight 100
- wizard 70
- pirate 85
- astronaut 80
- zombie 95
- princess 75

Damage is a fixed 10 health per successful hit to keep the first PvP iteration understandable. Health maximum varies by equipped character.

## Gameplay rules (implementation defaults)
- Hunger starts at 100; each food serving restores 25, with 5 starter servings.
- Hunger decreases by 1 per 60 seconds of active survival polling; elapsed time is capped to avoid offline depletion.
- Natural health regeneration adds 1 point per 5 seconds while hunger is at least 80; no regeneration below that threshold.
- Attack range is 120 world units; successful attacks have a 1.2-second server cooldown.
- The initial spawn area (center 2500,2500; radius 190) and village guard area (center 3470.833333,3383.333333; radius 180) are safe zones.
- A player at zero health is unavailable for 8 seconds, then respawns at the initial spawn with full health and hunger.

## Architecture
- PostgreSQL private-schema state table and SECURITY DEFINER internal RPCs, exposed only through authenticated public wrappers with explicit EXECUTE grants.
- The database derives identity from auth.uid(), reads both players' canonical world_players positions, and calculates damage/cooldowns/death/respawn itself.
- Browser code only renders returned state, requests food consumption, and requests an attack against the nearest visible candidate; it never submits damage or health values.
- The character shop reads a single shared character-stat catalog in the browser; the server repeats the canonical health mapping.

## Security
- No service-role key or secret in browser code.
- No direct client INSERT/UPDATE/DELETE access to survival state.
- Safe-zone, range, active-player, same-room, self-target and cooldown checks run inside the database transaction.
- Lock player rows and survival rows in deterministic order.
- Public RPC wrappers are not executable by anon/PUBLIC; authenticated Supabase guest sessions remain supported.
- Existing bank functions continue to reject anonymous users.

## Approaches considered
1. Client-authoritative bars and damage: rejected because clients can spoof health and hits.
2. Server-authoritative PostgreSQL RPCs: selected because current game already validates movement, character ownership, economy and progression in PostgreSQL.
3. Realtime event-only combat: rejected as authoritative state can be forged by clients; Realtime may be used only for presentation later.

## Files
- `online/survival-config.js`: browser-side character health catalog and display helpers.
- `online/multiplayer.js`: thin authenticated RPC methods and guest-compatible player ID lookup.
- `online-test/index.html`: bottom HUD, shop health charts, attack/eat controls and polling.
- `supabase/migrations/20261203090000_add_mm_world_survival_and_combat.sql`: private state and server-authoritative RPCs.
- `tests/survival-config.test.mjs`: pure catalog and clamping tests.
