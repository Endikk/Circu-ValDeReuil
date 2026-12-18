// Analyse des données OpenStreetMap : routes, panneaux, ronds-points et priorités à droite.
// Fonction pure : prend les éléments Overpass, renvoie des GeoJSON. Testable sans réseau.

export const DRIVABLE = new Set([
  "motorway", "motorway_link", "trunk", "trunk_link",
  "primary", "primary_link", "secondary", "secondary_link",
  "tertiary", "tertiary_link", "unclassified", "residential", "living_street",
]);

// Classes pour lesquelles on ne cherche pas de priorité à droite (voies rapides)
const FAST = new Set(["motorway", "motorway_link", "trunk", "trunk_link"]);
// Classes "calmes" : un carrefour entre elles sans panneau est très probablement à priorité à droite
const CALM = new Set(["residential", "living_street", "unclassified", "tertiary"]);

const SIGN_NODES = { stop: "stop", give_way: "cedez", traffic_signals: "feu" };
const PRIORITY_ROAD = new Set(["designated", "yes", "yes_unposted"]);
const SIGN_DISTANCE_M = 50;   // panneau cherché sur chaque branche, jusqu'à cette distance du carrefour
const STUB_MAX_M = 50;        // une branche qui finit en impasse avant cette longueur = sortie de portail, ignorée
const PRIVATE = new Set(["private", "no", "customers", "delivery", "permit", "agricultural", "forestry"]);
const SIGN_TAG = /stop|give_way|yield|FR:AB3a|FR:AB4/i;

const r5 = (v) => Math.round(v * 1e5) / 1e5;

export function distance(a, b) {
  const rad = Math.PI / 180;
  const dx = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const dy = (b.lat - a.lat) * rad;
  return 6371000 * Math.hypot(dx, dy);
}

function onewayOf(tags) {
  if (tags.junction === "roundabout" || tags.junction === "circular") return 1;
  const o = tags.oneway;
  if (o === "yes" || o === "true" || o === "1") return 1;
  if (o === "-1" || o === "reverse") return -1;
  if (tags.highway === "motorway" || tags.highway === "motorway_link") return 1;
  return 0;
}

// Voie fermée au public (sortie de propriété, chemin privé...) : ne compte pas comme une vraie branche
const blocked = (w) => PRIVATE.has(w.tags.access) || PRIVATE.has(w.tags.motor_vehicle) || PRIVATE.has(w.tags.vehicle);
const hasSign = (t) => !!t && (!!SIGN_NODES[t.highway] || (!t.highway && SIGN_TAG.test(t.traffic_sign ?? "")));

const isRoundabout = (w) => w.tags.junction === "roundabout" || w.tags.junction === "circular";
const isClosed = (w) => w.nodes.length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];

export function analyze(elements, { center } = {}) {
  const nodes = new Map();
  const ways = [];
  for (const e of elements) {
    if (e.type === "node") nodes.set(e.id, e);
    else if (e.type === "way" && e.tags && DRIVABLE.has(e.tags.highway)) ways.push(e);
  }
  const usable = ways.filter((w) => w.nodes.every((id) => nodes.has(id)));

  // noeud -> liste des (voie, position)
  const inc = new Map();
  usable.forEach((w, wi) => {
    const last = isClosed(w) ? w.nodes.length - 1 : w.nodes.length;
    for (let i = 0; i < last; i++) {
      const id = w.nodes[i];
      if (!inc.has(id)) inc.set(id, []);
      inc.get(id).push({ wi, i });
    }
  });

  const streetsOf = (nodeIds, excludeWi) => {
    const names = new Set();
    for (const id of nodeIds) {
      for (const { wi } of inc.get(id) ?? []) {
        if (wi === excludeWi) continue;
        const t = usable[wi].tags;
        const n = t.name ?? t.ref;
        if (n) names.add(n);
      }
    }
    return [...names].slice(0, 4).join(", ");
  };

  // Branches partant d'un noeud
  function branchesAt(id) {
    const out = [];
    for (const { wi, i } of inc.get(id) ?? []) {
      const w = usable[wi];
      const n = w.nodes.length;
      const closed = isClosed(w);
      const ow = onewayOf(w.tags);
      const step = (s) => {
        let j = i + s;
        if (closed) {
          if (j < 0) j = n - 2;
          if (j >= n - 1) j = 0;
        } else if (j < 0 || j >= n) return;
        // s=+1 : branche vers le noeud suivant, le trafic arrive en sens inverse du sens de la voie
        const entry = s === 1 ? ow !== 1 : ow !== -1;
        out.push({ wi, i, s, j, entry });
      };
      step(1);
      step(-1);
    }
    return out;
  }

  // Parcourt une branche depuis le carrefour : panneau dans les 50 m ? impasse courte (sortie de portail) ?
  function walkBranch(id, b) {
    const w = usable[b.wi];
    const n = w.nodes.length;
    const closed = isClosed(w);
    let prev = nodes.get(id);
    let acc = 0;
    let j = b.j;
    let sign = false;
    for (let k = 0; k < n; k++) {
      const nid = w.nodes[j];
      const cur = nodes.get(nid);
      acc += distance(prev, cur);
      if (acc > SIGN_DISTANCE_M && acc > STUB_MAX_M) return { sign, stub: false };
      if (acc <= SIGN_DISTANCE_M && hasSign(cur.tags)) sign = true;
      const others = new Set((inc.get(nid) ?? []).map((x) => x.wi));
      if (others.size > 1) return { sign, stub: false }; // on arrive à un autre carrefour
      prev = cur;
      j += b.s;
      if (closed) {
        if (j < 0) j = n - 2;
        if (j >= n - 1) j = 0;
      } else if (j < 0 || j >= n) return { sign, stub: acc < STUB_MAX_M }; // fin de la voie : impasse
    }
    return { sign, stub: false };
  }

  const points = [];

  // 1. Panneaux et équipements portés par les noeuds des routes
  for (const id of inc.keys()) {
    const node = nodes.get(id);
    const t = node.tags ?? {};
    const base = { id: `n${id}`, streets: streetsOf([id]) };
    const geom = { type: "Point", coordinates: [r5(node.lon), r5(node.lat)] };
    const push = (kind, level, title, extra = {}) =>
      points.push({ type: "Feature", geometry: geom, properties: { ...base, kind, level, title, ...extra } });

    if (SIGN_NODES[t.highway]) {
      const kind = SIGN_NODES[t.highway];
      push(kind, "info", { stop: "Stop", cedez: "Cédez le passage", feu: "Feu tricolore" }[kind]);
    }
    if (!t.highway && SIGN_TAG.test(t.traffic_sign ?? "")) {
      const isStop = /stop|FR:AB4/i.test(t.traffic_sign);
      push(isStop ? "stop" : "cedez", "info", isStop ? "Stop" : "Cédez le passage");
    }
    if (t.highway === "mini_roundabout") push("rond_point", "info", "Mini rond-point", { exits: 0 });
    if (t.highway === "crossing" && t.crossing !== "traffic_signals" && t.crossing !== "unmarked") {
      push("passage_pieton", "info", "Passage piéton");
    }
    if (t.railway === "level_crossing") push("passage_a_niveau", "info", "Passage à niveau");
    if (t.traffic_calming) push("ralentisseur", "info", "Ralentisseur");
  }

  // 2. Ronds-points : OSM découpe souvent un anneau en plusieurs tronçons. On regroupe ceux qui se touchent.
  const ringIdx = usable.map((w, wi) => (isRoundabout(w) ? wi : -1)).filter((wi) => wi >= 0);
  const parent = new Map(ringIdx.map((wi) => [wi, wi]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const ringOfNode = new Map();
  for (const wi of ringIdx) {
    for (const id of usable[wi].nodes) {
      if (ringOfNode.has(id)) parent.set(find(wi), find(ringOfNode.get(id)));
      else ringOfNode.set(id, wi);
    }
  }
  const groups = new Map();
  for (const wi of ringIdx) {
    const root = find(wi);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(wi);
  }
  for (const members of groups.values()) {
    const memberSet = new Set(members);
    const ids = [...new Set(members.flatMap((wi) => usable[wi].nodes))];
    const lat = ids.reduce((sum, id) => sum + nodes.get(id).lat, 0) / ids.length;
    const lon = ids.reduce((sum, id) => sum + nodes.get(id).lon, 0) / ids.length;
    // Sorties : directions (depuis le centre) des branches qui quittent l'anneau, regroupées à 25 degrés
    const bearings = [];
    for (const id of ids) {
      for (const b of branchesAt(id)) {
        if (memberSet.has(b.wi)) continue;
        const to = nodes.get(usable[b.wi].nodes[b.j]);
        bearings.push((Math.atan2((to.lon - lon) * Math.cos((lat * Math.PI) / 180), to.lat - lat) * 180) / Math.PI + 360);
      }
    }
    const sorted = bearings.map((x) => x % 360).sort((x, y) => x - y);
    let exits = sorted.length === 0 ? 0 : 1;
    for (let k = 1; k < sorted.length; k++) if (sorted[k] - sorted[k - 1] > 25) exits++;
    if (sorted.length > 1 && 360 - sorted[sorted.length - 1] + sorted[0] <= 25) exits--;
    points.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [r5(lon), r5(lat)] },
      properties: {
        id: `w${usable[members[0]].id}`, kind: "rond_point", level: "info",
        title: "Rond-point", streets: streetsOf(ids, -1), exits: Math.max(exits, 0),
      },
    });
  }

  // 3. Priorités à droite probables
  for (const [id, list] of inc) {
    const node = nodes.get(id);
    const wayIdx = new Set(list.map((x) => x.wi));
    if (wayIdx.size < 2) continue; // simple courbe ou bout de route
    if (hasSign(node.tags)) continue;
    const ws = [...wayIdx].map((wi) => usable[wi]);
    if (ws.some(isRoundabout)) continue;
    if (ws.some((w) => FAST.has(w.tags.highway))) continue;
    if (ws.some((w) => PRIORITY_ROAD.has(w.tags.priority_road))) continue;

    // Branches réelles : ni voie fermée au public, ni sortie de portail (impasse de moins de 50 m)
    const real = [];
    for (const b of branchesAt(id)) {
      const w = usable[b.wi];
      if (blocked(w)) continue;
      const walk = walkBranch(id, b);
      if (walk.stub) continue;
      real.push({ ...b, ...walk, tags: w.tags });
    }
    if (real.length < 3) continue;
    if (real.filter((b) => b.entry).length < 2) continue;
    if (real.some((b) => b.sign)) continue; // un stop, cédez ou feu : ce n'est plus une priorité à droite

    const calm = real.every(
      (b) => CALM.has(b.tags.highway) && !/^[DNA]\s?\d/.test(b.tags.ref ?? "") && !!(b.tags.name ?? b.tags.ref),
    );
    points.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [r5(node.lon), r5(node.lat)] },
      properties: {
        id: `n${id}`, kind: "priorite_droite",
        level: calm ? "probable" : "a_verifier",
        title: "Priorité à droite",
        streets: streetsOf([id]),
      },
    });
  }

  // Distance au centre d'examen, pour filtrer l'affichage par zone
  if (center) {
    for (const f of points) {
      const [lon, lat] = f.geometry.coordinates;
      f.properties.d = Math.round(distance(center, { lat, lon }));
    }
  }

  const roads = usable.map((w) => ({
    type: "Feature",
    geometry: { type: "LineString", coordinates: w.nodes.map((id) => [r5(nodes.get(id).lon), r5(nodes.get(id).lat)]) },
    properties: {
      name: w.tags.name ?? w.tags.ref ?? "",
      hw: w.tags.highway,
      ...(w.tags.maxspeed ? { ms: w.tags.maxspeed } : {}),
    },
  }));

  const counts = {};
  const levels = {};
  for (const p of points) {
    counts[p.properties.kind] = (counts[p.properties.kind] ?? 0) + 1;
    if (p.properties.kind === "priorite_droite") levels[p.properties.level] = (levels[p.properties.level] ?? 0) + 1;
  }

  return {
    roads: { type: "FeatureCollection", features: roads },
    points: { type: "FeatureCollection", features: points },
    counts,
    levels,
  };
}
