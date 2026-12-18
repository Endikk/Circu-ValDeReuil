import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "./lib.mjs";

// Petit constructeur de réseau : mètres autour de (49.27, 1.21)
const M = 1 / 111000;
let nid = 1;
const node = (dx, dy, tags) => ({
  type: "node", id: nid++, lat: 49.27 + dy * M, lon: 1.21 + (dx * M) / Math.cos((49.27 * Math.PI) / 180), ...(tags ? { tags } : {}),
});
const way = (nodes, tags = {}) => ({ type: "way", id: nid++, nodes: nodes.map((n) => n.id), tags: { highway: "residential", ...tags } });
const kinds = (r, k) => r.points.features.filter((f) => f.properties.kind === k);

// Carrefour en T : rue A (ouest-est) et rue B qui arrive du sud
function tJunction({ stopOnB = false, bTags = {}, aTags = {}, bOneway = false } = {}) {
  const w = node(-100, 0), c = node(0, 0), e = node(100, 0);
  const mid = node(0, -15, stopOnB ? { highway: "stop" } : undefined);
  const s = node(0, -100);
  return [w, c, e, mid, s,
    way([w, c, e], { name: "Rue A", ...aTags }),
    way(bOneway ? [c, mid, s] : [s, mid, c], { name: "Rue B", ...bTags })];
}

test("T sans panneau : priorité à droite probable", () => {
  const r = analyze(tJunction());
  const p = kinds(r, "priorite_droite");
  assert.equal(p.length, 1);
  assert.equal(p[0].properties.level, "probable");
  assert.match(p[0].properties.streets, /Rue A/);
  assert.match(p[0].properties.streets, /Rue B/);
});

test("T avec un stop à 15 m : pas de priorité à droite, un stop", () => {
  const r = analyze(tJunction({ stopOnB: true }));
  assert.equal(kinds(r, "priorite_droite").length, 0);
  assert.equal(kinds(r, "stop").length, 1);
});

test("route secondaire sans panneau : à vérifier", () => {
  const r = analyze(tJunction({ aTags: { highway: "secondary" } }));
  const p = kinds(r, "priorite_droite");
  assert.equal(p.length, 1);
  assert.equal(p[0].properties.level, "a_verifier");
});

test("route départementale (ref D) : à vérifier", () => {
  const r = analyze(tJunction({ aTags: { highway: "tertiary", ref: "D 6015" } }));
  assert.equal(kinds(r, "priorite_droite")[0].properties.level, "a_verifier");
});

test("priority_road=designated : pas de priorité à droite", () => {
  const r = analyze(tJunction({ aTags: { priority_road: "designated" } }));
  assert.equal(kinds(r, "priorite_droite").length, 0);
});

test("voie rapide : ignorée", () => {
  const r = analyze(tJunction({ aTags: { highway: "trunk" } }));
  assert.equal(kinds(r, "priorite_droite").length, 0);
});

test("rue B sens unique qui s'éloigne : une seule entrée, pas de conflit", () => {
  const r = analyze(tJunction({ bOneway: true, bTags: { oneway: "yes" }, aTags: { oneway: "yes" } }));
  assert.equal(kinds(r, "priorite_droite").length, 0);
});

test("croisement à feux : un feu, pas de priorité à droite", () => {
  const w = node(-100, 0), c = node(0, 0, { highway: "traffic_signals" }), e = node(100, 0), n = node(0, 100), s = node(0, -100);
  const r = analyze([w, c, e, n, s, way([w, c, e]), way([s, c, n])]);
  assert.equal(kinds(r, "feu").length, 1);
  assert.equal(kinds(r, "priorite_droite").length, 0);
});

test("rond-point : un rond-point avec ses sorties, pas de priorité à droite", () => {
  const ring = [node(20, 0), node(0, 20), node(-20, 0), node(0, -20)];
  const ringWay = way([...ring, ring[0]], { junction: "roundabout", name: "Rond-point X" });
  const spokes = [node(120, 0), node(0, 120), node(-120, 0)];
  const ways = [ringWay, way([spokes[0], ring[0]], { name: "Av 1" }), way([spokes[1], ring[1]], { name: "Av 2" }), way([spokes[2], ring[2]], { name: "Av 3" })];
  const r = analyze([...ring, ...spokes, ...ways]);
  const rb = kinds(r, "rond_point");
  assert.equal(rb.length, 1);
  assert.equal(rb[0].properties.exits, 3);
  assert.equal(kinds(r, "priorite_droite").length, 0);
});

test("passage piéton, passage à niveau et ralentisseur", () => {
  const a = node(-50, 0), x = node(0, 0, { highway: "crossing", crossing: "zebra" }), y = node(30, 0, { railway: "level_crossing" }), z = node(60, 0, { traffic_calming: "bump" }), b = node(100, 0);
  const r = analyze([a, x, y, z, b, way([a, x, y, z, b])]);
  assert.equal(kinds(r, "passage_pieton").length, 1);
  assert.equal(kinds(r, "passage_a_niveau").length, 1);
  assert.equal(kinds(r, "ralentisseur").length, 1);
  assert.equal(kinds(r, "priorite_droite").length, 0);
});

test("simple courbe : rien", () => {
  const a = node(0, 0), b = node(50, 10), c = node(100, 0);
  const r = analyze([a, b, c, way([a, b, c])]);
  assert.equal(r.points.features.length, 0);
});

// --- Filtrage des faux positifs ---

test("sortie de portail (impasse de 30 m) : ignorée", () => {
  const w = node(-100, 0), c = node(0, 0), e = node(100, 0), s = node(0, -30);
  const r = analyze([w, c, e, s, way([w, c, e], { name: "Rue A" }), way([c, s], { name: "Rue B" })]);
  assert.equal(kinds(r, "priorite_droite").length, 0);
});

test("impasse de 100 m : compte comme une vraie rue", () => {
  const w = node(-100, 0), c = node(0, 0), e = node(100, 0), s = node(0, -100);
  const r = analyze([w, c, e, s, way([w, c, e], { name: "Rue A" }), way([c, s], { name: "Rue B" })]);
  assert.equal(kinds(r, "priorite_droite").length, 1);
});

test("accès privé : ignoré", () => {
  const r = analyze(tJunction({ bTags: { access: "private" } }));
  assert.equal(kinds(r, "priorite_droite").length, 0);
});

test("rue sans nom : à vérifier, pas probable", () => {
  const w = node(-100, 0), c = node(0, 0), e = node(100, 0), s = node(0, -100);
  const r = analyze([w, c, e, s, way([w, c, e], { name: "Rue A" }), way([c, s])]);
  assert.equal(kinds(r, "priorite_droite")[0].properties.level, "a_verifier");
});

test("panneau à 45 m détecté, à 70 m non", () => {
  for (const [dist, expected] of [[45, 0], [70, 1]]) {
    const w = node(-100, 0), c = node(0, 0), e = node(100, 0), mid = node(0, -dist, { highway: "give_way" }), s = node(0, -150);
    const r = analyze([w, c, e, mid, s, way([w, c, e], { name: "Rue A" }), way([s, mid, c], { name: "Rue B" })]);
    assert.equal(kinds(r, "priorite_droite").length, expected, `panneau à ${dist} m`);
  }
});

test("panneau décrit par traffic_sign (sans highway) : détecté", () => {
  const w = node(-100, 0), c = node(0, 0), e = node(100, 0), mid = node(0, -20, { traffic_sign: "FR:AB4" }), s = node(0, -120);
  const r = analyze([w, c, e, mid, s, way([w, c, e], { name: "Rue A" }), way([s, mid, c], { name: "Rue B" })]);
  assert.equal(kinds(r, "priorite_droite").length, 0);
  assert.equal(kinds(r, "stop").length, 1);
});

test("rond-point découpé en 4 tronçons : un seul point, 3 sorties", () => {
  const ring = [node(20, 0), node(0, 20), node(-20, 0), node(0, -20)];
  const ringWays = ring.map((n, i) => way([n, ring[(i + 1) % 4]], { junction: "roundabout", name: "RP" }));
  const spokes = [node(120, 0), node(0, 120), node(-120, 0)];
  const arms = spokes.map((sp, i) => way([sp, ring[i]], { name: `Av ${i}` }));
  const r = analyze([...ring, ...spokes, ...ringWays, ...arms]);
  const rb = kinds(r, "rond_point");
  assert.equal(rb.length, 1);
  assert.equal(rb[0].properties.exits, 3);
});

test("la distance au centre est calculée", () => {
  const r = analyze(tJunction(), { center: { lat: 49.27, lon: 1.21 } });
  assert.ok(kinds(r, "priorite_droite")[0].properties.d <= 2);
});
