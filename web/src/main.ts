import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

// Centre d'examen : voie des Clouets, Val-de-Reuil (approximatif, à affiner)
const CENTER: [number, number] = [1.2125, 49.2688];

const map = new maplibregl.Map({
  container: "map",
  center: CENTER,
  zoom: 12,
  style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#f4f1ea" } }] },
});

const status = document.getElementById("status")!;

map.on("load", async () => {
  try {
    const res = await fetch("./points.geojson");
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    map.addSource("points", { type: "geojson", data });
    map.addLayer({
      id: "points",
      type: "circle",
      source: "points",
      paint: { "circle-radius": 6, "circle-color": "#d62828", "circle-stroke-width": 1, "circle-stroke-color": "#fff" },
    });
    status.textContent = `${data.features.length} points d'attention`;
  } catch {
    status.textContent = "Pas encore de données : lance « npm run data ».";
  }
});
