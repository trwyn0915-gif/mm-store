import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("online-test/index.html", "utf8");
const migration = fs.readFileSync(
  "supabase/migrations/20261210103000_move_spawns_to_house_front_road.sql",
  "utf8"
);

test("all ten spawn points are sampled from the central road in front of the houses", () => {
  const road = html.match(
    /const townAccessRoadCurve3D=new THREE\\.CatmullRomCurve3\\(\\[([\\s\\S]*?)\\],false/
  );
  assert.ok(road, "The central road in front of the houses must exist");

  const controls = [...road[1].matchAll(/new THREE\\.Vector3\\((-?\\d+(?:\\.\\d+)?),0,(-?\\d+(?:\\.\\d+)?)\\)/g)]
    .map(match => ({ x: 2500 + Number(match[1]) * 8, y: 2500 + Number(match[2]) * 8 }));
  assert.equal(controls.length, 4, "Expected all four central house-road control points");

  assert.match(
    html,
    /const spawnPoints=Array\\.from\\(\\{length:10\\},\\(_,i\\)=>\\{\\s*const point=townAccessRoadCurve3D\\.getPointAt\\(\\.25\\+i\\*\\.075\\)/
  );

  const bounds = migration.match(
    /p_x\\s*<\\s*(\\d+)\\s+OR\\s+p_x\\s*>\\s*(\\d+)\\s+OR\\s+p_y\\s*<\\s*(\\d+)\\s+OR\\s+p_y\\s*>\\s*(\\d+)/
  );
  assert.ok(bounds, "Initial spawn validation must match the house-front road");
  const [minX, maxX, minY, maxY] = bounds.slice(1).map(Number);

  for (const [index, point] of controls.entries()) {
    assert.ok(point.x >= minX && point.x <= maxX,
      "House-road control point " + (index + 1) + " x=" + point.x + " is outside database bounds");
    assert.ok(point.y >= minY && point.y <= maxY,
      "House-road control point " + (index + 1) + " y=" + point.y + " is outside database bounds");
  }
});
