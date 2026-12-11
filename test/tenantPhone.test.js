import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizePhoneNumber,
  phoneNumbersMatch,
} from "../src/utils/phoneNumber.js";

test("normalizes country prefixes and punctuation for phone matching", () => {
  assert.equal(normalizePhoneNumber("+974 5555-1234"), "55551234");
  assert.equal(phoneNumbersMatch("+974 5555-1234", "55551234"), true);
});

test("does not match short or different phone numbers", () => {
  assert.equal(phoneNumbersMatch("1234", "1234"), false);
  assert.equal(phoneNumbersMatch("55551234", "55551235"), false);
  assert.equal(phoneNumbersMatch("+974 5512-3456", "+971 55 512 3456"), false);
});
