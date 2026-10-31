import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { collection, deleteDoc, doc, getDocs, limit, query, runTransaction, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { db } from "./firebase";
import ImportItems from "./ImportItems";
import { col, isActive, loadStock } from "./lib";

export type Item = { sifra: string; kategorija: string; naziv: string; jm: string; napomena: string; active?: boolean };
const empty: Item = { sifra: "", kategorija: "", naziv: "", jm: "", napomena: "" };
/** Samo aktivni (neprhivirani) artikli za izbor u unosu. */
export const activeOnly = (m: Map<string, Item>) => [...m.values()].filter(i => i.active !== false);
export const validSifra = (s: string) => s.length > 0 && s.length <= 60 && !s.includes("/") && s !== "." && s !== ".." && !/^__.*__$/.test(s);

export default function Items({ companyId, role }: { companyId: string; role: string }) {
  const { t } = useTranslation();
  const canAdd = role === "admin" || role === "rukovodilac" || role === "magacioner";   // dodaje i magacioner
  const canManage = role === "admin" || role === "rukovodilac";                          // menja, arhivira, briše
  const [showArch, setShowArch] = useState(false); const [msg, setMsg] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [q, setQ] = useState(""); const [cat, setCat] = useState("");
  const [form, setForm] = useState<Item | null>(null); const [isNew, setIsNew] = useState(true);
  const [err, setErr] = useState(""); const [showImport, setShowImport] = useState(false);

  const load = async () => {
    const snap = await getDocs(collection(db, "companies", companyId, "items"));
    setItems(snap.docs.map(d => d.data() as Item).sort((a, b) => a.sifra.localeCompare(b.sifra, undefined, { numeric: true })));
  };
  useEffect(() => { load(); }, [companyId]);

  const cats = useMemo(() => [...new Set(items.map(i => i.kategorija))].sort(), [items]);
  const units = useMemo(() => [...new Set(["kom", "kg", "m", "l", "set", "pak", ...items.map(i => i.jm)])], [items]);
  const shown = items.filter(i => (showArch || isActive(i)) && (!cat || i.kategorija === cat) &&
    (!q || (i.sifra + " " + i.naziv).toLowerCase().includes(q.toLowerCase())));

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!form) return; setErr("");
    const f = { sifra: form.sifra.trim(), kategorija: form.kategorija.trim(), naziv: form.naziv.trim(), jm: form.jm.trim(), napomena: form.napomena.trim() };
    if (!f.sifra || !f.kategorija || !f.naziv || !f.jm) { setErr(t("errFields")); return; }
    if (!validSifra(f.sifra)) { setErr(t("errSifra")); return; }
    const ref = doc(db, "companies", companyId, "items", f.sifra);
    try {
      if (isNew) {
        await runTransaction(db, async tx => {
          if ((await tx.get(ref)).exists()) throw new Error("dup");
          tx.set(ref, { ...f, createdAt: serverTimestamp() });
        });
      } else { await updateDoc(ref, { kategorija: f.kategorija, naziv: f.naziv, jm: f.jm, napomena: f.napomena }); }
      setForm(null); await load();
    } catch (ex) { console.error(ex); setErr((ex as Error).message === "dup" ? t("errDup") : t("errSave")); }
  };
  const remove = async (s: string) => {
    setErr(""); setMsg("");
    try {
      const used = await getDocs(query(col(companyId, "movements"), where("sifra", "==", s), limit(1)));
      if (!used.empty) { setErr(t("errItemHistory")); return; }
      if (!confirm(t("confirmDelete"))) return;
      await deleteDoc(doc(db, "companies", companyId, "items", s)); await load();
    } catch { setErr(t("errUpdate")); }
  };
  const setActive = async (s: string, on: boolean) => {
    setErr(""); setMsg("");
    try {
      if (!on) {
        let n = 0; (await loadStock(companyId)).forEach(v => { if (v.sifra === s) n += v.qty; });
        if (n > 0) { setErr(t("errItemStock", { n })); return; }
      }
      await updateDoc(doc(db, "companies", companyId, "items", s), { active: on }); await load();
    } catch { setErr(t("errUpdate")); }
  };

  return (
    <section className="panel">
      <div className="toolbar">
        <input placeholder={t("search")} value={q} onChange={e => setQ(e.target.value)} />
        <select value={cat} onChange={e => setCat(e.target.value)}>
          <option value="">{t("allCategories")}</option>{cats.map(c => <option key={c}>{c}</option>)}</select>
        {canAdd && <button onClick={() => { setForm(empty); setIsNew(true); setErr(""); }}>{t("addItem")}</button>}
        {canAdd && <button className="secondary" onClick={() => setShowImport(v => !v)}>{t("importExcel")}</button>}
        <label className="inline"><input type="checkbox" checked={showArch} onChange={e => setShowArch(e.target.checked)} />{t("showArchived")}</label>
      </div>
      {showImport && <ImportItems companyId={companyId} existing={new Set(items.map(i => i.sifra))} onDone={() => { load(); }} />}
      {form && (
        <form className="subform" onSubmit={save}>
          <h2>{isNew ? t("addItem") : t("editItem")}</h2>
          <label>{t("sifra")}<input value={form.sifra} disabled={!isNew} onChange={e => setForm({ ...form, sifra: e.target.value })} required /></label>
          <label>{t("kategorija")}<input list="cats" value={form.kategorija} onChange={e => setForm({ ...form, kategorija: e.target.value })} required /></label>
          <label>{t("naziv")}<input value={form.naziv} onChange={e => setForm({ ...form, naziv: e.target.value })} required /></label>
          <label>{t("jm")}<input list="units" value={form.jm} onChange={e => setForm({ ...form, jm: e.target.value })} required /></label>
          <label>{t("napomena")}<textarea rows={2} value={form.napomena} onChange={e => setForm({ ...form, napomena: e.target.value })} /></label>
          <datalist id="cats">{cats.map(c => <option key={c} value={c} />)}</datalist>
          <datalist id="units">{units.map(c => <option key={c} value={c} />)}</datalist>
          <div className="actions"><button type="submit">{t("save")}</button><button type="button" className="secondary" onClick={() => setForm(null)}>{t("cancel")}</button></div>
        </form>
      )}
      {err && <p className="err" role="alert">{err}</p>}{msg && <p className="ok" role="status">{msg}</p>}
      <p className="hint">{t("count")}: {shown.length}</p>
      {items.length === 0 ? <p>{t("noItems")}</p> : (
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th>{t("sifra")}</th><th>{t("kategorija")}</th><th>{t("naziv")}</th><th>{t("jm")}</th><th className="wrap-col">{t("napomena")}</th><th></th></tr></thead>
          <tbody>{shown.map(i => (
            <tr key={i.sifra} style={isActive(i) ? undefined : { opacity: 0.55 }}><td>{i.sifra}</td><td>{i.kategorija}</td><td>{i.naziv}{!isActive(i) && <span className="badge badge-gray" style={{ marginLeft: 8 }}>{t("archived")}</span>}</td><td>{i.jm}</td><td className="wrap-col">{i.napomena}</td>
              <td><div className="actions">
                {canManage && <button className="ghost" onClick={() => { setForm(i); setIsNew(false); setErr(""); }}>{t("edit")}</button>}
                {canManage && <button className="ghost" onClick={() => setActive(i.sifra, !isActive(i))}>{t(isActive(i) ? "archive" : "restore")}</button>}
                {canManage && <button className="ghost danger" onClick={() => remove(i.sifra)}>{t("del")}</button>}
              </div></td></tr>))}</tbody></table></div>
      )}
    </section>
  );
}
