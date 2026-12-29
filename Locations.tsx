import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { addDoc, collection, deleteDoc, doc, getDocs, limit, query, serverTimestamp, updateDoc, where, writeBatch } from "firebase/firestore";
import { db } from "./firebase";
import { col as colOf, descendants, isActive, loadStock } from "./lib";

type Loc = { id: string; name: string; type: "warehouse" | "sub" | "pos"; parentId: string | null; active?: boolean };

export default function Locations({ companyId, role, regNames }: { companyId: string; role: string; regNames: string[] }) {
  const { t } = useTranslation();
  const canWrite = role === "admin" || role === "rukovodilac" || role === "magacioner";
  const [showArch, setShowArch] = useState(false);
  const [locs, setLocs] = useState<Loc[]>([]); const [err, setErr] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());   // otvoreni magacini/podmagacini (na početku sve zatvoreno)
  const col = collection(db, "companies", companyId, "locations");
  const load = async () => {
    const s = await getDocs(col);
    setLocs(s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<Loc, "id">) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
  };
  useEffect(() => { load(); }, [companyId]);

  const kids = (id: string | null) => locs.filter(l => l.parentId === id);
  const shownKids = (id: string) => kids(id).filter(k => showArch || isActive(k));
  const toggle = (id: string) => setOpen(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const expandAll = () => setOpen(new Set(locs.filter(l => shownKids(l.id).length > 0).map(l => l.id)));
  const collapseAll = () => setOpen(new Set());
  const askName = (initial = "") => (prompt(t("locName"), initial) ?? "").trim();
  const unique = (name: string, parentId: string | null, selfId?: string) =>
    !!name && !kids(parentId).some(l => l.id !== selfId && l.name.toLowerCase() === name.toLowerCase());

  const add = async (parentId: string | null, type: Loc["type"]) => {
    setErr(""); const name = askName(); if (!name) return;
    if (!unique(name, parentId)) { setErr(t("errName")); return; }
    try { await addDoc(col, { name, type, parentId, createdAt: serverTimestamp() }); if (parentId) setOpen(s => new Set(s).add(parentId)); await load(); } catch { setErr(t("errSave")); }
  };
  const rename = async (l: Loc) => {
    setErr(""); const name = askName(l.name); if (!name || name === l.name) return;
    if (!unique(name, l.parentId, l.id)) { setErr(t("errName")); return; }
    try { await updateDoc(doc(col, l.id), { name }); await load(); } catch { setErr(t("errUpdate")); }
  };
  const remove = async (l: Loc) => {
    setErr(""); if (kids(l.id).length) { setErr(t("errLocDelete")); return; }
    try {
      const used = await getDocs(query(colOf(companyId, "movements"), where("locId", "==", l.id), limit(1)));
      if (!used.empty) { setErr(t("errLocHistory")); return; }
      if (!confirm(t("confirmDelete"))) return;
      await deleteDoc(doc(col, l.id)); await load();
    } catch { setErr(t("errUpdate")); }
  };
  const setActive = async (l: Loc, on: boolean) => {
    setErr("");
    try {
      if (!on) {
        if (kids(l.id).some(isActive)) { setErr(t("errLocActiveKids")); return; }
        const scope = descendants(locs, l.id); let n = 0;
        (await loadStock(companyId)).forEach(v => { if (scope.has(v.locId)) n += v.qty; });
        if (n > 0) { setErr(t("errLocStock", { n })); return; }
      }
      await updateDoc(doc(col, l.id), { active: on }); await load();
    } catch { setErr(t("errUpdate")); }
  };
  const fromReg = async () => {
    setErr("");
    try {
      const b = writeBatch(db);
      regNames.forEach(name => b.set(doc(col), { name, type: "warehouse", parentId: null, createdAt: serverTimestamp() }));
      await b.commit(); await load();
    } catch { setErr(t("errSave")); }
  };

  const node = (l: Loc, depth: number): React.ReactNode => {
    if (!showArch && !isActive(l)) return null;
    const n = shownKids(l.id).length; const isOpen = n > 0 && open.has(l.id);
    const rowProps = n > 0 ? {
      role: "button" as const, tabIndex: 0, "aria-expanded": isOpen, style: { paddingLeft: depth * 24, opacity: isActive(l) ? 1 : 0.55, cursor: "pointer" },
      onClick: () => toggle(l.id),
      onKeyDown: (e: React.KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggle(l.id); } }
    } : { style: { paddingLeft: depth * 24, opacity: isActive(l) ? 1 : 0.55 } };
    return (
      <div key={l.id}>
        <div className="row" {...rowProps}>
          <div><span style={{ display: "inline-block", width: 18 }}>{n > 0 ? (isOpen ? "▾" : "▸") : ""}</span><strong>{l.name}</strong> <span className="hint">{t("loc_" + l.type)}</span>{n > 0 && <span className="hint"> ({n})</span>}{!isActive(l) && <span className="badge badge-gray" style={{ marginLeft: 8 }}>{t("archived")}</span>}</div>
          <div className="actions" onClick={e => e.stopPropagation()}>
            {canWrite && isActive(l) && l.type === "warehouse" && <button className="ghost" onClick={() => add(l.id, "sub")}>{t("addSub")}</button>}
            {canWrite && isActive(l) && l.type !== "pos" && <button className="ghost" onClick={() => add(l.id, "pos")}>{t("addPos")}</button>}
            {canWrite && <button className="ghost" onClick={() => rename(l)}>{t("rename")}</button>}
            {canWrite && <button className="ghost" onClick={() => setActive(l, !isActive(l))}>{t(isActive(l) ? "archive" : "restore")}</button>}
            {role === "admin" && <button className="ghost danger" onClick={() => remove(l)}>{t("del")}</button>}
          </div>
        </div>
        {isOpen && shownKids(l.id).map(k => node(k, depth + 1))}
      </div>
    );
  };

  const top = kids(null);
  return (
    <section className="panel">
      <div className="toolbar"><button type="button" className="secondary" onClick={expandAll}>{t("expandAll")}</button><button type="button" className="secondary" onClick={collapseAll}>{t("collapseAll")}</button><label className="inline"><input type="checkbox" checked={showArch} onChange={e => setShowArch(e.target.checked)} />{t("showArchived")}</label></div>
      {canWrite && <div className="toolbar"><button onClick={() => add(null, "warehouse")}>{t("addWarehouse")}</button>
        {top.length === 0 && regNames.length > 0 && <button className="secondary" onClick={fromReg}>{t("createFromReg", { names: regNames.join(", ") })}</button>}</div>}
      {top.length === 0 ? <p>{t("noLocations")}</p> : top.map(l => node(l, 0))}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}
