// node scripts/set-variety.cjs — seed twelve songs of one band (mixed genres) in one library, run the offline designer
// on each in turn (with the library's recent looks, as the pipeline gives them) and print the form / palette matrix.
// It runs src/lib/server/designer/set-variety.test.ts (the assertions) and prints the report the test writes.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const out = path.join(os.tmpdir(), `set-variety-${process.pid}`);
const run = spawnSync("npx", ["vitest", "run", "src/lib/server/designer/set-variety.test.ts"], {
  cwd: path.join(__dirname, ".."),
  env: { ...process.env, SET_VARIETY_REPORT: out },
  encoding: "utf8",
});
for (const name of ["mixed", "genre-punk", "genre-folk"]) {
  const file = `${out}.${name}.txt`;
  if (!fs.existsSync(file)) continue;
  console.log(`\n# ${name}\n#  song         form      texture   hue     primary accent   title`);
  console.log(fs.readFileSync(file, "utf8"));
  fs.unlinkSync(file);
}
console.log(run.stdout.split("\n").filter((l) => /Tests|✓|✗|×|FAIL|AssertionError/.test(l)).join("\n"));
process.exit(run.status ?? 1);
