import assert from "node:assert/strict";
import test from "node:test";
import { parseAmenityIcons } from "../src/utils/amenityIcons.js";

test("parses supported optional amenity icons", () => {
  assert.deepEqual(
    parseAmenityIcons('{"Sauna":"pool","Rooftop deck":"chair"}'),
    { Sauna: "pool", "Rooftop deck": "chair" },
  );
});

test("allows no icon metadata", () => {
  assert.equal(parseAmenityIcons(undefined), undefined);
  assert.deepEqual(parseAmenityIcons({}), {});
});

test("rejects malformed or unsupported icon selections", () => {
  assert.equal(parseAmenityIcons("{invalid"), null);
  assert.equal(parseAmenityIcons(["wifi"]), null);
  assert.equal(parseAmenityIcons({ Sauna: "unknown_icon" }), null);
  assert.equal(parseAmenityIcons({ " ": "wifi" }), null);
});
