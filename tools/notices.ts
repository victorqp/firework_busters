/** Writes THIRD_PARTY_NOTICES.md with the full licence texts of everything that ends up in the game. */
import { readFileSync, writeFileSync } from "node:fs";

const parts = [
  { name: "three.js", dir: "three", url: "https://threejs.org/", what: "3D engine" },
  { name: "Fredoka (via @fontsource-variable/fredoka)", dir: "@fontsource-variable/fredoka", url: "https://github.com/hafontia/Fredoka-One", what: "typeface" },
];
const version = (dir: string) => JSON.parse(readFileSync(`node_modules/${dir}/package.json`, "utf8"));
const text = parts.map((p) => {
  const pkg = version(p.dir);
  return `## ${p.name} ${pkg.version}\n\n${p.what[0].toUpperCase()}${p.what.slice(1)}, ${p.url}. Licence: ${pkg.license}.\n\n\`\`\`\n${readFileSync(`node_modules/${p.dir}/LICENSE`, "utf8").trim()}\n\`\`\`\n`;
}).join("\n");
const dev = JSON.parse(readFileSync("package.json", "utf8")).devDependencies as Record<string, string>;
writeFileSync("THIRD_PARTY_NOTICES.md", `# Third-party notices

Firework Busters itself is under the [MIT licence](LICENSE). It is delivered together with the software below.
The map data has its own terms, see [data/regions/LICENSE.md](data/regions/LICENSE.md).

This file is made by \`npm run notices\`; run that after updating a package.

${text}
## Tools

Only used to develop, test and deploy; not part of the game that players download.

| Package | Licence |
|---|---|
${Object.keys(dev).sort().map((d) => `| ${d} | ${version(d).license} |`).join("\n")}
| numpy, Pillow, shapely, pyproj | BSD-3-Clause, MIT-CMU, BSD-3-Clause, MIT |
`);
