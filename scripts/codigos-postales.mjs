/**
 * Genera public/cp/XX.json (código postal → localidades) para rellenar la
 * localidad en el checkout sin llamar a ningún servicio externo.
 *
 * Datos: GeoNames (https://www.geonames.org), licencia CC BY 4.0. La
 * atribución está en /aviso-legal: no quitarla mientras se usen.
 *
 * Uso: descargar https://download.geonames.org/export/zip/ES.zip, extraer
 * ES.txt y ejecutar:  node scripts/codigos-postales.mjs ruta/a/ES.txt
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [file] = process.argv.slice(2);
if (!file) throw new Error("Falta la ruta de ES.txt");

const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** «Espinosa De Los Caballeros» → «Espinosa de los Caballeros» */
const tidy = (s) => s.trim().replace(/ (De|Del|La|Las|El|Los|Y|E|I|A|En|Con|Al|Da|Do|Dos|Das|D')(?= )/g, (m) => m.toLowerCase());

const byProvince = {};
for (const line of readFileSync(file, "utf8").split("\n")) {
  const [, cp, place, , , , , town] = line.split("\t");
  if (!/^\d{5}$/.test(cp ?? "")) continue;
  const list = ((byProvince[cp.slice(0, 2)] ??= {})[cp] ??= new Map());
  // El municipio suele venir con tildes y la localidad sin ellas: gana la que las lleva
  const best = town && plain(town) === plain(place) ? town : place;
  const name = tidy(best);
  const key = plain(name);
  if (!list.has(key) || name !== key) list.set(key, { name, isTown: plain(town ?? "") === key });
}

mkdirSync("public/cp", { recursive: true });
let total = 0;
for (const [prefix, codes] of Object.entries(byProvince)) {
  const out = {};
  for (const cp of Object.keys(codes).sort()) {
    const names = [...codes[cp].values()].sort((a, b) => Number(b.isTown) - Number(a.isTown) || a.name.localeCompare(b.name, "es"));
    out[cp] = names.map((n) => n.name);
    total++;
  }
  writeFileSync(`public/cp/${prefix}.json`, JSON.stringify(out));
}
console.log(`${Object.keys(byProvince).length} provincias, ${total} códigos postales`);
