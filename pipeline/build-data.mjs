// Récupère les carrefours OSM autour de Val-de-Reuil via Overpass et écrit data/generated/points.geojson.
// Étape suivante : détection des priorités à droite (carrefours >= 3 branches sans stop/cédez/feu/route prioritaire, hors rond-point).
import { writeFile, mkdir } from "node:fs/promises";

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

const [lat, lon, radius] = [49.2688, 1.2125, 15000];

const query = `[out:json][timeout:120];
(
  node(around:${radius},${lat},${lon})["highway"~"^(stop|give_way|traffic_signals)$"];
  way(around:${radius},${lat},${lon})["junction"~"^(roundabout|circular)$"];
);
out center;`;

const { elements } = await overpass(query);

const features = elements.map((e) => ({
  type: "Feature",
  properties: { id: `${e.type}/${e.id}`, type: e.tags?.highway ?? e.tags?.junction ?? "autre" },
  geometry: { type: "Point", coordinates: [e.lon ?? e.center.lon, e.lat ?? e.center.lat] },
}));

await mkdir("data/generated", { recursive: true });
await writeFile("data/generated/points.geojson", JSON.stringify({ type: "FeatureCollection", features }));
console.log(`${features.length} éléments écrits`);
