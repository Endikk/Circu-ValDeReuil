// Récupère les carrefours OSM autour de Val-de-Reuil via Overpass et écrit data/generated/points.geojson.
// Étape suivante : détection des priorités à droite (carrefours >= 3 branches sans stop/cédez/feu/route prioritaire, hors rond-point).
import { writeFile, mkdir } from "node:fs/promises";

const OVERPASS = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
const [lat, lon, radius] = [49.2688, 1.2125, 15000];

const query = `[out:json][timeout:120];
(
  node(around:${radius},${lat},${lon})["highway"~"^(stop|give_way|traffic_signals)$"];
  way(around:${radius},${lat},${lon})["junction"~"^(roundabout|circular)$"];
);
out center;`;

const res = await fetch(OVERPASS, { method: "POST", body: new URLSearchParams({ data: query }) });
if (!res.ok) throw new Error(`Overpass ${res.status}`);
const { elements } = await res.json();

const features = elements.map((e) => ({
  type: "Feature",
  properties: { id: `${e.type}/${e.id}`, type: e.tags?.highway ?? e.tags?.junction ?? "autre" },
  geometry: { type: "Point", coordinates: [e.lon ?? e.center.lon, e.lat ?? e.center.lat] },
}));

await mkdir("data/generated", { recursive: true });
await writeFile("data/generated/points.geojson", JSON.stringify({ type: "FeatureCollection", features }));
console.log(`${features.length} éléments écrits`);
