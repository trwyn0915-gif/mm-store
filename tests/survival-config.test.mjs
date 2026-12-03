import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARACTER_SURVIVAL_STATS, clampSurvivalValue, normalizeSurvivalState } from '../online/survival-config.js';

test('all eight MM WORLD characters have the approved maximum health', () => {
  assert.deepEqual(CHARACTER_SURVIVAL_STATS, {
    hero: { maxHealth: 100 },
    robot: { maxHealth: 95 },
    knight: { maxHealth: 90 },
    wizard: { maxHealth: 70 },
    pirate: { maxHealth: 85 },
    astronaut: { maxHealth: 80 },
    zombie: { maxHealth: 75 },
    princess: { maxHealth: 65 }
  });
});

test('survival values are integer-clamped to the 0–100 scale', () => {
  assert.equal(clampSurvivalValue(-4), 0);
  assert.equal(clampSurvivalValue(0), 0);
  assert.equal(clampSurvivalValue(43.8), 44);
  assert.equal(clampSurvivalValue(100), 100);
  assert.equal(clampSurvivalValue(140), 100);
  assert.equal(clampSurvivalValue('invalid'), 0);
});

test('normalizes server state without allowing health above character maximum', () => {
  assert.deepEqual(normalizeSurvivalState({health: 120, max_health: 80, hunger: -1, food_count: 30}), {
    health: 80, maxHealth: 80, hunger: 0, foodCount: 20, unlimitedFood: false, isDead: false, respawnSeconds: 0
  });
});


test('preserves the server-authoritative unlimited food entitlement flag', () => {
  assert.equal(normalizeSurvivalState({health: 60, max_health: 100, hunger: 25, food_count: 5, unlimited_food: true}).unlimitedFood, true);
});
