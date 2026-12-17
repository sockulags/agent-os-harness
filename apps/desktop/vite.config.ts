import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    // Use the packaged renderer and skill in both the preview and the UI tests.
    fs: {
      allow: [".", "../../crates/core/src/render.css", "../../crates/core/src/skills/present/SKILL.md"]
        .map((path) => fileURLToPath(new URL(path, import.meta.url))),
    },
  },
  build: { target: "es2022", outDir: "dist" },
  test: { environment: "jsdom" },
});
