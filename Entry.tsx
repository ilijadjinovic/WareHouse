import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import readXlsxFile from "read-excel-file";
import { deleteDoc, deleteField, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "./firebase";
import { activeOnly, type Item } from "./Items";
import { Fail, canApprove as isApprover, canBook, canDraft, checkHistory, clean, col, errText, gridKeys, isActive, loadItems, loadLocs, loadPopisDates, loadStock, pathOf, post, rootOf, today, type Loc, type Me, type Mov } from "./lib";

type Type = "ulaz" | "izlaz" | "prenos";
type Line = { sifra: string; qty: string; locId: string; toLocId: string };
type StornoReq = { uid: string; ime: string; razlog: string };
type DocRow = { id: string; type: Type; datum: string; status: string; lines: { sifra: string; kolicina: number; locId: string; toLocId?: string }[];
  otpremnica?: string; dobavljac?: string; osnov?: string; preuzeo?: string; nacin?: string; napomena?: string; eksterniId?: string;
  magacionerUid?: string; magacionerIme?: string; pripremioIme?: string; odobrio?: string; stornoZahtev?: StornoReq };

const N = (v: unknown) => String(v ?? "").trim();
/** Prazna polja se pri izmeni brišu iz dokumenta. */
const upd = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === undefined || v === "" ? deleteField() : v]));
const ORDER: Record<string, number> = { nacrt: 0, cekanje: 1 };

export default function Entry({ companyId, role, type, me }: { companyId: string; role: string; type: Type; me: Me }) {
  const { t } = useTranslation();
  const book = canBook(role);            // knjiži ulaz/prenos, šalje izlaz na odobrenje
  const drafter = canDraft(role);        // sme da sačuva nacrt (administrativac samo to)
  const approver = isApprover(role);     // odobrava izlaz, odlučuje o storno
  const ls = (k: string) => localStorage.getItem(`m:${companyId}:${type}:${k}`) ?? "";
  const keep = (k: string, v: string) => localStorage.setItem(`m:${companyId}:${type}:${k}`, v);

  const [items, setItems] = useState<Map<string, Item>>(new Map());
  const [locs, setLocs] = useState<Loc[]>([]);
  const [popis, setPopis] = useState<Record<string, string>>({});
  const [stock, setStock] = useState<Map<string, { qty: number }>>(new Map());
  const [rows, setRows] = useState<DocRow[]>([]);
  const [datum, setDatum] = useState(today());
  const [nacin, setNacin] = useState(ls("nacin")); const [otpremnica, setOtpremnica] = useState("");
  const [dobavljac, setDobavljac] = useState(ls("dobavljac")); const [osnov, setOsnov] = useState(ls("osnov"));
  const [preuzeo, setPreuzeo] = useState(""); const [napomena, setNapomena] = useState(""); const [eksterniId, setEksterniId] = useState("");
  const [editId, setEditId] = useState(""); const [editMeta, setEditMeta] = useState<{ uid: string; ime: string } | null>(null);
  const blank = (): Line => ({ sifra: "", qty: "", locId: ls("loc"), toLocId: ls("toloc") });
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [err, setErr] = useState(""); const [ok, setOk] = useState(""); const [busy, setBusy] = useState(false);

  const reload = async () => {
    const [i, l, p, s, d] = await Promise.all([loadItems(companyId), loadLocs(companyId), loadPopisDates(companyId), loadStock(companyId),
      getDocs(query(col(companyId, "docs"), where("type", "==", type)))]);
    setItems(i); setLocs(l); setPopis(p); setStock(s);
    const all = d.docs.map(x => ({ id: x.id, ...(x.data() as Omit<DocRow, "id">) }));
    const open = all.filter(x => x.status in ORDER).sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.datum.localeCompare(a.datum));
    const rest = all.filter(x => !(x.status in ORDER)).sort((a, b) => b.datum.localeCompare(a.datum)).slice(0, 50);
    setRows([...open, ...rest]);
  };
  useEffect(() => { reload(); }, [companyId, type]);

  const locOpts = useMemo(() => locs.filter(isActive).map(l => ({ id: l.id, label: pathOf(locs, l.id) })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })), [locs]);
  const nameOf = (id: string) => locs.find(l => l.id === id)?.name ?? id;
  const setLine = (i: number, patch: Partial<Line>) => setLines(ls2 => ls2.map((l, n) => n === i ? { ...l, ...patch } : l));
  const addRow = () => setLines(ls2 => [...ls2, { ...blank(), locId: ls2[ls2.length - 1]?.locId ?? ls("loc"), toLocId: ls2[ls2.length - 1]?.toLocId ?? ls("toloc") }]);
  const sel = (value: string, onChange: (v: string) => void) => (
    <select value={value} onChange={e => onChange(e.target.value)}><option value="">—</option>
      {locOpts.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select>);

  const resetForm = () => {
    setLines([blank()]); setOtpremnica(""); setPreuzeo(""); setNapomena(""); setEksterniId(""); setEditId(""); setEditMeta(null); setDatum(today());
  };

  /** Provera unosa. Za nacrt je blaga (stanje i popis se proveravaju tek pri knjiženju). */
  const prepare = async (forPost: boolean) => {
    const used = lines.filter(l => l.sifra.trim() || l.qty.trim());
    if (!used.length) throw new Fail("errNoLines");
    if (datum > today()) throw new Fail("errFuture");
    const P = used.map(l => {
      const s = l.sifra.trim(); const it = items.get(s);
      if (!it) throw new Fail("errNoItem", { s });
      if (!isActive(it)) throw new Fail("errInactiveItem", { s });
      if (!/^[1-9]\d*$/.test(l.qty.trim())) throw new Fail("errQty", { s });
      if (!l.locId || (type === "prenos" && !l.toLocId)) throw new Fail("errLoc");
      for (const id of [l.locId, ...(type === "prenos" ? [l.toLocId] : [])]) { const lc = locs.find(x => x.id === id); if (!lc || !isActive(lc)) throw new Fail("errLocInactive"); }
      if (type === "prenos" && l.toLocId === l.locId) throw new Fail("errSame", { s });
      return { sifra: s, q: Number(l.qty), locId: l.locId, toLocId: l.toLocId };
    });
    let razlog: string | undefined;
    if (forPost) {
      for (const id of new Set(P.flatMap(p => [p.locId, ...(type === "prenos" ? [p.toLocId] : [])]))) {
        const w = rootOf(locs, id); const pd = popis[w];
        if (!pd) throw new Fail("errNoPopis", { w: nameOf(w) });
        if (datum <= pd) {
          if (role !== "admin") throw new Fail("errBeforePopis", { d: pd });
          if (razlog === undefined) { razlog = (prompt(t("reasonPrompt", { d: pd })) ?? "").trim(); if (!razlog) throw new Fail("errReason"); }
        }
      }
    }
    const ext = eksterniId.trim();
    if (ext) {   // isti uvoz iz nabavke ne sme da prođe dvaput
      const dup = await getDocs(query(col(companyId, "docs"), where("eksterniId", "==", ext)));
      if (dup.docs.some(x => x.id !== editId && x.data().status !== "odbijen" && x.data().status !== "storniran")) throw new Fail("errImportDup", { n: ext });
    }
    return { P, razlog };
  };

  const submit = async (kind: "post" | "draft") => {
    setErr(""); setOk(""); setBusy(true);
    try {
      const { P, razlog } = await prepare(kind === "post");
      const ext = eksterniId.trim();
      const f = { type, datum, razlog, nacin, otpremnica, dobavljac: type === "ulaz" ? dobavljac : "", osnov: type === "izlaz" ? osnov : "",
        preuzeo: type === "izlaz" ? preuzeo : "", napomena, eksterniId: ext, izvor: ext ? "nabavka" : "",
        lines: P.map(p => clean({ sifra: p.sifra, kolicina: p.q, locId: p.locId, toLocId: type === "prenos" ? p.toLocId : "" })) };
      const ref = editId ? doc(db, "companies", companyId, "docs", editId) : doc(col(companyId, "docs"));

      if (kind === "draft") {
        if (editId) await updateDoc(ref, upd({ ...f, status: "nacrt" }));
        else await setDoc(ref, { ...clean(f), status: "nacrt", magacionerUid: me.uid, magacionerIme: me.name, createdAt: serverTimestamp() });
        setOk(t("draftSaved"));
      } else {
        const mk = (sifra: string, locId: string, delta: number, tp: string): Mov => ({ sifra, locId, delta, datum, type: tp, extra: razlog ? { razlog } : {} });
        const movs: Mov[] = type === "ulaz" ? P.map(p => mk(p.sifra, p.locId, p.q, "ulaz"))
          : type === "izlaz" ? P.map(p => mk(p.sifra, p.locId, -p.q, "izlaz"))
          : P.flatMap(p => [mk(p.sifra, p.locId, -p.q, "prenos"), mk(p.sifra, p.toLocId, p.q, "prenos")]);
        if (type !== "ulaz") {
          const need = new Map<string, number>();
          movs.filter(m => m.delta < 0).forEach(m => need.set(`${m.locId}_${m.sifra}`, (need.get(`${m.locId}_${m.sifra}`) ?? 0) - m.delta));
          need.forEach((q, k) => { if (q > (stock.get(k)?.qty ?? 0)) throw new Fail("errStock", { s: k.slice(k.indexOf("_") + 1) }); });
          const h = await checkHistory(companyId, movs); if (h) throw new Fail("errHistory", { s: h.sifra, d: h.datum });
        }
        const who = { magacionerUid: me.uid, magacionerIme: me.name };
        const prep = editMeta && editMeta.uid && editMeta.uid !== me.uid ? { pripremioIme: editMeta.ime, pripremioUid: editMeta.uid } : {};
        if (type === "izlaz") {
          if (editId) await updateDoc(ref, upd({ ...f, status: "cekanje", ...who, ...prep }));
          else await setDoc(ref, { ...clean(f), status: "cekanje", ...who, createdAt: serverTimestamp() });
          setOk(t("sentForApproval"));
        } else {
          if (editId) await post(companyId, movs, me, ref, upd({ ...f, status: "proknjizen", knjizenAt: serverTimestamp(), ...who, ...prep }), "update");
          else await post(companyId, movs, me, ref, { ...clean(f), status: "proknjizen", knjizenAt: serverTimestamp(), ...who, createdAt: serverTimestamp() });
          setOk(t("saved"));
        }
      }
      keep("nacin", nacin); keep("dobavljac", dobavljac); keep("osnov", osnov);
      keep("loc", P[P.length - 1].locId); if (type === "prenos") keep("toloc", P[P.length - 1].toLocId);
      resetForm(); await reload();
    } catch (ex) { setErr(errText(t, ex)); }
    setBusy(false);
  };

  const loadDraft = (d: DocRow) => {
    setErr(""); setEditId(d.id); setEditMeta({ uid: d.magacionerUid ?? "", ime: d.magacionerIme ?? "" });
    setDatum(d.datum); setNacin(d.nacin ?? ""); setOtpremnica(d.otpremnica ?? ""); setDobavljac(d.dobavljac ?? ""); setOsnov(d.osnov ?? "");
    setPreuzeo(d.preuzeo ?? ""); setNapomena(d.napomena ?? ""); setEksterniId(d.eksterniId ?? "");
    setLines(d.lines.map(l => ({ sifra: l.sifra, qty: String(l.kolicina), locId: l.locId, toLocId: l.toLocId ?? "" })));
    setOk(t(book ? "draftLoaded" : "draftEditing")); window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const delDraft = async (d: DocRow) => {
    if (!confirm(t("confirmDelete"))) return; setErr("");
    try { await deleteDoc(doc(db, "companies", companyId, "docs", d.id)); if (editId === d.id) resetForm(); await reload(); } catch (ex) { setErr(errText(t, ex)); }
  };

  /** Uvoz iz aplikacije za nabavku: Excel sa kolonama ŠIFRA, KOLIČINA (+ LOKACIJA, DOBAVLJAČ, BROJ NARUDŽBINE, OTPREMNICA). Učitava se u formu. */
  const onImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; setErr(""); setOk("");
    try {
      const data = await readXlsxFile(f); const head = (data[0] ?? []).map(h => N(h).toUpperCase());
      const at = (names: string[]) => head.findIndex(h => names.includes(h));
      const iS = at(["ŠIFRA", "SIFRA"]), iQ = at(["KOLIČINA", "KOLICINA"]), iL = at(["LOKACIJA", "MAGACIN"]), iD = at(["DOBAVLJAČ", "DOBAVLJAC"]);
      const iB = at(["BROJ NARUDŽBINE", "BROJ NARUDZBINE", "NARUDŽBINA", "NARUDZBINA", "NAR", "NAR. BROJ", "BR. NARUDŽBINE"]), iO = at(["OTPREMNICA"]);
      if (iS < 0 || iQ < 0) throw new Fail("errLine", { n: 1 });
      const body = data.slice(1).filter(r => !r.every(c => N(c) === ""));
      const nums = new Set(body.map(r => (iB >= 0 ? N(r[iB]) : "")).filter(Boolean));
      if (nums.size > 1) throw new Fail("errImportMulti");
      const ext = [...nums][0] ?? "";
      if (ext) {
        const dup = await getDocs(query(col(companyId, "docs"), where("eksterniId", "==", ext)));
        if (dup.docs.some(x => x.data().status !== "odbijen" && x.data().status !== "storniran")) throw new Fail("errImportDup", { n: ext });
      }
      const add: Line[] = []; const skipped: number[] = [];
      body.forEach((r, n) => {
        const s = N(r[iS]); const it = items.get(s); const q = N(r[iQ]);
        if (!it || !isActive(it) || !/^[1-9]\d*$/.test(q)) { skipped.push(n + 2); return; }
        let locId = ls("loc");
        if (iL >= 0 && N(r[iL])) { const m = locOpts.filter(o => o.label.toLowerCase() === N(r[iL]).toLowerCase() || nameOf(o.id).toLowerCase() === N(r[iL]).toLowerCase()); if (m.length === 1) locId = m[0].id; }
        add.push({ sifra: s, qty: q, locId, toLocId: "" });
      });
      if (!add.length) throw new Fail("errImportRows", { n: skipped.length, list: skipped.slice(0, 10).join(", ") });
      setLines(add); setEksterniId(ext);
      const d1 = iD >= 0 ? N(body.find(r => N(r[iD]))?.[iD]) : ""; if (d1) setDobavljac(d1);
      const o1 = iO >= 0 ? N(body.find(r => N(r[iO]))?.[iO]) : ""; if (o1) setOtpremnica(o1);
      setOk(t("importLoaded", { n: add.length }) + (skipped.length ? " " + t("importSkipped", { n: skipped.length, list: skipped.slice(0, 10).join(", ") }) : ""));
    } catch (ex) { setErr(errText(t, ex)); }
  };

  const approve = async (d: DocRow, yes: boolean) => {
    setErr(""); setOk("");
    try {
      const dref = doc(db, "companies", companyId, "docs", d.id);
      if (!yes) { await updateDoc(dref, { status: "odbijen", odobrio: me.name, odobrioUid: me.uid, odobrenoAt: serverTimestamp() }); }
      else {
        const movs: Mov[] = d.lines.map(l => ({ sifra: l.sifra, locId: l.locId, delta: -l.kolicina, datum: d.datum, type: "izlaz" }));
        const h = await checkHistory(companyId, movs); if (h) throw new Fail("errHistory", { s: h.sifra, d: h.datum });
        await post(companyId, movs, me, dref, { status: "proknjizen", odobrio: me.name, odobrioUid: me.uid, odobrenoAt: serverTimestamp(), knjizenAt: serverTimestamp() }, "update");
      }
      await reload();
    } catch (ex) { setErr(errText(t, ex)); }
  };
  const storno = async (d: DocRow) => {
    if (!confirm(t("confirmStorno"))) return; setErr("");
    try {
      const snap = await getDocs(query(col(companyId, "movements"), where("docId", "==", d.id)));
      const movs: Mov[] = snap.docs.map(x => { const m = x.data(); return { sifra: m.sifra, locId: m.locId, delta: -m.delta, datum: m.datum, type: "storno", extra: { stornoOd: x.id } }; });
      const h = await checkHistory(companyId, movs); if (h) throw new Fail("errHistory", { s: h.sifra, d: h.datum });
      await post(companyId, movs, me, doc(db, "companies", companyId, "docs", d.id), { status: "storniran", storno: me.name, stornoAt: serverTimestamp(), stornoZahtev: deleteField() }, "update");
      await reload();
    } catch (ex) { setErr(errText(t, ex)); }
  };
  const askStorno = async (d: DocRow) => {
    setErr(""); setOk("");
    try {
      const razlog = (prompt(t("stornoReasonPrompt")) ?? "").trim(); if (!razlog) throw new Fail("errReason");
      await updateDoc(doc(db, "companies", companyId, "docs", d.id), { stornoZahtev: { uid: me.uid, ime: me.name, razlog, at: serverTimestamp() } });
      setOk(t("stornoRequested")); await reload();
    } catch (ex) { setErr(errText(t, ex)); }
  };
  const dropStornoReq = async (d: DocRow) => {
    setErr(""); try { await updateDoc(doc(db, "companies", companyId, "docs", d.id), { stornoZahtev: deleteField() }); await reload(); } catch (ex) { setErr(errText(t, ex)); }
  };

  const BADGE: Record<string, string> = { nacrt: "badge-gray", cekanje: "badge-amber", proknjizen: "badge-green", odbijen: "badge-red", storniran: "badge-gray" };
  const lineEl = (l: Line, i: number) => { const it = items.get(l.sifra.trim()); return (
    <tr key={i}>
      <td><input list="dl-items" value={l.sifra} onChange={e => setLine(i, { sifra: e.target.value })} /></td>
      <td className="nm">{it ? `${it.naziv} (${it.jm})` : ""}</td>
      <td><input className="num" type="number" min={1} step={1} value={l.qty} onChange={e => setLine(i, { qty: e.target.value })} /></td>
      <td>{sel(l.locId, v => setLine(i, { locId: v }))}</td>
      {type === "prenos" && <td>{sel(l.toLocId, v => setLine(i, { toLocId: v }))}</td>}
      <td><button type="button" tabIndex={-1} className="ghost" onClick={() => setLines(ls2 => ls2.length > 1 ? ls2.filter((_, n) => n !== i) : ls2)}>×</button></td>
    </tr>); };

  return (
    <section className="panel">
      {drafter && (
        <form onSubmit={e => { e.preventDefault(); submit(book ? "post" : "draft"); }}>
          {editId && <p className="hint">✏️ {t("editingDraft")}</p>}
          <div className="hdr">
            <label>{t("datum")}<input type="date" max={today()} value={datum} onChange={e => setDatum(e.target.value)} required /></label>
            <label>{t("magacioner")}<input value={me.name} disabled /></label>
            {type !== "prenos" && <label>{t(type === "ulaz" ? "nacin" : "nacinPreuz")}<input value={nacin} onChange={e => setNacin(e.target.value)} /></label>}
            {type !== "prenos" && <label>{t("otpremnica")}<input value={otpremnica} onChange={e => setOtpremnica(e.target.value)} /></label>}
            {type === "ulaz" && <label>{t("dobavljac")}<input value={dobavljac} onChange={e => setDobavljac(e.target.value)} /></label>}
            {type === "ulaz" && <label>{t("nabavkaOrder")}<input value={eksterniId} onChange={e => setEksterniId(e.target.value)} /></label>}
            {type === "izlaz" && <label>{t("osnov")}<input value={osnov} onChange={e => setOsnov(e.target.value)} /></label>}
            {type === "izlaz" && <label>{t("preuzeo")}<input value={preuzeo} onChange={e => setPreuzeo(e.target.value)} /></label>}
            {type === "prenos" && <label>{t("napomena")}<input value={napomena} onChange={e => setNapomena(e.target.value)} /></label>}
          </div>
          {type === "ulaz" && <div className="toolbar"><label className="inline hint">{t("importNabHelp")}<input type="file" accept=".xlsx" onChange={onImport} /></label></div>}
          <datalist id="dl-items">{activeOnly(items).map(i => <option key={i.sifra} value={i.sifra}>{i.naziv}</option>)}</datalist>
          <div className="table-wrap" onKeyDown={gridKeys(addRow)}>
            <table className="data-table grid"><thead><tr><th>{t("sifra")}</th><th>{t("naziv")}</th><th>{t("kolicina")}</th>
              <th>{t(type === "prenos" ? "fromLoc" : "lokacija")}</th>{type === "prenos" && <th>{t("toLoc")}</th>}<th></th></tr></thead>
              <tbody>{lines.map(lineEl)}</tbody></table>
          </div>
          <div className="actions" style={{ marginTop: 12 }}>
            <button type="button" className="secondary" onClick={addRow}>{t("addRow")}</button>
            {book && <button type="submit" disabled={busy}>{t(type === "izlaz" ? "submitApproval" : "post")}</button>}
            <button type="button" className={book ? "secondary" : undefined} disabled={busy} onClick={() => submit("draft")}>{t(book ? "saveDraft" : "saveDraftSend")}</button>
            {editId && <button type="button" className="ghost" onClick={resetForm}>{t("cancel")}</button>}
          </div>
        </form>
      )}
      {err && <p className="err" role="alert">{err}</p>}{ok && <p className="ok" role="status">{ok}</p>}
      <h2>{t("docs")}</h2>
      {rows.length === 0 && <p>{t("noDocs")}</p>}
      {rows.map(d => {
        const mine = d.magacionerUid === me.uid;
        const canEditDraft = d.status === "nacrt" && (book || (role === "administrativac" && mine));
        const canDecide = d.status === "cekanje" && approver && (!mine || role === "admin");
        return (
          <div className="row" key={d.id}>
            <div>
              <strong>{d.datum}</strong> {d.otpremnica && <span>· {d.otpremnica}</span>} {d.dobavljac && <span>· {d.dobavljac}</span>} {d.preuzeo && <span>· {d.preuzeo}</span>} {d.eksterniId && <span>· {d.eksterniId}</span>}{" "}
              <span className={"badge " + BADGE[d.status]}>{t("st_" + d.status)}</span>{d.stornoZahtev && d.status === "proknjizen" && <span className="badge badge-amber" style={{ marginLeft: 6 }}>{t("stornoPending")}</span>}
              <div className="hint">{d.lines.map(l => `${l.sifra} × ${l.kolicina}`).join(", ")} · {d.magacionerIme}{d.pripremioIme ? ` · ${t("preparedBy")}: ${d.pripremioIme}` : ""}{d.odobrio ? ` · ${t("odobrio")}: ${d.odobrio}` : ""}</div>
              {d.stornoZahtev && d.status === "proknjizen" && <div className="hint">↩ {t("stornoReqInfo", { ime: d.stornoZahtev.ime, razlog: d.stornoZahtev.razlog })}</div>}
            </div>
            <div className="actions">
              {canEditDraft && <><button onClick={() => loadDraft(d)}>{t(book ? "loadDraft" : "edit")}</button>
                <button className="ghost danger" onClick={() => delDraft(d)}>{t("del")}</button></>}
              {type === "izlaz" && canDecide && <>
                <button onClick={() => approve(d, true)}>{t("approveIssue")}</button>
                <button className="secondary" onClick={() => approve(d, false)}>{t("rejectIssue")}</button></>}
              {d.status === "proknjizen" && approver && <button className="ghost danger" onClick={() => storno(d)}>{t("storno")}</button>}
              {d.status === "proknjizen" && approver && d.stornoZahtev && <button className="ghost" onClick={() => dropStornoReq(d)}>{t("stornoDeny")}</button>}
              {d.status === "proknjizen" && role === "magacioner" && !d.stornoZahtev && <button className="ghost" onClick={() => askStorno(d)}>{t("stornoAsk")}</button>}
            </div>
          </div>);
      })}
    </section>
  );
}
