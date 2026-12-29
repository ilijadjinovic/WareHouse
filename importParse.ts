import { validSifra, type Item } from "./itemRules";

/** Obrada Excel tabele za uvoz šifrarnika (bez Reacta i baze). */
export type Field = "sifra" | "kategorija" | "naziv" | "model" | "jm" | "napomena";
/** Šta predstavlja jedna kolona. "sifraModel" znači da je ista kolona i šifra i oznaka/model. */
export type Pick = "" | Field | "sifraModel";
export const FIELDS: Field[] = ["sifra", "kategorija", "naziv", "model", "jm", "napomena"];

const ALIASES: Record<Field, string[]> = {
  sifra: ["ŠIFRA", "SIFRA", "ŠIFRA ARTIKLA", "SIFRA ARTIKLA"], kategorija: ["KATEGORIJA"], naziv: ["NAZIV ARTIKLA", "NAZIV", "NAZIV ROBE"],
  model: ["OZNAKA/MODEL", "OZNAKA / MODEL", "OZNAKA", "MODEL"],
  jm: ["J. MERE", "J.MERE", "JM", "J.M.", "JED. MERE", "JEDINICA MERE"], napomena: ["NAPOMENA"]
};

export const text = (v: unknown) => String(v ?? "").trim();
const norm = (v: unknown) => text(v).toUpperCase().replace(/\s+/g, " ");
const fieldOf = (v: unknown) => FIELDS.find(f => ALIASES[f].includes(norm(v)));

/** Red zaglavlja: red (među prvih 30) sa najviše poznatih naziva, inače prvi sa bar dve popunjene ćelije. */
export function guessHeader(data: unknown[][]) {
  let best = -1, score = 0;
  data.slice(0, 30).forEach((r, i) => {
    const n = r.filter(c => fieldOf(c)).length;
    if (n > score) { best = i; score = n; }
  });
  if (best >= 0) return best;
  return Math.max(0, data.findIndex(r => r.filter(c => text(c) !== "").length >= 2));
}

export function guessPicks(header: unknown[], width: number): Pick[] {
  const used = new Set<Field>();
  return Array.from({ length: width }, (_, i) => {
    const f = fieldOf(header[i]);
    if (!f || used.has(f)) return "";
    used.add(f); return f;
  });
}

const covers = (p: Pick): Field[] => p === "" ? [] : p === "sifraModel" ? ["sifra", "model"] : [p];

/** Dodeljuje značenje koloni i skida ga sa ostalih, da jedno polje ne bude u dve kolone. */
export function assign(picks: Pick[], col: number, p: Pick): Pick[] {
  const taken = covers(p);
  return picks.map((old, i) => {
    if (i === col) return p;
    const rest = covers(old).filter(f => !taken.includes(f));
    if (rest.length === covers(old).length) return old;
    return rest[0] ?? "";
  });
}

export type Columns = Record<Field, number>;
export const columnsOf = (picks: Pick[]) =>
  Object.fromEntries(FIELDS.map(f => [f, picks.findIndex(p => covers(p).includes(f))])) as Columns;

export type Parsed = { row: number; item: Item; status: "new" | "exists" | "error"; why?: "errEmpty" | "errSifraChars" | "errDupFile"; replaced: boolean };
export type Options = { header: number; picks: Pick[]; defKategorija: string; defJm: string; replaceSlash: boolean };

export function parseRows(data: unknown[][], o: Options, existing: Map<string, Item>): Parsed[] {
  const col = columnsOf(o.picks);
  const seen = new Set<string>(); const out: Parsed[] = [];
  data.forEach((r, n) => {
    if (n <= o.header) return;
    const get = (f: Field) => col[f] >= 0 ? text(r[col[f]]) : "";
    if (FIELDS.every(f => get(f) === "")) return;   // prazan red (ili popunjene samo kolone koje se ne uvoze)
    const raw = get("sifra");
    const sifra = o.replaceSlash ? raw.replace(/\//g, "-") : raw;
    const item: Item = {
      sifra, kategorija: get("kategorija") || o.defKategorija.trim(), naziv: get("naziv"),
      model: get("model"), jm: get("jm") || o.defJm.trim(), napomena: get("napomena")
    };
    let status: Parsed["status"] = "new"; let why: Parsed["why"];
    if (sifra && seen.has(sifra)) { status = "error"; why = "errDupFile"; }
    else if (existing.has(sifra)) status = "exists";   // postojećem artiklu ne trebaju ostale kolone
    else if (!sifra || !item.kategorija || !item.naziv || !item.jm) { status = "error"; why = "errEmpty"; }
    else if (!validSifra(sifra)) { status = "error"; why = "errSifraChars"; }
    if (sifra) seen.add(sifra);
    out.push({ row: n + 1, item, status, why, replaced: sifra !== raw });
  });
  return out;
}

/** Postojeći artikli bez modela za koje fajl ima model. */
export const fillable = (rows: Parsed[], existing: Map<string, Item>) =>
  rows.filter(r => r.status === "exists" && r.item.model && !existing.get(r.item.sifra)?.model);
