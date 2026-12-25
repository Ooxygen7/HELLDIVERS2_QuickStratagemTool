import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "ui", "index.html"), "utf8");
const start = source.indexOf("function normalizeOcrText(value)");
const end = source.indexOf("let isMacroRunning", start);

assert.notEqual(start, -1, "could not find the OCR matcher in index.html");
assert.notEqual(end, -1, "could not find the OCR matcher end marker");

const matcherSource = source.slice(start, end);

function matcherContext({ stratagems, maxSlots = 4, loadout = [] }) {
  const context = vm.createContext({ console });
  vm.runInContext(
    `
      let stratagemDB = ${JSON.stringify(stratagems)};
      let maxSlots = ${maxSlots};
      let activeLoadout = ${JSON.stringify(loadout)};
      let overlaySelectedIndex = -1;
      let committed = false;
      function commitLoadoutChange() { committed = true; }
      ${matcherSource}
    `,
    context,
    { filename: "index.html:ocr-matcher" },
  );
  return context;
}

function evaluate(context, expression) {
  return vm.runInContext(expression, context, { filename: "ocr-matcher-regression" });
}

// Real Chinese labels from the in-game list must survive normalization and
// match independently even when OCR returns several lines at once.
{
  const terms = [
    "\u8f68\u9053380MM\u9ad8\u7206\u5f39\u706b\u529b\u7f51",
    "\u5b9a\u5411\u62a4\u76fe",
    "\u201c\u98de\u9e70\u201d500KG\u70b8\u5f39",
    "\u8f68\u9053\u70ae\u653b\u51fb",
    "\u673a\u67aa",
  ];
  const context = matcherContext({
    maxSlots: terms.length,
    stratagems: terms.map((term, index) => ({ id: `real-${index}`, grp: "support", ocr: [term] })),
  });
  assert.deepEqual(
    JSON.parse(
      evaluate(
        context,
        `JSON.stringify(matchOcrStratagems(${JSON.stringify(terms.join("\n"))}).map(item => item.id))`,
      ),
    ),
    terms.map((_, index) => `real-${index}`),
  );
}

// Intentional legacy rule 1: a partial term never falls through to fuzzy matching.
{
  const context = matcherContext({
    stratagems: [{ id: "alpha", grp: "support", ocr: ["Alpha"] }],
  });
  assert.deepEqual(
    JSON.parse(evaluate(context, "JSON.stringify(matchOcrStratagems('Alph').map(item => item.id))")),
    [],
  );
}

// Newly bundled stratagem terms must resolve directly from the in-game Chinese label.
{
  const context = matcherContext({
    stratagems: [{ id: "wpn_meltagun", grp: "support", ocr: ["热熔枪"] }],
  });
  assert.deepEqual(
    JSON.parse(
      evaluate(context, "JSON.stringify(matchOcrStratagems('热熔枪').map(item => item.id))"),
    ),
    ["wpn_meltagun"],
  );
}

// Exact rows are excluded from scoring. Preserve their positions in the final loadout.
{
  const context = matcherContext({
    stratagems: [
      { id: "alpha", grp: "support", ocr: ["Alpha"] },
      { id: "beta", grp: "support", ocr: ["Bettor"] },
    ],
  });
  evaluate(
    context,
    `
      const originalScore = scoreStratagemAgainstOcr;
      globalThis.capturedFuzzyLines = [];
      scoreStratagemAgainstOcr = (entry, lines) => {
        capturedFuzzyLines.push([...lines]);
        return originalScore(entry, lines);
      };
      matchOcrStratagems('Alpha\\nBettar');
    `,
  );
  assert.deepEqual(
    JSON.parse(evaluate(context, "JSON.stringify(capturedFuzzyLines[1])")),
    ["bettar"],
  );
  assert.equal(
    evaluate(
      context,
      "scoreStratagemAgainstOcr(getOcrEntries().find(entry => entry.strat.id === 'beta'), ['bettar']).firstIndex",
    ),
    0,
  );
}

// Intentional legacy rule 3: clear unlocked slots before returning no-space.
{
  const context = matcherContext({
    stratagems: [],
    maxSlots: 2,
    loadout: [
      { locked: false, strat: { id: "old-unlocked" } },
      { locked: true, strat: { id: "locked" } },
    ],
  });
  const result = JSON.parse(
    evaluate(
      context,
      "JSON.stringify(applyOcrLoadout([{ id: 'new-a' }, { id: 'new-b' }]))",
    ),
  );
  assert.deepEqual(result, { ok: false, reason: "no-space", count: 0 });
  assert.equal(evaluate(context, "activeLoadout[0].strat"), null);
  assert.equal(evaluate(context, "activeLoadout[1].strat.id"), "locked");
}

// The in-game labels omit the model numbers that appear in the library.
{
  const begin = source.indexOf("const defaultStratagemDB = [");
  const end = source.indexOf("let stratagemDB", begin);
  const stratagems = vm.runInNewContext(source.slice(begin, end) + "\ndefaultStratagemDB;");
  const ctx = matcherContext({ stratagems });
  const found = evaluate(ctx, 'matchOcrStratagems("石焚器\\n破盾器")');
  assert.deepEqual(Array.from(found, item => item.id), ["wpn_stone_burner", "wpn_shield_piercer"]);
  const ids = text => Array.from(evaluate(ctx, `matchOcrStratagems(${JSON.stringify(text)})`), item => item.id);
  const napalm = "“秃鹫”凝固汽油弹火力网";
  const nuke = "“秃鹫”迷你核打击";
  assert.deepEqual(ids([napalm, nuke, "轨道凝固汽油弹火力网", "“飞鹰”凝固汽油弹空袭"].join("\n")),
    ["buzzard_napalm", "buzzard_mini_nuke", "orb_napalm", "eagle_napalm"]);
  assert.deepEqual(ids("秃鹫迷你核打击"), ["buzzard_mini_nuke"]);
  assert.deepEqual(ids("秃鹰凝固汽油弹火力网"), ["buzzard_napalm"]);
  assert.deepEqual(ids("轨道凝固汽油弹火力冈"), ["orb_napalm"]);
  assert.deepEqual(ids("秃鹰凝固汽油弹火力网\n轨道凝固汽油弹火力冈"), ["buzzard_napalm", "orb_napalm"]);
  assert.deepEqual(ids("机枪\n“秃鹫”迷你核打击\n秃鹰凝固汽油弹火力网"),
    ["wpn_mg", "buzzard_mini_nuke", "buzzard_napalm"]);
}

console.log("OCR matcher legacy-regression tests passed.");
