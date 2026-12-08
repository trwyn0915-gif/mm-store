import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("online-test/index.html", "utf8");
const migration = fs.readFileSync(
  "supabase/migrations/20261208233332_match_guest_spawn_validation_to_village_road.sql",
  "utf8"
);

test("every village-road spawn control point is accepted by the database's first-spawn bounds", () => {
  const curve = html.match(
    /const mainDirtRoadCurve3D=new THREE\.CatmullRomCurve3\(\[([\s\S]*?)\],true,"catmullrom",\.38\);/
  );
  assert.ok(curve, "The current village road curve must exist");

  const points = [...curve[1].matchAll(/new THREE\.Vector3\((-?\d+(?:\.\d+)?),0,(-?\d+(?:\.\d+)?)\)/g)]
    .map(match => ({ x: 2500 + Number(match[1]) * 8, y: 2500 + Number(match[2]) * 8 }));
  assert.equal(points.length, 10, "Expected all ten village road control points");

  const bounds = migration.match(
    /p_x\s*<\s*(\d+)\s+OR\s+p_x\s*>\s*(\d+)\s+OR\s+p_y\s*<\s*(\d+)\s+OR\s+p_y\s*>\s*(\d+)/
  );
  assert.ok(bounds, "The guest first-spawn coordinate validation must exist");
  const [minX, maxX, minY, maxY] = bounds.slice(1).map(Number);

  for (const [index, point] of points.entries()) {
    assert.ok(point.x >= minX && point.x <= maxX,
      `Road spawn ${index + 1} x=${point.x} is outside database bounds ${minX}.. ${maxX}`);
    assert.ok(point.y >= minY && point.y <= maxY,
      `Road spawn ${index + 1} y=${point.y} is outside database bounds ${minY}.. ${maxY}`);
  }
});
