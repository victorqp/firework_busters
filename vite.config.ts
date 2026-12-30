import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

export default defineConfig({
  root: "template/game/client",
  // The licences of three.js and the font have to travel with the game.
  plugins: [{ name: "licences", generateBundle() { this.emitFile({ type: "asset", fileName: "licenses.txt", source: readFileSync("LICENSE", "utf8") + "\n\n" + readFileSync("THIRD_PARTY_NOTICES.md", "utf8") }); } }],
  base: "./",
  define: { __TEST_TOOLS__: JSON.stringify(process.env.TEST_TOOLS === "1") },
  publicDir: "../../../data/regions",
  build: { outDir: "../../../dist", emptyOutDir: true },
  server: { host: true, port: 5174 },
  preview: { host: true, port: 5173, strictPort: true },
});
