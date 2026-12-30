import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { defineConfig } from "vite";

/** Bytes of every map, packed and unpacked, so that the loading bar knows how much is still to come. */
const sizes = Object.fromEntries(readdirSync("data/regions").filter((id) => existsSync(`data/regions/${id}/world.json.gz`)).map((id) => {
  const packed = readFileSync(`data/regions/${id}/world.json.gz`);
  return [id, [packed.length, gunzipSync(packed).length]];
}));

export default defineConfig({
  root: "template/game/client",
  // The licences of three.js and the font have to travel with the game.
  plugins: [{ name: "licences", generateBundle() { this.emitFile({ type: "asset", fileName: "licenses.txt", source: readFileSync("LICENSE", "utf8") + "\n\n" + readFileSync("THIRD_PARTY_NOTICES.md", "utf8") }); } }],
  base: "./",
  define: { __MAP_SIZES__: JSON.stringify(sizes), __TEST_TOOLS__: JSON.stringify(process.env.TEST_TOOLS === "1") },
  publicDir: "../../../data/regions",
  build: { outDir: "../../../dist", emptyOutDir: true },
  server: { host: true, port: 5174 },
  preview: { host: true, port: 5173, strictPort: true },
});
