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
const CALM = new Set(["residential", "living_street", "unclassified", "tertiary", "tertiary_link"]);

const SIGN_NODES = { stop: "stop", give_way: "cedez", traffic_signals: "feu" };
const PRIORITY_ROAD = new Set(["designated", "yes", "yes_unposted"]);
const SIGN_DISTANCE_M = 30;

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

const isRoundabout = (w) => w.tags.junction === "roundabout" || w.tags.junction === "circular";
const isClosed = (w) => w.nodes.length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];

export function analyze(elements) {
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

  // Panneau (stop, cédez, feu) sur une branche, dans les 30 m
  function signOnBranch(id, b) {
    const w = usable[b.wi];
    const n = w.nodes.length;
    const closed = isClosed(w);
    let prev = nodes.get(id);
    let acc = 0;
    let j = b.j;
    for (let k = 0; k < n; k++) {
      const nid = w.nodes[j];
      const cur = nodes.get(nid);
      acc += distance(prev, cur);
      if (acc > SIGN_DISTANCE_M) return false;
      if (SIGN_NODES[cur.tags?.highway]) return true;
      const others = new Set((inc.get(nid) ?? []).map((x) => x.wi));
      if (others.size > 1) return false; // autre carrefour : stop
      prev = cur;
      j += b.s;
      if (closed) {
        if (j < 0) j = n - 2;
        if (j >= n - 1) j = 0;
      } else if (j < 0 || j >= n) return false;
    }
    return false;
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
    if (t.highway === "mini_roundabout") push("rond_point", "info", "Mini rond-point", { exits: 0 });
    if (t.highway === "crossing" && t.crossing !== "traffic_signals" && t.crossing !== "unmarked") {
      push("passage_pieton", "info", "Passage piéton");
    }
    if (t.railway === "level_crossing") push("passage_a_niveau", "info", "Passage à niveau");
    if (t.traffic_calming) push("ralentisseur", "info", "Ralentisseur");
  }

  // 2. Ronds-points
  usable.forEach((w, wi) => {
    if (!isRoundabout(w)) return;
    const ids = w.nodes.slice(0, isClosed(w) ? -1 : undefined);
    const lat = ids.reduce((s, id) => s + nodes.get(id).lat, 0) / ids.length;
    const lon = ids.reduce((s, id) => s + nodes.get(id).lon, 0) / ids.length;
    let exits = 0;
    for (const id of ids) {
      for (const b of branchesAt(id)) if (b.wi !== wi) exits++;
    }
    points.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [r5(lon), r5(lat)] },
      properties: {
        id: `w${w.id}`, kind: "rond_point", level: "info",
        title: "Rond-point", streets: streetsOf(ids, wi), exits,
      },
    });
  });

  // 3. Priorités à droite probables
  for (const [id, list] of inc) {
    const node = nodes.get(id);
    const wayIdx = new Set(list.map((x) => x.wi));
    if (wayIdx.size < 2) continue; // simple courbe ou bout de route
    if (SIGN_NODES[node.tags?.highway]) continue;
    const ws = [...wayIdx].map((wi) => usable[wi]);
    if (ws.some(isRoundabout)) continue;
    if (ws.some((w) => FAST.has(w.tags.highway))) continue;
    if (ws.some((w) => PRIORITY_ROAD.has(w.tags.priority_road))) continue;

    const branches = branchesAt(id);
    if (branches.length < 3) continue;
    if (branches.filter((b) => b.entry).length < 2) continue;
    if (branches.some((b) => signOnBranch(id, b))) continue;

    const calm = ws.every((w) => CALM.has(w.tags.highway) && !/^[DNA]\s?\d/.test(w.tags.ref ?? ""));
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
  for (const p of points) counts[p.properties.kind] = (counts[p.properties.kind] ?? 0) + 1;

  return {
    roads: { type: "FeatureCollection", features: roads },
    points: { type: "FeatureCollection", features: points },
    counts,
  };
}
