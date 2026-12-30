import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shouldAskAgain, type Side } from "../src/rebuild.ts";

interface Case {
  name: string;
  address: string;
  before: Side;
  after: Side;
  expect: { askAgain: boolean; reason: string };
}
const { cases } = JSON.parse(readFileSync(new URL("../vectors/rebuild.json", import.meta.url), "utf8")) as { cases: Case[] };

test("every committed rebuild vector matches the implementation", () => {
  assert.ok(cases.length >= 66);
  for (const c of cases) {
    assert.deepEqual(shouldAskAgain(c.address, c.before, c.after), c.expect, c.name);
  }
});

test("a changed fee, extra change outputs, reshuffled inputs, or change to a known address are a re-check, not new consent", () => {
  const recheckOnly = cases.filter((c) => /fee raised|fee lowered|reshuffled|extra change output|already spent from: re-check|to a fresh transparent address: re-check|a fresh change address replaces/.test(c.name));
  assert.equal(recheckOnly.length, 7, "expected the fee, reshuffle and change carve-outs");
  for (const c of recheckOnly) {
    assert.equal(c.expect.askAgain, false, c.name);
    assert.equal(c.expect.reason, "nothing that needs consent changed", c.name);
  }
});

test("a new transparent address or a new recipient output asks again", () => {
  const newAddr = cases.find((c) => c.name.includes("UTXO from a new transparent address"));
  assert.ok(newAddr, "new transparent address case");
  assert.equal(newAddr.expect.askAgain, true);
  assert.equal(newAddr.expect.reason, "a new transparent address is linked");

  const newChange = cases.find((c) => c.name.includes("used transparent address not in the payment"));
  assert.ok(newChange, "change to a new transparent address case");
  assert.equal(newChange.before.build.changeOutputs, newChange.after.build.changeOutputs, "only where the change goes differs");
  assert.deepEqual(newChange.expect, { askAgain: true, reason: "a new transparent address is linked" });

  const extraOut = cases.find((c) => c.name.includes("extra recipient output"));
  assert.ok(extraOut, "extra recipient output case");
  assert.equal(extraOut.expect.askAgain, true);
  assert.equal(extraOut.expect.reason, "a recipient output was added or removed");
});

test("a changed verdict or Receiver asks again, in that order of precedence", () => {
  const verdict = cases.find((c) => c.name.includes("becomes pay_public (its transparent receiver)"));
  assert.ok(verdict, "verdict-change case");
  assert.deepEqual(verdict.expect, { askAgain: true, reason: "verdict changed" });

  const receiver = cases.find((c) => c.name.includes("falls back orchard -> sapling"));
  assert.ok(receiver, "receiver-change case");
  assert.deepEqual(receiver.expect, { askAgain: true, reason: "receiver changed" });
});

test("reshuffling the same transparent inputs is treated as the same set, regardless of order", () => {
  const reshuffle = cases.find((c) => c.name.includes("reshuffled"));
  assert.ok(reshuffle, "reshuffle case");
  assert.deepEqual(
    [...reshuffle.before.build.tIn].sort(),
    [...reshuffle.after.build.tIn].sort(),
    "the reshuffle case must keep the same set of input addresses",
  );
  assert.equal(reshuffle.expect.askAgain, false);
});

const linked = { askAgain: true, reason: "a new transparent address is linked" };
const recheck = { askAgain: false, reason: "nothing that needs consent changed" };

test("change may go back to an address that only received change, but spending from it asks again", () => {
  const spends = cases.find((c) => c.name.includes("only sent change to"));
  assert.ok(spends, "input from a change address case");
  assert.deepEqual(spends.expect, linked);
  assert.deepEqual(shouldAskAgain(spends.address, spends.before, spends.before), recheck);
});

test("a fresh change address links nothing, a used one does", () => {
  const replaces = cases.find((c) => c.name.includes("a fresh change address replaces"));
  const usedInstead = cases.find((c) => c.name.includes("a used change address replaces"));
  assert.ok(replaces && usedInstead, "fresh and used change cases");
  assert.deepEqual(replaces.expect, recheck);
  assert.deepEqual(usedInstead.expect, linked);
});

test("transparent change where there was none asks again, whatever the address, unless every amount was public", () => {
  const moves = cases.filter((c) => /change moves from shielded to (a fresh|an address already)/.test(c.name));
  assert.equal(moves.length, 5, "fresh and known addresses, with public and hidden amounts");
  for (const c of moves) {
    const allPublic = c.before.context.funds === "transparent" && c.address.startsWith("t1");
    assert.deepEqual(c.expect, allPublic ? recheck : { askAgain: true, reason: "change is now public" }, c.name);
  }
});

test("a change address with no fresh flag counts as used", () => {
  const replaces = cases.find((c) => c.name.includes("a fresh change address replaces"));
  assert.ok(replaces, "fresh change case");
  const after = structuredClone(replaces.after);
  for (const c of after.build.tChange) delete (c as { fresh?: boolean }).fresh;
  assert.deepEqual(shouldAskAgain(replaces.address, replaces.before, after), linked);
});

test("a closure of the funds' pool between confirming and building asks again: the total spent is now public", () => {
  const closes = cases.filter((c) => c.name.includes("closes before the build"));
  assert.equal(closes.length, 2, "Sapling funds when Sapling closes, Ironwood funds when Ironwood closes");
  for (const c of closes) {
    assert.deepEqual(c.expect, { askAgain: true, reason: "the total spent is now public" }, c.name);
    // The verdict, Receiver and landing pool are the same on both sides; only what becomes public differs.
    const [b, a] = [c.before.context, c.after.context];
    assert.equal(b.funds, a.funds, c.name);
  }
  const other = cases.find((c) => c.name.includes("Sapling closes, funds from Ironwood"));
  assert.ok(other, "closure of a pool the funds aren't in");
  assert.deepEqual(other.expect, recheck, "a payment the closure doesn't touch is only re-checked");
});

test("the total spent becoming public is checked after the verdict, Receiver and pool, and never asks when it stops being public", () => {
  const c = cases.find((x) => x.name.includes("Sapling funds, Sapling closes before the build"));
  assert.ok(c);
  assert.deepEqual(shouldAskAgain(c.address, c.after, c.before), recheck, "the reverse reveals less");
  const both = structuredClone(c.after);
  both.build.recipientOutputs += 1;
  assert.deepEqual(shouldAskAgain(c.address, c.before, both).reason, "the total spent is now public", "reported before a later reason");
});

test("a pool already closed when the user confirmed doesn't ask again: the user was told the total would be public", () => {
  const c = cases.find((x) => x.name.includes("Sapling already closed when confirmed"));
  assert.ok(c, "already-closed case");
  assert.ok(c.before.context.height !== undefined && c.before.context.height >= (c.before.context.closedHeights?.sapling ?? Infinity), "closed on both sides");
  assert.deepEqual(c.expect, recheck);
});

const crossing = { askAgain: true, reason: "the amount crossing between pools is now public" };

test("funds taken from another shielded pool ask again only when the payment starts to cross", () => {
  const find = (part: string) => { const c = cases.find((x) => x.name.includes(part)); assert.ok(c, part); return c; };
  for (const c of [find("the amount crossing into Ironwood is now public"), find("the amount crossing into Sapling is now public")]) {
    assert.notEqual(c.before.context.funds, c.after.context.funds, c.name);
    assert.deepEqual(c.expect, crossing, c.name);
    assert.deepEqual(shouldAskAgain(c.address, c.after, c.before), recheck, "the reverse reveals less");
  }
  for (const c of [find("nothing crosses any more"), find("crossing when confirmed, rebuilt with a higher fee"), find("the amount was public already, re-check only")]) {
    assert.deepEqual(c.expect, recheck, c.name);
  }
});

test("the total spent is reported before the amount crossing, and both before a later reason", () => {
  const closed = cases.find((c) => c.name.includes("to a closed Sapling pool"));
  const open = cases.find((c) => c.name.includes("the amount crossing into Ironwood is now public"));
  assert.ok(closed && open);
  assert.deepEqual(closed.expect, { askAgain: true, reason: "the total spent is now public" });
  const more = structuredClone(open.after);
  more.build.recipientOutputs += 1;
  assert.deepEqual(shouldAskAgain(open.address, open.before, more), crossing);
});

const leaves = { askAgain: true, reason: "change now leaves the funding pool" };
const paymentShown = { askAgain: true, reason: "the payment amount is now public" };

test("change that starts to leave the Sapling or Ironwood funding pool asks again, whether or not the payment crosses", () => {
  const moves = cases.filter((c) => /change moves from (Sapling to Ironwood|Ironwood to Sapling)|one of two change outputs moves|funds switch from Ironwood to Sapling and change/.test(c.name));
  assert.equal(moves.length, 6, "a payment that crosses, one that stays, t1 payments from both pools, part of the change, and a switch of funds");
  for (const c of moves) {
    assert.deepEqual(c.expect, leaves, c.name);
    const back = c.name.includes("everything spent now crosses") ? paymentShown : recheck;
    assert.deepEqual(shouldAskAgain(c.address, c.after, c.before), back, `${c.name}: the reverse asks only when the payment crosses`);
  }
  for (const part of ["change going to Ironwood when confirmed", "change moves from a transparent address to Ironwood"]) {
    const c = cases.find((x) => x.name.includes(part));
    assert.ok(c, part);
    assert.deepEqual(c.expect, recheck, c.name);
  }
});

test("changePools on one side only asks again unless that side settles it; on neither side it changes nothing", () => {
  const oneSided = cases.filter((c) => (c.before.build.changePools === undefined) !== (c.after.build.changePools === undefined));
  assert.equal(oneSided.length, 12, "each side unknown, with and without the leak on the other, from Sapling and transparent funds, whether or not the payment crosses, and t1 payments from both");
  for (const c of oneSided) {
    const [was, now] = [c.before.build.changePools, c.after.build.changePools];
    const fromSapling = c.after.context.funds === "sapling";
    const noneLeaves = fromSapling && (was?.includes("ironwood") || now?.includes("sapling"));
    const settled = fromSapling ? noneLeaves && !c.address.startsWith("u1") : c.address.startsWith("t1") || was?.length === 0 || now?.includes("ironwood");
    assert.deepEqual(c.expect, settled ? recheck : fromSapling && !noneLeaves ? leaves : paymentShown, c.name);
    const [before, after] = structuredClone([c.before, c.after]);
    delete before.build.changePools;
    delete after.build.changePools;
    assert.deepEqual(shouldAskAgain(c.address, before, after), recheck, c.name);
  }
});

test("filling in changePools never replaces another reason", () => {
  const closes = cases.find((c) => c.name.includes("Sapling closes and change moves to Ironwood"));
  assert.ok(closes);
  assert.deepEqual(closes.expect, { askAgain: true, reason: "the total spent is now public" });
  const byPool = [leaves.reason, paymentShown.reason];
  for (const c of cases.filter((x) => x.expect.askAgain && !byPool.includes(x.expect.reason) && x.after.context.funds === "sapling")) {
    for (const [was, now] of [["sapling", "ironwood"], ["ironwood", "sapling"]] as const) {
      const [before, after] = structuredClone([c.before, c.after]);
      before.build.changePools = [was];
      after.build.changePools = [now];
      assert.deepEqual(shouldAskAgain(c.address, before, after), c.expect, `${c.name}: ${was} to ${now}`);
    }
  }
});

test("from transparent funds, losing the last change into the landing pool asks again: the payment amount is now public", () => {
  const lost = cases.filter((c) => c.name.endsWith("the payment amount is now public, ask again") && c.after.context.funds === "transparent");
  assert.equal(lost.length, 5, "exact inputs, dust in the fee, another shielded pool either way, and only transparent change left");
  for (const c of lost) assert.deepEqual(c.expect, paymentShown, c.name);
  for (const part of ["no change when confirmed, some to Ironwood", "no change when confirmed, rebuilt with a higher fee", "t1 from transparent, change to Ironwood is dropped"]) {
    const c = cases.find((x) => x.name.includes(part));
    assert.ok(c, part);
    assert.deepEqual(c.expect, recheck, c.name);
  }
  const first = cases.find((c) => c.name.includes("from transparent, change moves from Ironwood to a fresh transparent address"));
  assert.ok(first);
  assert.deepEqual(first.expect, { askAgain: true, reason: "change is now public" });
});

test("from shielded funds in another pool, losing the last change into the landing pool asks again too", () => {
  const lost = cases.filter((c) => c.name.endsWith("the payment amount is now public, ask again") && c.after.context.funds !== "transparent");
  assert.equal(lost.length, 5, "change back in Sapling, exact inputs, each side unknown, and Ironwood funds before NU8");
  for (const c of lost) assert.deepEqual(c.expect, paymentShown, c.name);
  for (const part of ["the change to Sapling is gone", "part of the change to Ironwood moves back", "the payment stays in its pool", "the payment doesn't cross", "the payment was public already"]) {
    const c = cases.find((x) => x.name.includes(part));
    assert.ok(c, part);
    assert.deepEqual(c.expect, recheck, c.name);
  }
});

test("when Sapling funds pay into Ironwood, it asks exactly when change starts or stops going to Ironwood", () => {
  const c = cases.find((x) => x.name.includes("everything spent now crosses"));
  assert.ok(c);
  const sets: Side["build"]["changePools"][] = [[], ["sapling"], ["ironwood"], ["sapling", "ironwood"]];
  for (const was of sets) for (const now of sets) {
    const before: Side = { ...c.before, build: { ...c.before.build, changePools: was } };
    const after: Side = { ...c.after, build: { ...c.after.build, changePools: now } };
    const [had, has] = [was?.includes("ironwood"), now?.includes("ironwood")];
    assert.deepEqual(shouldAskAgain(c.address, before, after), had === has ? recheck : has ? leaves : paymentShown, `${was} to ${now}`);
  }
});

test("change dropped as dust asks again like any other, and keeping it, however small, doesn't", () => {
  const dust = cases.find((c) => c.name.includes("below dust"));
  assert.ok(dust);
  assert.ok(dust.after.build.fee > dust.before.build.fee, "the dust goes to the fee");
  assert.deepEqual(dust.expect, paymentShown);
  const kept = structuredClone(dust.after);
  kept.build.changeOutputs = 1;
  kept.build.changePools = ["ironwood"];
  assert.deepEqual(shouldAskAgain(dust.address, dust.before, kept), recheck);
});
