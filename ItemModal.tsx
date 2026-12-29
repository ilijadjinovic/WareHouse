import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { deleteDoc, doc, getDocs, limit, query, runTransaction, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { db } from "./firebase";
import { col, isActive, loadStock } from "./lib";
import { validSifra, type Item } from "./itemRules";

const empty: Item = { sifra: "", kategorija: "", naziv: "", model: "", jm: "", napomena: "" };

type Props = {
  companyId: string; role: string; item: Item | null /* null = novi artikal */; all: Item[];
  extra?: React.ReactNode; onClose: () => void; onChanged: () => Promise<void> | void;
};

/** Prozor sa detaljima artikla; izmena, arhiviranje i brisanje rade se iz njega. */
export default function ItemModal({ companyId, role, item, all, extra, onClose, onChanged }: Props) {
  const { t } = useTranslation();
  const canManage = role === "admin" || role === "rukovodilac";
  const isNew = !item;
  const [form, setForm] = useState<Item | null>(item ? null : empty);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const cats = [...new Set(all.map(i => i.kategorija))].sort();
  const units = [...new Set(["kom", "kg", "m", "l", "set", "pak", ...all.map(i => i.jm)])];

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!form) return; setErr("");
    const f = { sifra: form.sifra.trim(), kategorija: form.kategorija.trim(), naziv: form.naziv.trim(), model: (form.model ?? "").trim(), jm: form.jm.trim(), napomena: (form.napomena ?? "").trim() };
    if (!f.sifra || !f.kategorija || !f.naziv || !f.jm) { setErr(t("errFields")); return; }
    if (isNew && !validSifra(f.sifra)) { setErr(t("errSifra")); return; }
    const ref = doc(db, "companies", companyId, "items", f.sifra);
    setBusy(true);
    try {
      if (isNew) {
        await runTransaction(db, async tx => {
          if ((await tx.get(ref)).exists()) throw new Error("dup");
          const { model, ...rest } = f;   // prazan model se ne upisuje
          tx.set(ref, { ...rest, ...(model ? { model } : {}), createdAt: serverTimestamp() });
        });
      } else {
        const model = f.model || item.model ? { model: f.model } : {};
        await updateDoc(ref, { kategorija: f.kategorija, naziv: f.naziv, ...model, jm: f.jm, napomena: f.napomena });
      }
      await onChanged();
      if (isNew) onClose(); else setForm(null);
    } catch (ex) { console.error(ex); setErr((ex as Error).message === "dup" ? t("errDup") : t("errSave")); }
    setBusy(false);
  };
  const remove = async (s: string) => {
    setErr("");
    try {
      const used = await getDocs(query(col(companyId, "movements"), where("sifra", "==", s), limit(1)));
      if (!used.empty) { setErr(t("errItemHistory")); return; }
      if (!confirm(t("confirmDelete"))) return;
      await deleteDoc(doc(db, "companies", companyId, "items", s)); await onChanged(); onClose();
    } catch { setErr(t("errUpdate")); }
  };
  const setActive = async (s: string, on: boolean) => {
    setErr("");
    try {
      if (!on) {
        let n = 0; (await loadStock(companyId)).forEach(v => { if (v.sifra === s) n += v.qty; });
        if (n > 0) { setErr(t("errItemStock", { n })); return; }
      }
      await updateDoc(doc(db, "companies", companyId, "items", s), { active: on }); await onChanged();
    } catch { setErr(t("errUpdate")); }
  };

  return (
    <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget && !form) onClose(); }}>
      <div className="modal-card" role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{isNew ? t("addItem") : form ? t("editItem") : item.naziv}</h2>
          <button type="button" className="ghost" aria-label={t("close")} onClick={onClose}>✕</button>
        </div>
        {form ? (
          <form onSubmit={save}>
            <label>{t("sifra")}<input value={form.sifra} disabled={!isNew} onChange={e => setForm({ ...form, sifra: e.target.value })} required /></label>
            <label>{t("kategorija")}<input list="cats" value={form.kategorija} onChange={e => setForm({ ...form, kategorija: e.target.value })} required /></label>
            <label>{t("naziv")}<input value={form.naziv} onChange={e => setForm({ ...form, naziv: e.target.value })} required /></label>
            <label>{t("model")}<input value={form.model ?? ""} onChange={e => setForm({ ...form, model: e.target.value })} /></label>
            <label>{t("jm")}<input list="units" value={form.jm} onChange={e => setForm({ ...form, jm: e.target.value })} required /></label>
            <label>{t("napomena")}<textarea rows={2} value={form.napomena ?? ""} onChange={e => setForm({ ...form, napomena: e.target.value })} /></label>
            <datalist id="cats">{cats.map(c => <option key={c} value={c} />)}</datalist>
            <datalist id="units">{units.map(c => <option key={c} value={c} />)}</datalist>
            {err && <p className="err" role="alert">{err}</p>}
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={() => { setErr(""); if (isNew) onClose(); else setForm(null); }}>{t("cancel")}</button>
              <button type="submit" disabled={busy}>{t("save")}</button>
            </div>
          </form>
        ) : item && <>
          <dl className="details">
            {(["sifra", "naziv", "model", "kategorija", "jm", "napomena"] as const).map(k => <div key={k}><dt>{t(k)}</dt><dd>{item[k] || "—"}</dd></div>)}
          </dl>
          {!isActive(item) && <span className="badge badge-gray">{t("archived")}</span>}
          {extra}
          {err && <p className="err" role="alert">{err}</p>}
          {canManage && <div className="modal-actions">
            <button type="button" className="ghost danger" onClick={() => remove(item.sifra)}>{t("del")}</button>
            <button type="button" className="secondary" onClick={() => setActive(item.sifra, !isActive(item))}>{t(isActive(item) ? "archive" : "restore")}</button>
            <button type="button" onClick={() => { setErr(""); setForm(item); }}>{t("edit")}</button>
          </div>}
        </>}
      </div>
    </div>
  );
}
