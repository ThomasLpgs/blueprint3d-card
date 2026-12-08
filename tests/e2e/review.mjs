import { chromium } from "playwright-core";
// Lancé par tests/e2e/run.mjs (npm run test:e2e) : la page de démo est servie sur BASE.
const BASE = process.env.H3D_URL ?? "http://localhost:5199";
const CHANNEL = process.env.H3D_BROWSER ?? "msedge";

// Régressions corrigées lors de la relecture : clics perdus pendant les mises à jour de HA,
// type d'appareil inconnu, étages (suppression de pièce, import), export après import, Ctrl+Z après rattachement.
const browser = await chromium.launch({ channel: CHANNEL, headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
const check = (label, ok, extra = "") => console.log(`${ok ? "OK  " : "FAIL"} ${label} ${extra}`);
async function open(query) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/dev/index.html?plan=maison${query}`);
  await page.waitForTimeout(2500);
  return page;
}

// ---------- 1. Une mise à jour d'états sans changement visible ne recrée pas les boutons ----------
{
  const page = await open("");
  const same = await page.evaluate(() => {
    const c = document.querySelector("blueprint3d-card");
    const root = c.shadowRoot;
    const tile = root.querySelector(".stats [data-heat]");
    const person = root.querySelector(".persons .person");
    c.hass = { ...c._hass, states: { ...c._hass.states } };
    return { tile: !!tile && tile === root.querySelector(".stats [data-heat]"), person: !person || person === root.querySelector(".persons .person") };
  });
  check("tuile d'infos conservée entre deux mises à jour", same.tile);
  check("personnes conservées entre deux mises à jour", same.person);

  // ---------- 2. Type d'appareil inconnu : ignoré, l'objet reste visible ----------
  const view = await page.evaluate(() => {
    const c = document.querySelector("blueprint3d-card");
    const cfg = structuredClone(c.rawConfig);
    cfg.devices.push({ entity: "light.salon", type: "constructor", position: [1, 1] }, { entity: "", type: "truc", position: [2, 2] });
    c.setConfig(cfg);
    const added = c.views.slice(-2);
    return added.map((v) => ({ kind: v.kind, h: v.effectiveHeight }));
  });
  check("type inconnu remplacé par celui de l'entité", view[0].kind === "light" && view[1].kind === "sensor" && view.every((v) => Number.isFinite(v.h)), JSON.stringify(view));
  await page.close();
}

// ---------- 3. Étages ----------
{
  const page = await open("&levels&edit=plan");
  const res = await page.evaluate(() => {
    const c = document.querySelector("blueprint3d-card");
    const before = c.config.openings.length;
    c.setLevel(1);
    c.config.rooms.push({ name: "Test", x: 0, y: 0, w: 3, d: 3, level: 1 });
    c.editor.setData(c.planData());
    c.editor.sel = { kind: "room", index: c.config.rooms.length - 1 };
    c.editor.deleteSel();
    return { before, after: c.config.openings.length };
  });
  check("supprimer une pièce à l'étage garde les ouvertures des autres étages", res.before > 0 && res.after === res.before, JSON.stringify(res));

  const lvl = await page.evaluate(() => {
    const c = document.querySelector("blueprint3d-card");
    const before = c.level;
    c.applyImport({ rooms: [{ name: "Seule", x: 0, y: 0, w: 4, d: 3 }], height: 520, levels: [] });
    return { before, after: c.level, rooms: c.house.roomNames, exported: c.exportConfig().height };
  });
  check("import sans étages : retour au premier niveau", lvl.before === 1 && lvl.after === 0 && lvl.rooms.includes("Seule"), JSON.stringify(lvl));
  check("hauteur importée conservée à l'export", lvl.exported === 520, String(lvl.exported));

  // ---------- 4. Ctrl+Z après détachement / rattachement de la carte ----------
  const undone = await page.evaluate(() => {
    const c = document.querySelector("blueprint3d-card");
    const parent = c.parentNode;
    const next = c.nextSibling;
    c.remove();
    parent.insertBefore(c, next);
    const before = c.undoStack.length;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
    return { before, after: c.undoStack.length };
  });
  check("Ctrl+Z fonctionne après rattachement", undone.before > 0 && undone.after === undone.before - 1, JSON.stringify(undone));
  await page.close();
}

console.log(errors.length ? "ERREURS:\n" + errors.join("\n") : "aucune erreur console");
await browser.close();
