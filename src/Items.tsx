import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { collection, getDocs } from "firebase/firestore";
import { db } from "./firebase";
import ImportItems from "./ImportItems";
import { isActive } from "./lib";
import ItemModal from "./ItemModal";
import { validSifra, type Item } from "./itemRules";

export type { Item };
export { validSifra };
/** Samo aktivni (neprhivirani) artikli za izbor u unosu. */
export const activeOnly = (m: Map<string, Item>) => [...m.values()].filter(i => i.active !== false);
export default function Items({ companyId, role }: { companyId: string; role: string }) {
  const { t, i18n } = useTranslation();
  const canAdd = role === "admin" || role === "rukovodilac" || role === "magacioner";   // dodaje i magacioner
  const canManage = role === "admin" || role === "rukovodilac";                          // menja, arhivira, briše
  const [showArch, setShowArch] = useState(false);
  const [items, setItems] = useState<Item[]>([]); const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState(""); const [cat, setCat] = useState("");
  const [open, setOpen] = useState<string | null>(null);   // "" = novi artikal
  const [showImport, setShowImport] = useState(false);

  const load = async () => {
    const snap = await getDocs(collection(db, "companies", companyId, "items"));
    setItems(snap.docs.map(d => d.data() as Item).sort((a, b) => a.sifra.localeCompare(b.sifra, undefined, { numeric: true })));
    setLoaded(true);
  };
  useEffect(() => { load(); }, [companyId]);

  const cats = useMemo(() => [...new Set(items.map(i => i.kategorija))].sort(), [items]);
  const bySifra = useMemo(() => new Map(items.map(i => [i.sifra, i])), [items]);
  const active = items.filter(isActive).length;
  const num = (n: number) => n.toLocaleString(i18n.language.startsWith("en") ? "en-US" : "sr-RS");
  const shown = items.filter(i => (showArch || isActive(i)) && (!cat || i.kategorija === cat) &&
    (!q || (i.sifra + " " + i.naziv + " " + (i.model ?? "")).toLowerCase().includes(q.toLowerCase())));

  return (
    <section className="panel">
      <div className="toolbar">
        <input placeholder={t("search")} value={q} onChange={e => setQ(e.target.value)} />
        <select value={cat} onChange={e => setCat(e.target.value)}>
          <option value="">{t("allCategories")}</option>{cats.map(c => <option key={c}>{c}</option>)}</select>
        {canAdd && <button onClick={() => setOpen("")}>{t("addItem")}</button>}
        {canAdd && <button className="secondary" onClick={() => setShowImport(v => !v)}>{t("importExcel")}</button>}
        <label className="inline"><input type="checkbox" checked={showArch} onChange={e => setShowArch(e.target.checked)} />{t("showArchived")}</label>
      </div>
      {showImport && <ImportItems companyId={companyId} existing={bySifra} canUpdate={canManage} onDone={() => { load(); }} />}
      {open !== null && <ItemModal key={open} companyId={companyId} role={role} item={bySifra.get(open) ?? null} all={items} onClose={() => setOpen(null)} onChanged={load} />}
      {loaded && <p><strong>{t("countAll")}: {num(items.length)}</strong> ({t("countSplit", { a: num(active), b: num(items.length - active) })}) · {t("countShown")}: {num(shown.length)}
        {(q || cat) && <> · {t("filterOn")}: {[cat, q && `„${q}“`].filter(Boolean).join(", ")} <button type="button" className="secondary" onClick={() => { setQ(""); setCat(""); }}>{t("showAll")}</button></>}</p>}
      {items.length === 0 ? <p>{t("noItems")}</p> : (
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th>{t("sifra")}</th><th>{t("kategorija")}</th><th>{t("naziv")}</th><th>{t("model")}</th><th>{t("jm")}</th><th>{t("napomena")}</th></tr></thead>
          <tbody>{shown.map(i => (
            <tr key={i.sifra} className="row-link" tabIndex={0} onClick={() => setOpen(i.sifra)} onKeyDown={e => { if (e.key === "Enter") setOpen(i.sifra); }} style={isActive(i) ? undefined : { opacity: 0.55 }}><td>{i.sifra}</td><td>{i.kategorija}</td><td><div className="cell-naziv">{i.naziv}{!isActive(i) && <span className="badge badge-gray" style={{ marginLeft: 8 }}>{t("archived")}</span>}</div></td><td>{i.model}</td><td>{i.jm}</td><td><div className="cell-naziv">{i.napomena}</div></td></tr>))}</tbody></table></div>
      )}
    </section>
  );
}
