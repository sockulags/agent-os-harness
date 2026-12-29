import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Vite checks both the on-disk path and the full module id for raw imports.
// Share only the packaged assets the browser preview actually uses.
const previewAssets = [
  "CHANGELOG.md", "crates/core/src/render.css",
  "crates/core/src/skills/present/SKILL.md", "crates/core/src/skills/proof/SKILL.md",
  ...["signal", "harbor", "almanac"].map((name) => `crates/core/src/skills/slides/styles/${name}.html`),
].flatMap((asset) => {
  const file = fileURLToPath(new URL("../../" + asset, import.meta.url));
  return [file, file + "?raw"];
});

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL(".", import.meta.url)), ...previewAssets] },
  },
  build: { target: "es2022", outDir: "dist" },
  test: { environment: "jsdom" },
});
