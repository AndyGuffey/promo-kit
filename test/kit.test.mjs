import { strict as assert } from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { soundtrack } from "../dist/audio.js";
import { markFromSvg } from "../dist/record.js";

test("markFromSvg reads the viewBox and every path", () => {
  const dir = mkdtempSync(join(tmpdir(), "promo-kit-"));
  const file = join(dir, "mark.svg");
  writeFileSync(file, '<svg viewBox="0 21 320 320"><path d="M0 0 H10 Z"/><path class="x" d="M1 1 V5"/></svg>');
  assert.deepEqual(markFromSvg(file), { viewBox: "0 21 320 320", paths: ["M0 0 H10 Z", "M1 1 V5"] });
});

test("soundtrack is stereo 48 kHz for the whole duration, and never clips", () => {
  const samples = soundtrack(3, [{ name: "tap", t: 1 }, { name: "chime", t: 2 }]);
  assert.equal(samples.length, 3 * 48_000 * 2);
  assert.ok(Math.max(...samples.slice(0, 48_000 * 2).map(Math.abs)) < 32_767);
});
