import { defineConfig } from "vite";

// base relative : le site marche sous https://<compte>.github.io/<depot>/
export default defineConfig({
  base: "./",
  publicDir: "../data/generated",
  build: { outDir: "../dist", emptyOutDir: true },
});
