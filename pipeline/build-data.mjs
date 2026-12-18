// Récupère le réseau routier OSM autour de Val-de-Reuil via Overpass, l'analyse (priorités à droite,
// ronds-points, panneaux) et écrit les fichiers du site dans data/generated/.
import { writeFile, readFile, mkdir } from "node:fs/promises";
import { parse } from "yaml";
import { analyze, DRIVABLE } from "./lib.mjs";

// Plusieurs serveurs Overpass : si l'un refuse (surcharge, blocage), on essaie le suivant.
const ENDPOINTS = (process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]);
const UA = "Circu-ValDeReuil/0.1 (+https://github.com/Endikk/Circu-ValDeReuil)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function overpass(query) {
  let lastError;
  for (let round = 0; round < 3; round++) {
    for (const url of ENDPOINTS) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "User-Agent": UA },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(150_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        console.log(`OK via ${url}`);
        return json;
      } catch (e) {
        lastError = e;
        console.warn(`Echec ${url}: ${e.cause?.code ?? e.message}`);
      }
    }
    await sleep(15_000 * (round + 1));
  }
  throw lastError;
}

const CENTER = { lat: 49.2688, lon: 1.2125 };
const RADIUS_M = Number(process.env.RADIUS_M ?? 15000);

// Routes carrossables + tous leurs noeuds (avec étiquettes : stop, cédez, feux, passages piétons...)
const classes = [...DRIVABLE].join("|");
const query = `[out:json][timeout:180][maxsize:1073741824];
way(around:${RADIUS_M},${CENTER.lat},${CENTER.lon})["highway"~"^(${classes})$"]->.r;
(.r; >;);
out body qt;`;

const { elements } = await overpass(query);
const { roads, points, counts, levels } = analyze(elements, { center: CENTER });

// Points validés à la main (data/curated/points.yml) : ajoutés tels quels, jamais écrasés
const manual = parse(await readFile("data/curated/points.yml", "utf8")) ?? [];
for (const m of manual) {
  points.features.push({
    type: "Feature",
    geometry: { type: "Point", coordinates: [m.lon, m.lat] },
    properties: {
      id: m.id ?? `manuel-${points.features.length}`,
      kind: m.kind ?? "piege",
      level: m.niveau ?? "piege",
      title: m.titre ?? "Point d'attention",
      streets: m.rue ?? "",
      note: m.note ?? "",
    },
  });
  counts[m.kind ?? "piege"] = (counts[m.kind ?? "piege"] ?? 0) + 1;
}

const meta = { generated: new Date().toISOString(), center: [CENTER.lon, CENTER.lat], radiusM: RADIUS_M, counts, levels };

await mkdir("data/generated", { recursive: true });
await writeFile("data/generated/roads.geojson", JSON.stringify(roads));
await writeFile("data/generated/points.geojson", JSON.stringify(points));
await writeFile("data/generated/meta.json", JSON.stringify(meta));
// Petit fichier suivi par git : il garde le dépôt actif (GitHub coupe les crons après 60 jours sans activité)
await writeFile("data/last-update.json", JSON.stringify({ generated: meta.generated, counts, levels }, null, 2) + "\n");
console.log("Termine :", counts, `${roads.features.length} routes`);
