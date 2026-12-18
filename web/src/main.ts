import maplibregl from "maplibre-gl";
import type { ExpressionSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

type Kind =
  | "priorite_droite" | "rond_point" | "stop" | "cedez" | "feu"
  | "passage_a_niveau" | "passage_pieton" | "ralentisseur" | "piege";

interface KindInfo { label: string; color: string; visible: boolean; size: number; advice: string }

const KINDS: Record<Kind, KindInfo> = {
  piege: {
    label: "Pièges signalés", color: "#f72585", visible: true, size: 1.5,
    advice: "Point signalé à la main : sois particulièrement attentif ici.",
  },
  priorite_droite: {
    label: "Priorité à droite", color: "#e63946", visible: true, size: 1.2,
    advice: "Aucun panneau détecté : priorité à droite. Ralentis avant le carrefour, regarde à droite et à gauche, et cède le passage aux véhicules qui viennent de ta droite.",
  },
  rond_point: {
    label: "Ronds-points", color: "#7b2cbf", visible: true, size: 1.1,
    advice: "Cède le passage aux véhicules déjà engagés sur l'anneau (sauf signalisation contraire). Mets ton clignotant à droite avant ta sortie.",
  },
  stop: {
    label: "Stops", color: "#212529", visible: true, size: 1,
    advice: "Arrêt complet obligatoire, même si la route est libre. S'arrêter derrière la ligne. Ne pas s'arrêter est une faute éliminatoire.",
  },
  cedez: {
    label: "Cédez le passage", color: "#f77f00", visible: true, size: 1,
    advice: "Ralentis, regarde, et laisse passer les véhicules de la route prioritaire.",
  },
  feu: {
    label: "Feux tricolores", color: "#2a9d8f", visible: true, size: 1,
    advice: "Anticipe le feu orange. Griller un feu rouge est une faute éliminatoire.",
  },
  passage_a_niveau: {
    label: "Passages à niveau", color: "#ffbe0b", visible: true, size: 1.3,
    advice: "Ne t'engage pas si tu ne peux pas dégager la voie de l'autre côté. Respecte feux et barrières.",
  },
  passage_pieton: {
    label: "Passages piétons", color: "#4361ee", visible: false, size: 0.8,
    advice: "Cède le passage à tout piéton engagé ou qui s'apprête à traverser.",
  },
  ralentisseur: {
    label: "Ralentisseurs", color: "#8d99ae", visible: false, size: 0.8,
    advice: "Ralentis à l'approche.",
  },
};
const ORDER = Object.keys(KINDS) as Kind[];

interface Meta { generated: string; center: [number, number]; radiusM: number; counts: Partial<Record<Kind, number>> }

// Orthophotos de l'IGN (Géoplateforme), Licence Ouverte
const IGN_SATELLITE =
  "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}";

const FALLBACK_CENTER: [number, number] = [1.2125, 49.2688];

const map = new maplibregl.Map({
  container: "map",
  center: FALLBACK_CENTER,
  zoom: 12.5,
  style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#f4f1ea" } }] },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: true, positionOptions: { enableHighAccuracy: true } }), "bottom-right");
map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

const panel = document.getElementById("panel")!;
const status = document.getElementById("status")!;
const list = document.getElementById("kinds")!;
const toggle = document.getElementById("toggle")!;
const zoneSelect = document.getElementById("zone") as HTMLSelectElement;
const verifyBox = document.getElementById("verify") as HTMLInputElement;

if (window.matchMedia("(max-width: 640px)").matches) panel.classList.add("collapsed");
toggle.addEventListener("click", () => {
  const collapsed = panel.classList.toggle("collapsed");
  toggle.setAttribute("aria-expanded", String(!collapsed));
});

const byClass = (v: number[]): ExpressionSpecification =>
  ["match", ["get", "hw"],
    ["motorway", "trunk"], v[0], ["motorway_link", "trunk_link", "primary_link"], v[1],
    "primary", v[1], ["secondary", "secondary_link"], v[2], ["tertiary", "tertiary_link"], v[3],
    v[4]] as ExpressionSpecification;

let radiusM = 10000;
let showVerify = true;

// Filtre d'un calque : type, zone autour du centre d'examen, et option « à vérifier »
function filterFor(kind: Kind): ExpressionSpecification {
  const f: unknown[] = ["all", ["==", ["get", "kind"], kind]];
  if (radiusM > 0) f.push(["<=", ["coalesce", ["get", "d"], 0], radiusM]);
  if (kind === "priorite_droite" && !showVerify) f.push(["!=", ["get", "level"], "a_verifier"]);
  return f as ExpressionSpecification;
}

function popupContent(p: Record<string, string | number>): HTMLElement {
  const kind = p.kind as Kind;
  const el = document.createElement("div");
  el.className = "popup";
  const add = (tag: string, text: string, cls?: string) => {
    const n = document.createElement(tag);
    n.textContent = text;
    if (cls) n.className = cls;
    el.appendChild(n);
    return n;
  };
  add("h2", String(p.title));
  if (p.level === "a_verifier") add("span", "À vérifier sur place", "badge verifier");
  else if (p.level === "probable") add("span", "Probable (déduit des données)", "badge");
  else if (p.level === "verifie") add("span", "Vérifié", "badge");
  else if (p.level === "piege") add("span", "Piège signalé", "badge piege");
  if (p.streets) add("p", String(p.streets), "streets");
  if (kind === "rond_point" && Number(p.exits) > 0) add("p", `Environ ${p.exits} sorties.`);
  if (p.level === "a_verifier") {
    add("p", "Aucun panneau détecté, mais une route plus importante passe ici : elle est peut-être prioritaire. Regarde bien les panneaux. Sans panneau, applique la priorité à droite.");
  } else {
    add("p", KINDS[kind].advice);
  }
  if (p.note) add("p", String(p.note));
  return el;
}

function linksFor(el: HTMLElement, lngLat: maplibregl.LngLat, id: string) {
  const links = document.createElement("p");
  links.className = "links";
  const a = (href: string, text: string) => {
    const x = document.createElement("a");
    x.href = href; x.target = "_blank"; x.rel = "noopener"; x.textContent = text;
    links.appendChild(x);
  };
  a(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lngLat.lat},${lngLat.lng}`, "Voir la rue");
  const report = new URL("https://github.com/Endikk/Circu-ValDeReuil/issues/new");
  report.searchParams.set("title", `Correction du point ${id}`);
  report.searchParams.set(
    "body",
    `Point : ${id}\nPosition : ${lngLat.lat.toFixed(5)}, ${lngLat.lng.toFixed(5)}\n\nCe qui est faux ou à ajouter :\n`,
  );
  a(report.toString(), "Corriger ce point");
  if (/^[nw]\d+$/.test(id)) a(`https://www.openstreetmap.org/${id[0] === "n" ? "node" : "way"}/${id.slice(1)}`, "Voir sur OSM");
  el.appendChild(links);
}

map.on("load", async () => {
  try {
    const [roads, points, meta] = await Promise.all([
      fetch("./roads.geojson").then((r) => r.json()),
      fetch("./points.geojson").then((r) => r.json()),
      fetch("./meta.json").then((r) => r.json() as Promise<Meta>),
    ]);

    map.addSource("roads", { type: "geojson", data: roads });
    map.addSource("points", { type: "geojson", data: points });

    map.addSource("sat", {
      type: "raster", tiles: [IGN_SATELLITE], tileSize: 256, maxzoom: 19, attribution: "Orthophotos © IGN",
    });
    map.addLayer({ id: "sat", type: "raster", source: "sat", layout: { visibility: "none" } });

    map.addLayer({
      id: "roads-casing", type: "line", source: "roads",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#bdb6a4", "line-width": ["interpolate", ["linear"], ["zoom"], 10, byClass([2.5, 2, 1.6, 1.2, 0.8]), 17, byClass([16, 14, 12, 10, 8])] },
    });
    map.addLayer({
      id: "roads", type: "line", source: "roads",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["match", ["get", "hw"],
          ["motorway", "trunk", "motorway_link", "trunk_link"], "#e9a35c",
          ["primary", "primary_link"], "#f6c86b", ["secondary", "secondary_link"], "#fbe29a", "#ffffff"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, byClass([1.6, 1.2, 1, 0.7, 0.4]), 17, byClass([13, 11, 9, 7.5, 6])],
      },
    });

    // Un calque par type de point, les plus importants dessinés en dernier
    for (const kind of [...ORDER].reverse()) {
      const k = KINDS[kind];
      map.addLayer({
        id: `pts-${kind}`, type: "circle", source: "points",
        filter: filterFor(kind),
        layout: { visibility: k.visible ? "visible" : "none" },
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 2.5 * k.size, 14, 5 * k.size, 18, 11 * k.size],
          "circle-color": ["case", ["==", ["get", "level"], "a_verifier"], "#ffffff", k.color],
          "circle-stroke-color": k.color,
          "circle-stroke-width": ["case", ["==", ["get", "level"], "a_verifier"], 2.5, 1.5],
          "circle-stroke-opacity": 1,
        },
      });
      map.on("click", `pts-${kind}`, (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const el = popupContent(f.properties as Record<string, string | number>);
        linksFor(el, e.lngLat, String(f.properties?.id));
        new maplibregl.Popup({ maxWidth: "300px" }).setLngLat(e.lngLat).setDOMContent(el).addTo(map);
      });
      map.on("mouseenter", `pts-${kind}`, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", `pts-${kind}`, () => (map.getCanvas().style.cursor = ""));
    }

    // Légende avec filtres. Les compteurs suivent la zone choisie.
    const features = (points as { features: { properties: { kind: Kind; level: string; d?: number } }[] }).features;
    const countEls = new Map<Kind, HTMLElement>();
    const refreshCounts = () => {
      const c: Partial<Record<Kind, number>> = {};
      for (const f of features) {
        const p = f.properties;
        if (radiusM > 0 && (p.d ?? 0) > radiusM) continue;
        if (p.kind === "priorite_droite" && !showVerify && p.level === "a_verifier") continue;
        c[p.kind] = (c[p.kind] ?? 0) + 1;
      }
      for (const [kind, el] of countEls) el.textContent = String(c[kind] ?? 0);
    };
    const refreshFilters = () => {
      for (const kind of ORDER) map.setFilter(`pts-${kind}`, filterFor(kind));
      refreshCounts();
    };
    for (const kind of ORDER) {
      const k = KINDS[kind];
      if ((meta.counts[kind] ?? 0) === 0 && kind !== "priorite_droite") continue;
      const li = document.createElement("li");
      const label = document.createElement("label");
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = k.visible;
      cb.addEventListener("change", () => map.setLayoutProperty(`pts-${kind}`, "visibility", cb.checked ? "visible" : "none"));
      const dot = document.createElement("span");
      dot.className = "dot"; dot.style.background = k.color;
      const name = document.createElement("span"); name.textContent = k.label;
      const n = document.createElement("span"); n.className = "count";
      countEls.set(kind, n);
      label.append(cb, dot, name, n);
      li.appendChild(label);
      list.appendChild(li);
    }
    zoneSelect.addEventListener("change", () => { radiusM = Number(zoneSelect.value); refreshFilters(); });
    verifyBox.addEventListener("change", () => { showVerify = verifyBox.checked; refreshFilters(); });
    radiusM = Number(zoneSelect.value);
    refreshFilters();

    // Plan ou satellite
    document.querySelectorAll<HTMLInputElement>('input[name="bm"]').forEach((r) =>
      r.addEventListener("change", () => {
        const sat = r.value === "sat" && r.checked;
        if (!r.checked) return;
        map.setLayoutProperty("sat", "visibility", sat ? "visible" : "none");
        map.setPaintProperty("roads-casing", "line-opacity", sat ? 0.35 : 1);
        map.setPaintProperty("roads", "line-opacity", sat ? 0.6 : 1);
      }),
    );

    map.jumpTo({ center: meta.center });
    const marker = document.createElement("div");
    marker.className = "center-marker";
    marker.textContent = "Centre de la zone";
    new maplibregl.Marker({ element: marker }).setLngLat(meta.center).addTo(map);
    document.getElementById("recenter")!.addEventListener("click", () => map.flyTo({ center: meta.center, zoom: 14 }));
    const d = new Date(meta.generated).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    status.textContent = `Données OpenStreetMap du ${d}.`;
  } catch {
    status.textContent = "Données indisponibles pour le moment. Réessaie plus tard.";
  }
});

// Mode hors-ligne : le site et les données restent utilisables sans réseau après une première visite
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
