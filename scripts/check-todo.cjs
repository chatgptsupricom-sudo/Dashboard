// Corre todos los chequeos de scripts/check-*.cjs, uno tras otro, y dice
// cuáles fallaron. Lo llama `pnpm check` (después de `tsc --noEmit`).
//   node scripts/check-todo.cjs            todos
//   node scripts/check-todo.cjs binance    solo los que tienen "binance" en el nombre
// Ninguno usa la base ni Odoo: transpilan la lógica pura y la prueban.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const filtro = process.argv[2] || "";
const chequeos = fs
  .readdirSync(__dirname)
  .filter((f) => /^check-.*\.cjs$/.test(f) && f !== path.basename(__filename) && f.includes(filtro))
  .sort();

const fallaron = [];
for (const f of chequeos) {
  const inicio = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: "utf8" });
  const seg = ((Date.now() - inicio) / 1000).toFixed(1);
  if (r.status === 0) {
    console.log(`ok     ${f} (${seg} s)`);
  } else {
    fallaron.push(f);
    console.log(`FALLA  ${f} (${seg} s)`);
    const salida = `${r.stdout || ""}${r.stderr || ""}`.trim();
    if (salida) console.log(salida.split("\n").map((l) => `       ${l}`).join("\n"));
  }
}

console.log(`\n${chequeos.length - fallaron.length} de ${chequeos.length} chequeos bien.`);
if (fallaron.length) {
  console.log(`Fallaron: ${fallaron.join(", ")}`);
  process.exit(1);
}
