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
        filter: ["==", ["get", "kind"], kind],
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

    // Légende avec filtres
    for (const kind of ORDER) {
      const k = KINDS[kind];
      const count = meta.counts[kind] ?? 0;
      if (count === 0 && kind !== "priorite_droite") continue;
      const li = document.createElement("li");
      const label = document.createElement("label");
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = k.visible;
      cb.addEventListener("change", () => map.setLayoutProperty(`pts-${kind}`, "visibility", cb.checked ? "visible" : "none"));
      const dot = document.createElement("span");
      dot.className = "dot"; dot.style.background = k.color;
      const name = document.createElement("span"); name.textContent = k.label;
      const n = document.createElement("span"); n.className = "count"; n.textContent = String(count);
      label.append(cb, dot, name, n);
      li.appendChild(label);
      list.appendChild(li);
    }

    map.jumpTo({ center: meta.center });
    const d = new Date(meta.generated).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    status.textContent = `Données OpenStreetMap du ${d}, rayon ${Math.round(meta.radiusM / 1000)} km.`;
  } catch {
    status.textContent = "Données indisponibles pour le moment. Réessaie plus tard.";
  }
});
