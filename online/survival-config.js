export const CHARACTER_SURVIVAL_STATS = Object.freeze({
  hero: Object.freeze({ maxHealth: 100 }),
  robot: Object.freeze({ maxHealth: 95 }),
  knight: Object.freeze({ maxHealth: 90 }),
  wizard: Object.freeze({ maxHealth: 70 }),
  pirate: Object.freeze({ maxHealth: 85 }),
  astronaut: Object.freeze({ maxHealth: 80 }),
  zombie: Object.freeze({ maxHealth: 75 }),
  princess: Object.freeze({ maxHealth: 65 })
});

export function clampSurvivalValue(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

export function normalizeSurvivalState(state = {}) {
  const maxHealth = clampSurvivalValue(state.max_health);
  return {
    health: Math.min(maxHealth, clampSurvivalValue(state.health)),
    maxHealth,
    hunger: clampSurvivalValue(state.hunger),
    foodCount: Math.max(0, Math.min(20, Math.floor(Number(state.food_count) || 0))),
    unlimitedFood: state.unlimited_food === true,
    isDead: state.is_dead === true,
    respawnSeconds: Math.max(0, Math.ceil(Number(state.respawn_seconds) || 0))
  };
}
