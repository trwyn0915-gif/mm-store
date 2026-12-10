import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync("online-test/index.html", "utf8");
const migration = fs.readFileSync(
  "supabase/migrations/20261210103000_move_spawns_to_house_front_road.sql",
  "utf8"
);

test("coastal road is set back at least 20 units from the grassy shoreline", () => {
  assert.match(html, /const MM_COASTAL_ROAD_INSET3D=60;/);
  assert.match(html, /makeDirtRoadRibbon3D\(coastalDirtRoadCurve3D,14\.6/);
  // Grass begins 30 units inside the shoreline; road edge is another 7.3 units inward.
  assert.ok(60 - 30 - 14.6 / 2 >= 20);
});

test("all three central roads end on the coastal road centerline", () => {
  assert.match(html, /const endRadius=islandCoastRadiusAt3D\(Math\.cos\(angle\),Math\.sin\(angle\)\)-MM_COASTAL_ROAD_INSET3D;/);
  assert.match(html, /const coastalDirtRoadCurve3D=new THREE\.CatmullRomCurve3D\(coastalRoadPoints3D,true/);
  assert.match(html, /new THREE\.Vector3\(Math\.cos\(angle\)\*endRadius,0,Math\.sin\(angle\)\*endRadius\)/);
});

test("the house-front spur is removed and spawn points stay on the central roads", () => {
  assert.doesNotMatch(html, /townAccessRoadCurve3D/);
  assert.match(html, /const road=centralDirtRoadCurves3D\[i%3\]/);
  assert.doesNotMatch(html, /MM World central road to houses/);
});

test("initial spawn validation remains within the central island road area", () => {
  assert.match(migration, /p_x\s*<\s*2400\s+OR\s+p_x\s*>\s*2800/);
  assert.match(migration, /p_y\s*<\s*2100\s+OR\s+p_y\s*>\s*2600/);
});
