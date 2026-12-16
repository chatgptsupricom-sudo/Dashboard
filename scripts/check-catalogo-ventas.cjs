// Chequeo de lib/catalogo/catalogoTipos.ts (catálogo de Ventas en PDF y Excel):
//   node scripts/check-catalogo-ventas.cjs
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const assert = require("assert");

const js = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", "lib/catalogo/catalogoTipos.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const m = { exports: {} };
new Function("require", "module", "exports", js)(require, m, m.exports);
const c = m.exports;

const op = (q) => c.leerOpciones(new URLSearchParams(q));
const p = (x) => ({ id: 1, plantilla: 1, codigo: "A1", nombre: "X", marca: "EPSON", categoria: "IMPRESORA", existencia: 5, reservado: 0, disponible: 5, precio: 10, ...x });

// Opciones: precios sí y cantidades no por defecto; la selección manda sobre categoría y marca.
assert.deepStrictEqual(op(""), { categoria: "", marca: "", ids: [], precios: true, cantidades: false });
assert.deepStrictEqual(op("categoria=todas&precios=0&cantidades=1"), { categoria: "", marca: "", ids: [], precios: false, cantidades: true });
assert.deepStrictEqual(op("ids=3,x,4&categoria=LAPTOP&marca=HP").ids, [3, 4]);
assert.strictEqual(op("ids=3&categoria=LAPTOP&marca=HP").categoria, "");
assert.strictEqual(op("ids=3&categoria=LAPTOP&marca=HP").marca, "");

// Qué entra: solo lo disponible, sin juguetes, y los filtros.
assert.strictEqual(c.entraAlCatalogo(p({}), op("")), true);
assert.strictEqual(c.entraAlCatalogo(p({ disponible: 0 }), op("")), false);
assert.strictEqual(c.entraAlCatalogo(p({ disponible: 1 }), op("")), false); // una sola unidad no sale
assert.strictEqual(c.entraAlCatalogo(p({ disponible: 2 }), op("")), true);
assert.strictEqual(c.entraAlCatalogo(p({ enRma: true }), op("")), false); // con unidades en RMA no sale
assert.strictEqual(c.entraAlCatalogo(p({ categoria: "JUGUETES" }), op("")), false);
assert.strictEqual(c.entraAlCatalogo(p({}), op("categoria=impresora")), true);
assert.strictEqual(c.entraAlCatalogo(p({}), op("categoria=All / IMPRESORA")), true);
assert.strictEqual(c.entraAlCatalogo(p({}), op("categoria=LAPTOP")), false);
assert.strictEqual(c.entraAlCatalogo(p({}), op("marca=epson")), true);
assert.strictEqual(c.entraAlCatalogo(p({}), op("marca=HP")), false);
assert.strictEqual(c.entraAlCatalogo(p({ id: 7 }), op("ids=7")), true);
assert.strictEqual(c.entraAlCatalogo(p({ id: 8 }), op("ids=7")), false);

// Categorías: la raíz de Odoo va a «Otros productos», al final; laptops e impresoras primero.
assert.strictEqual(c.nombreCategoria("All"), c.OTROS);
assert.strictEqual(c.nombreCategoria(""), c.OTROS);
assert.strictEqual(c.nombreCategoria("All / SONIDO"), "SONIDO");
const g = c.agruparCatalogo([
  p({ id: 1, categoria: "SONIDO", marca: "B" }),
  p({ id: 2, categoria: c.OTROS }),
  p({ id: 3, categoria: "IMPRESORA", marca: "HP", nombre: "Z" }),
  p({ id: 4, categoria: "LAPTOP" }),
  p({ id: 5, categoria: "IMPRESORA", marca: "BROTHER", nombre: "A" }),
  p({ id: 6, categoria: "IMPRESORA", marca: "", nombre: "B" }),
]);
assert.deepStrictEqual(g.map((x) => x.categoria), ["LAPTOP", "IMPRESORA", "SONIDO", c.OTROS]);
assert.deepStrictEqual(g[1].productos.map((x) => x.id), [5, 3, 6]); // por marca; sin marca al final

// Texto del PDF: sin caracteres que las fuentes estándar no tienen.
assert.strictEqual(c.textoPdf("MONITOR 23.8″ – 1920×1080 “FHD”"), 'MONITOR 23.8" - 1920x1080 "FHD"');
assert.strictEqual(c.textoPdf("Cámara año ñ"), "Cámara año ñ");
assert.strictEqual(c.textoPdf("INTEL® CORE™ i5 \u{1F600}"), "INTEL® CORE i5");

// Nombre sin la marca adelante.
assert.strictEqual(c.nombreSinMarca("BROTHER HLL5215DW - LASER PRINTER", "BROTHER"), "HLL5215DW - LASER PRINTER");
assert.strictEqual(c.nombreSinMarca("Brother: impresora", "BROTHER"), "impresora");
assert.strictEqual(c.nombreSinMarca("BROTHERHOOD X", "BROTHER"), "BROTHERHOOD X");
assert.strictEqual(c.nombreSinMarca("HP", "HP"), "HP");
assert.strictEqual(c.nombreSinMarca("LAPTOP ACER", "ACER"), "LAPTOP ACER");

// Precio, disponible y nota.
assert.strictEqual(c.formatoPrecio(1234.5), "$ 1.234,50");
assert.strictEqual(c.textoDisponible(15, false), "Disponible");
assert.strictEqual(c.textoDisponible(1, true), "1 disponible");
assert.strictEqual(c.textoDisponible(1500.7, true), "1.500 disponibles");
assert.ok(c.notaPrecios(9, "16/12/2026").includes("no incluyen IVA"));
assert.ok(c.notaPrecios(7, "16/12/2026").includes("no incluyen ITBMS"));

// Nombre del archivo.
assert.strictEqual(c.nombreArchivo("Valencia", op("categoria=PERIFERICOS DE COMPUTACION&marca=Logitech"), "2026-12-16", "pdf"), "catalogo-supricom-valencia-perifericos-de-computacion-logitech-2026-12-16.pdf");
assert.strictEqual(c.nombreArchivo("Panamá", op("ids=1,2"), "2026-12-16", "xlsx"), "catalogo-supricom-panama-seleccion-2026-12-16.xlsx");

// Uso interno, demo, RMA y regalías no van al cliente; lo demás sí.
const ui = (nombre, codigo = "") => c.esDeUsoInterno({ nombre, codigo });
assert.strictEqual(ui("LAPTOP USO INTENO", "LAPTOPUSOINTENO"), true);
assert.strictEqual(ui("Laptop uso interno"), true);
assert.strictEqual(ui("X", "LAPTOPUSOINTERNO"), true);
assert.strictEqual(ui("HIKVISION SWITCH POE 8 PUERTOS - DEMO.", "DS-3E1309P-EI-M-DEMO"), true);
assert.strictEqual(ui("EPSON IMPRESORA L3250 A/O 110V (LATIN, E/E UGK) RMA"), true);
assert.strictEqual(ui("POLO BLANCA REGALIA CANON"), true);
assert.strictEqual(ui("KINGSTON DISCO DURO INTERNO 500 GB"), false);
assert.strictEqual(ui("PRIMUS AUDIFONO GAMING HDST ARCUS 100T MULTI PLATAFORMA"), false);
assert.strictEqual(ui("BROTHER IMPRESORA LASER MFCL5700DW (OPEN BOX)"), false);
assert.strictEqual(ui("SMARTBITT 12V7AH - BATERIA DE REPUESTO"), false);
assert.strictEqual(ui("FIRMA DIGITAL", "DEMOLEDOR"), false);
assert.strictEqual(c.entraAlCatalogo(p({ nombre: "LAPTOP USO INTENO", codigo: "LAPTOPUSOINTENO" }), op("")), false);
assert.strictEqual(c.marcaVisible("No Asignado"), "");
assert.strictEqual(c.marcaVisible(" EPSON "), "EPSON");

console.log("catalogo-ventas: ok");
