/**
 * Stops a faulty version on its way to the public. Cloudflare runs `npm run build` for every push and publishes only
 * when that succeeds, so there the build includes the tests and the checks of every map. Elsewhere it does nothing.
 */
import { spawnSync } from "node:child_process";

if (process.env.WORKERS_CI || process.argv.includes("--now")) for (const what of ["test", "smoke", "check"]) {
  console.log(`\n### ${what}`);
  if (spawnSync("npm", ["run", "--silent", what], { stdio: "inherit" }).status) { console.error(`\n${what} failed: this version does not go online`); process.exit(1); }
}
