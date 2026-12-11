import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.0";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js?v=5";

const validConfig =
  SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("YOUR_PROJECT_ID") &&
  SUPABASE_ANON_KEY.length > 20 &&
  !SUPABASE_ANON_KEY.includes("YOUR_SUPABASE");

// One Auth owner per browser tab group. A second MM WORLD tab must not
// create another auto-refresh loop against the same persisted session.
// Keep one Auth client and one refresh loop even if this module is imported
// through more than one URL/version in the same browser document.
const AUTH_RUNTIME_KEY = "__MM_WORLD_SUPABASE_AUTH_RUNTIME_V2__";
const authRuntime = globalThis[AUTH_RUNTIME_KEY] || (globalThis[AUTH_RUNTIME_KEY] = {
  sharedSupabaseClient: null,
  sharedAuthOwner: false,
  sharedAuthOwnerAttempt: null,
  sharedSessionReadPromise: null,
  lastKnownSession: null
});

// All MM WORLD builds use Supabase's standard project storage key.
// This preserves the existing login across deployments and lets Supabase's
// built-in cross-tab lock serialize refreshes for the same browser session.
const projectRef = new URL(SUPABASE_URL).hostname.split(".")[0];
const legacyStorageKey = `sb-${projectRef}-auth-token`;
const mmWorldStorageKey = `mm-world-${projectRef}-auth-token`;

function restoreSharedAuthSession() {
  try {
    if (typeof localStorage === "undefined") return;
    const legacyRaw = localStorage.getItem(legacyStorageKey);
    const isolatedRaw = localStorage.getItem(mmWorldStorageKey);
    if (!isolatedRaw) return;

    const readExpiry = raw => {
      try {
        const session = JSON.parse(raw);
        return Number(session?.expires_at) || 0;
      } catch (_) {
        return 0;
      }
    };

    // The isolated key was introduced in v451 by copying the old session.
    // Restore whichever copy has the newer expiry, then remove the duplicate
    // so two clients cannot rotate the same refresh-token chain independently.
    if (!legacyRaw || readExpiry(isolatedRaw) > readExpiry(legacyRaw)) {
      localStorage.setItem(legacyStorageKey, isolatedRaw);
    }
    localStorage.removeItem(mmWorldStorageKey);
  } catch (error) {
    console.warn("MM WORLD shared auth session restore was unavailable:", error);
  }
}

const AUTH_TAB_LEASE_KEY = legacyStorageKey + "-tab-owner-v1";
const AUTH_TAB_ID = (() => {
  try { return crypto.randomUUID(); }
  catch (_) { return String(Date.now()) + "-" + Math.random().toString(36).slice(2); }
})();
let authLeaseHeartbeat = null;

function acquireAuthStorageLease() {
  try {
    const now = Date.now();
    const current = JSON.parse(localStorage.getItem(AUTH_TAB_LEASE_KEY) || "null");
    if (current?.owner && current.owner !== AUTH_TAB_ID && Number(current.expiresAt) > now) return false;
    localStorage.setItem(AUTH_TAB_LEASE_KEY, JSON.stringify({ owner: AUTH_TAB_ID, expiresAt: now + 120000 }));
    const confirmed = JSON.parse(localStorage.getItem(AUTH_TAB_LEASE_KEY) || "null");
    if (confirmed?.owner !== AUTH_TAB_ID) return false;
    const renew = () => {
      try {
        const latest = JSON.parse(localStorage.getItem(AUTH_TAB_LEASE_KEY) || "null");
        if (latest?.owner !== AUTH_TAB_ID) {
          if (authLeaseHeartbeat !== null) clearInterval(authLeaseHeartbeat);
          authLeaseHeartbeat = null;
          authRuntime.sharedAuthOwner = false;
          authRuntime.sharedSupabaseClient?.auth?.stopAutoRefresh?.();
          console.warn("MM WORLD auth ownership moved to another tab; auto refresh stopped.");
          return;
        }
        localStorage.setItem(AUTH_TAB_LEASE_KEY, JSON.stringify({ owner: AUTH_TAB_ID, expiresAt: Date.now() + 120000 }));
      } catch (error) {
        console.warn("MM WORLD auth lease renewal failed:", error);
      }
    };
    if (authLeaseHeartbeat !== null) clearInterval(authLeaseHeartbeat);
    authLeaseHeartbeat = setInterval(renew, 15000);
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", () => {
        if (authLeaseHeartbeat !== null) clearInterval(authLeaseHeartbeat);
        authLeaseHeartbeat = null;
        try {
          const latest = JSON.parse(localStorage.getItem(AUTH_TAB_LEASE_KEY) || "null");
          if (latest?.owner === AUTH_TAB_ID) localStorage.removeItem(AUTH_TAB_LEASE_KEY);
        } catch (_) {}
      }, { once: true });
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) renew();
      });
    }
    return true;
  } catch (error) {
    console.warn("MM WORLD auth storage lease unavailable:", error);
    return false;
  }
}

function releaseAuthStorageLease() {
  if (authLeaseHeartbeat !== null) clearInterval(authLeaseHeartbeat);
  authLeaseHeartbeat = null;
  try {
    const latest = JSON.parse(localStorage.getItem(AUTH_TAB_LEASE_KEY) || "null");
    if (latest?.owner === AUTH_TAB_ID) localStorage.removeItem(AUTH_TAB_LEASE_KEY);
  } catch (_) {}
}

async function ensureAuthTabOwner() {
  if (authRuntime.sharedAuthOwner) return true;
  if (authRuntime.sharedAuthOwnerAttempt) return await authRuntime.sharedAuthOwnerAttempt;

  let resolveAttempt;
  const attempt = new Promise(resolve => { resolveAttempt = resolve; });
  authRuntime.sharedAuthOwnerAttempt = attempt;

  const leaseAcquired = acquireAuthStorageLease();
  if (!leaseAcquired) {
    resolveAttempt(false);
  } else if (typeof navigator === "undefined" || !navigator.locks?.request) {
    authRuntime.sharedAuthOwner = true;
    resolveAttempt(true);
  } else {
    navigator.locks.request("mm-world-auth-owner-v1", { mode: "exclusive", ifAvailable: true }, async lock => {
      if (!lock) {
        releaseAuthStorageLease();
        resolveAttempt(false);
        return;
      }
      authRuntime.sharedAuthOwner = true;
      resolveAttempt(true);
      await new Promise(resolve => {
        if (typeof window === "undefined") return resolve();
        window.addEventListener("pagehide", resolve, { once: true });
      });
      authRuntime.sharedAuthOwner = false;
    }).catch(error => {
      console.warn("MM WORLD Web Lock unavailable; using the browser storage lease:", error);
      authRuntime.sharedAuthOwner = true;
      resolveAttempt(true);
    }).finally(() => {
      if (!authRuntime.sharedAuthOwner && authRuntime.sharedAuthOwnerAttempt === attempt) authRuntime.sharedAuthOwnerAttempt = null;
    });
  }

  return await attempt;
}

async function ensureSharedSupabaseClient() {
  const ownsAuthTab = await ensureAuthTabOwner();
  if (!ownsAuthTab) {
    throw new Error("بازی در برگه دیگری باز است؛ آن برگه را ببند و دوباره تلاش کن.");
  }
  if (!authRuntime.sharedSupabaseClient) {
    restoreSharedAuthSession();
    authRuntime.sharedSupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        storageKey: legacyStorageKey,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
  }
  return authRuntime.sharedSupabaseClient;
}

const supabase = new Proxy({}, {
  get(_target, property) {
    if (!authRuntime.sharedSupabaseClient) throw new Error("Supabase client has not been initialized.");
    const value = authRuntime.sharedSupabaseClient[property];
    return typeof value === "function" ? value.bind(authRuntime.sharedSupabaseClient) : value;
  }
});

export function createRipOnline() {
  if (!validConfig) throw new Error("تنظیمات سرور آنلاین هنوز وارد نشده است.");

  let channel = null;
  let currentUser = null;
  let currentRoom = "mm-world-main";
  let serverClockOffsetMs = 0;
  let lastClockSyncMono = 0;

  async function syncServerClock() {
    const wallBefore = Date.now();
    const monoBefore = performance.now();
    const { data, error } = await supabase.rpc("mm_get_server_clock");
    const monoAfter = performance.now();
    const wallAfter = Date.now();
    if (error) throw error;
    const serverMs = Date.parse(data);
    if (!Number.isFinite(serverMs)) throw new Error("زمان سرور دریافت نشد.");
    serverClockOffsetMs = serverMs - ((wallBefore + wallAfter) / 2);
    lastClockSyncMono = monoAfter;
    return { offsetMs: serverClockOffsetMs, roundTripMs: monoAfter - monoBefore };
  }

  function getClockStatus() {
    return { offsetMs: serverClockOffsetMs, serverNowMs: Date.now() + serverClockOffsetMs };
  }
  // Supabase getSession waits for SDK initialization; avoid polling it repeatedly,
  // which can amplify refresh work when several UI actions start together.
  async function getSessionAfterRestore() {
    await ensureSharedSupabaseClient();
    // Supabase owns refresh-token rotation and persistence. Never replay a
    // cached access/refresh-token pair with setSession: after rotation that
    // pair may already be revoked and can trigger a refresh-token reuse storm.
    if (!authRuntime.sharedSessionReadPromise) {
      authRuntime.sharedSessionReadPromise = (async () => {
        const result = await supabase.auth.getSession();
        if (result.data?.session?.access_token) {
          authRuntime.lastKnownSession = result.data.session;
        } else if (!result.error) {
          authRuntime.lastKnownSession = null;
        }
        return result;
      })().finally(() => {
        authRuntime.sharedSessionReadPromise = null;
      });
    }
    return await authRuntime.sharedSessionReadPromise;
  }

  async function ensureGoogleSignIn(forceAccountSelection = false) {
    const { data: sessionData, error: sessionError } = await getSessionAfterRestore();
    if (sessionError) throw sessionError;
    const existingUser = sessionData.session?.user;

    // A restored Supabase session is the source of truth, not the optional
    // provider/identities fields cached inside its local user object.
    // Verify a non-anonymous session with Auth before deciding to start OAuth.
    // This prevents a refresh from reopening Google's account chooser merely
    // because the cached user metadata omitted its provider fields.
    if (existingUser && existingUser.is_anonymous !== true && !forceAccountSelection) {
      const accessToken = sessionData.session?.access_token;
      if (accessToken) {
        const { data: verifiedData, error: verifyError } = await supabase.auth.getUser(accessToken);
        if (!verifyError && verifiedData?.user && verifiedData.user.is_anonymous !== true) {
          currentUser = verifiedData.user;
          return { signedIn: true, userId: verifiedData.user.id };
        }
        if (verifyError) {
          // Do not silently sign out or launch another OAuth flow on a temporary
          // verification/network failure. Let the caller show a retryable error.
          throw verifyError;
        }
      }
    }

    // Only an explicit tap on "Google" forces the account chooser.
    // Sign-out is local to this browser and never deletes account/game data.
    if (existingUser) {
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
    }

    const redirectTo = new URL("./", window.location.href).href;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo
      }
    });
    if (error) throw error;
    return { signedIn: false, redirecting: true };
  }

  async function ensureGuestSignIn() {
    const { data: sessionData, error: sessionError } = await getSessionAfterRestore();
    if (sessionError) throw sessionError;
    const existingUser = sessionData.session?.user;
    if (existingUser) return { signedIn: true, userId: existingUser.id, guest: existingUser.is_anonymous === true };
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) throw error;
    return { signedIn: true, userId: data.user.id, guest: true };
  }

  async function connect() {
    const { data: sessionData, error: sessionError } = await getSessionAfterRestore();
    if (sessionError) throw sessionError;
    const user = sessionData.session?.user;
    if (!user) throw new Error("برای ورود به MM WORLD ابتدا یکی از روش‌های ورود را انتخاب کن.");
    currentUser = user;
    await syncServerClock();
    return { userId: user.id, ...getClockStatus() };
  }

  async function loadCharacter() {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase
      .from("world_players")
      .select("display_name,character_id,room_id,x,y,facing,level,experience,name_setup_completed")
      .eq("user_id", currentUser.id)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async function loadPlayerId() {
    // Guest identities are valid game players; only bank actions require Google.
    await requireVerifiedGameUser();
    const { data, error } = await supabase
      .from("world_players")
      .select("player_id")
      .eq("user_id", currentUser.id)
      .single();
    if (error) throw error;
    return data?.player_id || null;
  }

  // Verify the live token for all game actions, including guest sessions.
  // Bank methods layer their Google-only restriction on top of this helper.
  async function requireVerifiedGameUser() {
    const { data: sessionData, error: sessionError } = await getSessionAfterRestore();
    if (sessionError) throw sessionError;
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      currentUser = null;
      throw new Error("نشست ورود در مرورگر پیدا نشد؛ دوباره وارد شو.");
    }
    const { data, error } = await supabase.auth.getUser(accessToken);
    if (error) {
      currentUser = null;
      throw error;
    }
    if (!data?.user) {
      currentUser = null;
      throw new Error("حساب بازیکن تأیید نشد؛ دوباره تلاش کن.");
    }
    currentUser = data.user;
    return data.user;
  }

  async function requireVerifiedCurrentUser() {
    const user = await requireVerifiedGameUser();
    if (user.is_anonymous === true) {
      throw new Error("برای استفاده از بانک باید با حساب گوگل وارد شده باشی.");
    }
    return user;
  }

  async function loadEconomy() {
    // The economy RPC seeds the starter wallet and owned characters for guests too.
    await requireVerifiedGameUser();
    const { data, error } = await supabase.rpc("mm_get_economy");
    if (error) throw error;
    return data;
  }

  async function loadSurvival() {
    await requireVerifiedGameUser();
    const { data, error } = await supabase.rpc("mm_get_survival");
    if (error) throw error;
    return data;
  }

  async function eatFood() {
    await requireVerifiedGameUser();
    // Consume on the server, then read the canonical state back from the server.
    // This avoids relying on a possibly partial/stale RPC response for the HUD.
    const { error: eatError } = await supabase.rpc("mm_eat_food");
    if (eatError) throw eatError;
    const { data, error } = await supabase.rpc("mm_get_survival");
    if (error) throw error;
    return data;
  }

  async function loadMusicUnlocks() {
    await requireVerifiedGameUser();
    const { data, error } = await supabase.rpc("mm_get_music_unlocks");
    if (error) throw error;
    return data || { owned_tracks: [] };
  }

  async function buyMusicTrack(trackId) {
    await requireVerifiedGameUser();
    const id = String(trackId || "");
    if (id !== "stickwar-funk") throw new Error("Unknown music track.");
    const { data, error } = await supabase.rpc("mm_buy_music_track", { p_track_id: id });
    if (error) throw error;
    return data;
  }

  async function loadFoodInventory() {
    await requireVerifiedGameUser();
    const { data, error } = await supabase.rpc("mm_get_food_inventory");
    if (error) throw error;
    return data;
  }

  async function buyFood(itemId, quantity = 1) {
    await requireVerifiedGameUser();
    const item = String(itemId || "");
    const amount = Math.max(1, Math.min(64, Math.trunc(Number(quantity) || 1)));
    const { data, error } = await supabase.rpc("mm_buy_food", {
      p_item_id: item,
      p_quantity: amount
    });
    if (error) throw error;
    return data;
  }

  async function consumeFood(slot) {
    await requireVerifiedGameUser();
    const index = Math.trunc(Number(slot));
    if (!Number.isInteger(index) || index < 0 || index > 9) {
      throw new Error("Invalid inventory slot.");
    }
    const { data, error } = await supabase.rpc("mm_consume_food", {
      p_slot: index
    });
    if (error) throw error;
    return data;
  }

  async function attackPlayer(targetUserId) {
    await requireVerifiedGameUser();
    const target = String(targetUserId || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target)) {
      throw new Error("شناسه بازیکن هدف معتبر نیست.");
    }
    const { data, error } = await supabase.rpc("mm_attack_player", {
      p_target_user_id: target
    });
    if (error) throw error;
    // The server-approved hit is broadcast only after the authoritative RPC succeeds.
    // Nearby clients can play the same punch sound; only the target gets victim feedback.
    if (channel && data?.success) {
      channel.send({ type: "broadcast", event: "combat_hit", payload: {
        room_id: currentRoom, attacker_id: currentUser.id, target_id: target,
        target_health: Number(data.target_health), target_max_health: Number(data.target_max_health),
        target_dead: data.target_dead === true,
        coin_loss: Number(data.coin_loss || 0), attacker_balance: Number(data.attacker_balance || 0),
        event_id: crypto.randomUUID(), created_at: new Date(Date.now() + serverClockOffsetMs).toISOString()
      }}).catch(error => console.warn("Combat feedback broadcast failed:", error));
    }
    return data;
  }

  async function loadTransferRecipients() {
    await requireVerifiedCurrentUser();
    const { data, error } = await supabase.rpc("mm_get_transfer_recipients");
    if (error) throw error;
    return Array.isArray(data) ? data : [];
  }

  async function findTransferRecipient(playerId) {
    await requireVerifiedCurrentUser();
    const { data, error } = await supabase.rpc("mm_find_transfer_recipient", {
      p_player_id: String(playerId || "").trim().slice(0, 40)
    });
    if (error) throw error;
    return Array.isArray(data) ? (data[0] || null) : null;
  }

  async function transferCoins(recipientPlayerId, amount, requestId) {
    await requireVerifiedCurrentUser();
    const safeAmount = Number(amount);
    if (!Number.isSafeInteger(safeAmount) || safeAmount < 1 || safeAmount > 1000000) {
      throw new Error("مقدار سکه معتبر نیست.");
    }
    const { data, error } = await supabase.rpc("mm_transfer_coins", {
      p_recipient_player_id: String(recipientPlayerId || "").trim().slice(0, 40),
      p_amount: safeAmount,
      p_request_id: String(requestId || "")
    });
    if (error) throw error;
    return data;
  }

  async function loadTransferHistory(limit = 50) {
    await requireVerifiedCurrentUser();
    const { data, error } = await supabase
      .from("mm_coin_transfers")
      .select("id,recipient_player_id,recipient_display_name,amount,tax_amount,total_debited,created_at")
      .eq("sender_user_id", currentUser.id)
      .order("created_at", { ascending: false })
      .limit(Math.min(Math.max(Number(limit) || 50, 1), 100));
    if (error) throw error;
    return data || [];
  }

  async function loadHomeEconomy() {
    const { data, error } = await getSessionAfterRestore();
    if (error) throw error;
    const user = data.session?.user;
    if (!user) return null;
    currentUser = user;
    const [economy, character] = await Promise.all([loadEconomy(), loadCharacter()]);
    return { economy, character };
  }

  async function buyCharacter(characterId) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_buy_character", { p_character_id: String(characterId) });
    if (error) throw error;
    return data;
  }

  async function equipCharacter(characterId) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_equip_character", { p_character_id: String(characterId) });
    if (error) throw error;
    return data;
  }

  async function loadHorses() {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const [ownedResult, activeResult, ridersResult] = await Promise.all([
      supabase.from("mm_owned_horses").select("horse_id,purchased_at").eq("user_id", currentUser.id),
      supabase.from("mm_active_horses").select("owner_user_id,horse_id,x,z,heading,updated_at"),
      supabase.from("mm_horse_riders").select("rider_user_id,owner_user_id,seat")
    ]);
    for (const result of [ownedResult, activeResult, ridersResult]) if (result.error) throw result.error;
    return { owned: ownedResult.data || [], active: activeResult.data || [], riders: ridersResult.data || [] };
  }

  async function buyHorse(horseId) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_buy_horse", { p_horse_id: String(horseId) });
    if (error) throw error;
    return data;
  }

  async function setActiveHorse(horseId) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_set_active_horse", { p_horse_id: String(horseId) });
    if (error) throw error;
    return data;
  }

  async function parkHorse() {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_park_horse");
    if (error) throw error;
    return data;
  }

  async function claimHorseSeat(ownerUserId, seat) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_claim_horse_seat", {
      p_owner_user_id: String(ownerUserId), p_seat: String(seat)
    });
    if (error) throw error;
    return data;
  }

  async function leaveHorse() {
    if (!currentUser) return null;
    const { data, error } = await supabase.rpc("mm_leave_horse");
    if (error) throw error;
    return data;
  }

  async function endHorseSession() {
    if (!currentUser) return null;
    const { data, error } = await supabase.rpc("mm_end_horse_session");
    if (error) throw error;
    return data;
  }

  async function updateActiveHorsePosition(position) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_update_active_horse_position", {
      p_x: Number(position.x), p_z: Number(position.z), p_heading: Number(position.heading)
    });
    if (error) throw error;
    return data;
  }

  async function saveCharacter(character) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_save_player", {
      p_display_name: String(character.displayName || "بازیکن").trim().slice(0, 20),
      p_character_id: String(character.characterId || "hero").slice(0, 40),
      p_room_id: String(character.roomId || "mm-world-main").slice(0, 40),
      p_x: Number.isFinite(character.x) ? character.x : 2500,
      p_y: Number.isFinite(character.y) ? character.y : 2500,
      p_facing: ["up", "down", "left", "right"].includes(character.facing) ? character.facing : "down"
    });
    if (error) throw error;
    return data;
  }

  async function confirmPlayerName(displayName) {
    await requireVerifiedGameUser();
    const { data, error } = await supabase.rpc("mm_confirm_player_name", {
      p_display_name: String(displayName || "").trim().slice(0, 20)
    });
    if (error) throw error;
    return data;
  }

  async function updatePosition(position) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_update_player_position", {
      p_x: Number(position.x),
      p_y: Number(position.y),
      p_facing: ["up", "down", "left", "right"].includes(position.facing) ? position.facing : "down"
    });
    if (error) throw error;
    return data;
  }

  async function startQuest() {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_start_quest");
    if (error) throw error;
    return data;
  }

  async function collectHerb(spotId) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_collect_herb", { p_spot_id: Number(spotId) });
    if (error) throw error;
    return data;
  }

  async function completeQuest() {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const { data, error } = await supabase.rpc("mm_complete_quest");
    if (error) throw error;
    return data;
  }

  async function joinRoom(roomId, handlers = {}) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const previousChannel = channel;
    channel = null;
    if (previousChannel) await supabase.removeChannel(previousChannel);
    const room = String(roomId).slice(0, 40);
    currentRoom = room;
    channel = supabase.channel("rip-world:" + room, {
      config: { private: true, presence: { key: currentUser.id }, broadcast: { self: false } }
    });
    channel
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState();
        handlers.onPlayers?.(state);
        for (const [userId, entries] of Object.entries(state || {})) {
          if (userId === currentUser.id) continue;
          const latest = Array.isArray(entries) ? entries[entries.length - 1] : null;
          if (latest && typeof latest.chat_open === "boolean") {
            handlers.onTyping?.({ userId, isTyping: latest.chat_open });
          }
        }
      })
      .on("broadcast", { event: "player_position" }, ({ payload }) => {
        if (!payload?.user_id || payload.user_id === currentUser.id || payload.room_id !== room) return;
        handlers.onPlayerUpdate?.({
          userId: payload.user_id,
          x: payload.x,
          y: payload.y,
          facing: payload.facing,
          displayName: payload.display_name,
          skin: payload.character_id,
          level: payload.level,
          experience: payload.experience,
          last_seen_at: payload.last_seen_at
        });
      })
      .on("broadcast", { event: "combat_hit" }, ({ payload }) => {
        if (!payload?.attacker_id || payload.room_id !== room || payload.attacker_id === currentUser.id) return;
        handlers.onCombatHit?.(payload);
      })
      .on("broadcast", { event: "player_typing" }, ({ payload }) => {
        if (!payload?.user_id || payload.user_id === currentUser.id || payload.room_id !== room) return;
        handlers.onTyping?.({ userId: payload.user_id, isTyping: payload.is_typing === true });
      })
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "world_chat",
        filter: `room_id=eq.${room}`
      }, ({ new: row }) => {
        if (row?.user_id && row.user_id !== currentUser.id) {
          handlers.onChat?.({
            id: row.id,
            userId: row.user_id,
            displayName: row.display_name,
            message: row.message,
            createdAt: row.created_at
          });
        }
      });

    const roomChannel = channel;
    await new Promise((resolve, reject) => {
      roomChannel.subscribe((state, channelError) => {
        if (channel !== roomChannel) return;
        handlers.onStatus?.(state, channelError || null);
        if (state === "SUBSCRIBED") resolve(state);
        if (state === "CHANNEL_ERROR" || state === "TIMED_OUT") {
          const detail = channelError?.message || channelError?.reason || state;
          reject(new Error("اتصال به اتاق بازی برقرار نشد (" + String(detail).slice(0, 140) + ")."));
        }
      });
    });
    return "SUBSCRIBED";
  }

  async function loadRoomPlayers(roomId) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    if (performance.now() - lastClockSyncMono > 30000) {
      try { await syncServerClock(); }
      catch (clockError) { console.warn("Server clock resync failed:", clockError); }
    }
    const { data, error } = await supabase.rpc("mm_get_active_world_players", {
      p_room: String(roomId).slice(0, 40)
    });
    if (error) throw error;
    return data || [];
  }

  let lastPublishedPosition = null;
  let lastBroadcastPosition = null;
  let lastPositionBroadcast = 0;
  let lastPresenceTrack = 0;
  let lastActivityTouch = 0;
  let lastMovementWrite = 0;
  let positionPersistInFlight = false;

  async function publishMove(position) {
    if (!channel || !currentUser) return { accepted: false };
    const now = performance.now();
    const x = Number(position.x);
    const y = Number(position.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { accepted: false };

    // Keep the server's 30-second combat/session freshness check alive
    // while the player is in the room, including when standing still.
    // The old 10-minute interval let the server reject a valid final hit.
    if (now - lastActivityTouch >= 10000) {
      lastActivityTouch = now;
      supabase.rpc("mm_touch_player_activity")
        .then(({ error }) => { if (error) console.warn("Activity heartbeat failed:", error); })
        .catch(error => console.warn("Activity heartbeat failed:", error));
    }

    if (now - lastPresenceTrack >= 10000) {
      lastPresenceTrack = now;
      channel.track({ user_id: currentUser.id, room_id: currentRoom, chat_open: false })
        .then(result => {
          if (result !== "ok") console.warn("Presence update was not accepted:", result);
        })
        .catch(error => console.warn("Presence update failed:", error));
    }

    // Realtime movement is broadcast independently from the slower database write.
    const movedSinceBroadcast = !lastBroadcastPosition ||
      Math.hypot(x-lastBroadcastPosition.x,y-lastBroadcastPosition.y) >= 0.6;
    if (now - lastPositionBroadcast >= 100 && (movedSinceBroadcast || now-lastPositionBroadcast >= 1000)) {
      lastPositionBroadcast = now;
      lastBroadcastPosition = { x, y };
      const payload = {
        user_id: currentUser.id,
        room_id: currentRoom,
        x,
        y,
        facing: ["up","down","left","right"].includes(position.facing) ? position.facing : "down",
        display_name: String(position.displayName || "").slice(0,20),
        character_id: String(position.skin || "hero").slice(0,40),
        level: Number.isFinite(Number(position.level)) ? Number(position.level) : 1,
        experience: Number.isFinite(Number(position.experience)) ? Number(position.experience) : 0,
        last_seen_at: new Date(Date.now() + serverClockOffsetMs).toISOString()
      };
      channel.send({ type: "broadcast", event: "player_position", payload })
        .then(result => { if (result !== "ok") console.warn("Position broadcast was not accepted:", result); })
        .catch(error => console.warn("Position broadcast failed:", error));
    }

    if (positionPersistInFlight || now - lastMovementWrite < 650) return { accepted: true, skipped: true };
    if (lastPublishedPosition && Math.hypot(x-lastPublishedPosition.x,y-lastPublishedPosition.y)<0.8) {
      return { accepted: true, skipped: true };
    }

    lastMovementWrite = now;
    positionPersistInFlight = true;
    try {
      await updatePosition({ x, y, facing: position.facing });
      lastPublishedPosition = { x, y };
      return { accepted: true };
    } catch (error) {
      const detail = String(error?.message || "");
      if (/too frequent/i.test(detail)) return { accepted: true, skipped: true };
      console.warn("Position save failed; keeping local movement and retrying:", error);
      return { accepted: true, skipped: true, persistenceFailed: true };
    } finally {
      positionPersistInFlight = false;
    }
  }

  async function setTyping(roomId, isTyping) {
    if (!channel || !currentUser) return;
    const room = String(roomId).slice(0, 40);
    const chatOpen = isTyping === true;
    // Presence is the primary cross-device signal; broadcast remains as a fast path.
    const presenceResult = await channel.track({
      user_id: currentUser.id,
      room_id: room,
      chat_open: chatOpen
    });
    if (presenceResult !== "ok") console.warn("Chat presence was not accepted:", presenceResult);
    const result = await channel.send({
      type: "broadcast",
      event: "player_typing",
      payload: { user_id: currentUser.id, room_id: room, is_typing: chatOpen }
    });
    if (result !== "ok") console.warn("Typing status broadcast was not accepted:", result);
  }

  async function sendChat(roomId, message, displayName) {
    if (!currentUser) throw new Error("ابتدا به دنیای آنلاین وصل شو.");
    const clean = String(message || "").trim().slice(0, 300);
    if (!clean) return;
    const safeName = String(displayName || "بازیکن").trim().slice(0, 20);
    const { data, error } = await supabase
      .from("world_chat")
      .insert({
        user_id: currentUser.id,
        room_id: String(roomId).slice(0, 40),
        display_name: safeName,
        message: clean
      })
      .select("id,user_id,display_name,message,created_at")
      .single();
    if (error) throw error;
    // Chat is delivered through the authenticated world_chat Postgres Changes feed.
    return data;
  }

  async function loadRecentChat(roomId, limit = 40) {
    const { data, error } = await supabase
      .from("world_chat")
      .select("id,user_id,display_name,message,created_at")
      .eq("room_id", String(roomId).slice(0, 40))
      .order("created_at", { ascending: false })
      .limit(Math.min(Math.max(limit, 1), 100));
    if (error) throw error;
    return (data || []).reverse();
  }

  async function leave() {
    try { await endHorseSession(); } catch (error) { console.warn("Horse session cleanup was not confirmed:", error); }
    const channelToRemove = channel;
    channel = null;
    if (channelToRemove) await supabase.removeChannel(channelToRemove);
    lastPublishedPosition = null;
    lastBroadcastPosition = null;
    lastPositionBroadcast = 0;
    lastPresenceTrack = 0;
    lastMovementWrite = 0;
    positionPersistInFlight = false;
  }

  async function getActiveAuthMethod() { const { data, error } = await getSessionAfterRestore(); if (error) throw error; const user = data.session?.user; if (!user) return null; const hasGoogleIdentity = user.is_anonymous !== true && (user.app_metadata?.provider === "google" || user.identities?.some(identity => identity.provider === "google")); return hasGoogleIdentity ? "google" : "guest"; }

  return { ensureGoogleSignIn, ensureGuestSignIn, hasActiveSession: async () => { const { data, error } = await getSessionAfterRestore(); if (error) throw error; return Boolean(data.session?.user); }, getActiveAuthMethod, connect, getClockStatus, getServerNowMs: () => Date.now() + serverClockOffsetMs, loadCharacter, loadPlayerId, loadEconomy, loadSurvival, eatFood, loadMusicUnlocks, buyMusicTrack, loadFoodInventory, buyFood, consumeFood, attackPlayer, loadTransferRecipients, findTransferRecipient, transferCoins, loadTransferHistory, loadHomeEconomy, buyCharacter, confirmPlayerName, equipCharacter, loadHorses, buyHorse, setActiveHorse, parkHorse, claimHorseSeat, leaveHorse, endHorseSession, updateActiveHorsePosition, loadRoomPlayers, saveCharacter, updatePosition, startQuest, collectHerb, completeQuest, joinRoom, publishMove, setTyping, sendChat, loadRecentChat, leave };
}
