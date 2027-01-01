import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A generator that fails part-way must not leave the committed vector file empty or cut short: the scripts write to a
// temporary file and move it into place only when the generator succeeded.
const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };

test("vector scripts never redirect straight into the committed file", () => {
  for (const [name, file] of [["vectors", "vectors/payability.json"], ["vectors:rebuild", "vectors/rebuild.json"]] as const) {
    const s = scripts[name]!;
    assert.ok(!s.includes(`> ${file}`) || s.includes(`> ${file}.tmp`), `${name}: ${s}`);
    assert.ok(s.includes(`> ${file}.tmp && mv ${file}.tmp ${file}`), `${name}: ${s}`);
  }
});
