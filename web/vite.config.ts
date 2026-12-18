import { defineConfig, type Plugin } from "vite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Émet le service worker (avec la liste des fichiers à mettre en cache), le manifeste et les icônes
function offline(): Plugin {
  return {
    name: "offline",
    generateBundle(_, bundle) {
      const icons = readdirSync(here("./static/icons"));
      const files = [
        "./", "./meta.json", "./points.geojson", "./roads.geojson", "./manifest.webmanifest",
        ...icons.map((f) => `./icons/${f}`),
        ...Object.keys(bundle).map((f) => `./${f}`),
      ];
      const sw = readFileSync(here("./static/sw.js"), "utf8")
        .replace("__VERSION__", String(Date.now()))
        .replace("__PRECACHE__", JSON.stringify(files));
      this.emitFile({ type: "asset", fileName: "sw.js", source: sw });
      this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: readFileSync(here("./static/manifest.webmanifest")) });
      for (const f of icons) this.emitFile({ type: "asset", fileName: `icons/${f}`, source: readFileSync(here(`./static/icons/${f}`)) });
    },
  };
}

// base relative : le site marche sous https://<compte>.github.io/<depot>/
export default defineConfig({
  base: "./",
  publicDir: "../data/generated",
  plugins: [offline()],
  build: { outDir: "../dist", emptyOutDir: true, chunkSizeWarningLimit: 1200 },
});
