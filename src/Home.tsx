import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { db } from "./firebase";
import { canApprove, canBook, canCount, col, loadLocs, pathOf, type Loc } from "./lib";

type Mv = { id: string; type: string; datum: string; sifra: string; locId: string; delta: number; createdByName?: string };
type Pend = { id: string; type: string; datum: string; magacionerUid?: string; magacionerIme?: string; lines: unknown[]; stornoZahtev?: { ime: string; razlog: string } };

export default function Home({ companyId, role, uid, go }: { companyId: string; role: string; uid: string; go: (tab: string) => void }) {
  const { t } = useTranslation();
  const [d, setD] = useState<{ items: number; locs: Loc[]; noPopis: string[]; pend: Pend[]; drafts: Pend[]; storno: Pend[]; popisWait: number; mv: Mv[]; names: Record<string, string> } | null>(null);
  const approver = canApprove(role); const book = canBook(role); const canPopis = canCount(role);

  useEffect(() => {
    (async () => {
      const [cnt, locs, pop, open, stor, mv] = await Promise.all([
        getCountFromServer(col(companyId, "items")), loadLocs(companyId), getDocs(col(companyId, "popisi")),
        getDocs(query(col(companyId, "docs"), where("status", "in", ["nacrt", "cekanje"]))),
        getDocs(query(col(companyId, "docs"), where("stornoZahtev", "!=", null))),
        getDocs(query(col(companyId, "movements"), orderBy("createdAt", "desc"), limit(8)))]);
      const openDocs = open.docs.map(x => ({ id: x.id, status: x.data().status as string, ...(x.data() as Omit<Pend, "id">) }));
      const withPopis = new Set(pop.docs.filter(x => x.data().status === "confirmed").map(x => x.data().warehouseId as string));
      const movs = mv.docs.map(x => ({ id: x.id, ...(x.data() as Omit<Mv, "id">) }));
      const names: Record<string, string> = {};
      await Promise.all([...new Set(movs.map(m => m.sifra))].map(async s => { const it = await getDoc(doc(db, "companies", companyId, "items", s)); if (it.exists()) names[s] = String(it.data().naziv ?? ""); }));
      setD({
        items: cnt.data().count, locs, names, mv: movs,
        noPopis: locs.filter(l => l.type === "warehouse" && !withPopis.has(l.id)).map(l => l.name),
        pend: openDocs.filter(x => x.status === "cekanje").sort((a, b) => b.datum.localeCompare(a.datum)),
        drafts: openDocs.filter(x => x.status === "nacrt" && (role !== "administrativac" || x.magacionerUid === uid)).sort((a, b) => b.datum.localeCompare(a.datum)),
        storno: stor.docs.map(x => ({ id: x.id, ...(x.data() as Omit<Pend, "id">) })).filter(x => (x as { status?: string }).status === "proknjizen"),
        popisWait: pop.docs.filter(x => x.data().status === "cekanje").length,
      });
    })();
  }, [companyId]);

  if (!d) return <p>…</p>;
  const stat = (v: number, label: string) => (
    <div className="panel" style={{ marginBottom: 0 }}><div style={{ fontSize: 28, fontWeight: 700 }}>{v}</div><div className="hint">{label}</div></div>);
  const typeLabel = (x: string) => x === "storno" ? t("mvStorno") : t("nav_" + x);

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 14, marginBottom: 20 }}>
        {stat(d.items, t("homeItems"))}
        {stat(d.locs.filter(l => l.type === "warehouse").length, t("homeWarehouses"))}
        {stat(d.locs.filter(l => l.type !== "warehouse").length, t("homeLocations"))}
        {approver && stat(d.pend.length, t("homePending"))}
        {approver && stat(d.storno.length, t("homeStornoReq"))}
        {approver && stat(d.popisWait, t("homePopisPending"))}
        {!approver && stat(d.drafts.length, t(book ? "homeDrafts" : "homeMyDrafts"))}
      </div>

      {d.noPopis.length > 0 && (
        <section className="panel"><h2>{t("homeNoPopis")}</h2>
          <p>{d.noPopis.join(", ")}</p>
          {canPopis && <div className="actions"><button type="button" onClick={() => go("popis")}>{t("nav_popis")}</button></div>}
        </section>)}

      {d.drafts.length > 0 && (book || role === "administrativac") && (
        <section className="panel"><h2>{t(book ? "homeDrafts" : "homeMyDrafts")}</h2>
          <div className="table-wrap"><table className="data-table"><thead><tr><th>{t("datum")}</th><th>{t("tip")}</th><th>{t("magacioner")}</th><th>{t("homeLines")}</th><th></th></tr></thead>
            <tbody>{d.drafts.map(p => <tr key={p.id}><td>{p.datum}</td><td>{t("nav_" + p.type)}</td><td>{p.magacionerIme ?? ""}</td><td className="num">{p.lines.length}</td>
              <td><button type="button" className="ghost" onClick={() => go(p.type)}>{t("openIt")}</button></td></tr>)}</tbody></table></div>
        </section>)}

      {approver && d.storno.length > 0 && (
        <section className="panel"><h2>{t("homeStornoReq")}</h2>
          <div className="table-wrap"><table className="data-table"><thead><tr><th>{t("datum")}</th><th>{t("tip")}</th><th>{t("magacioner")}</th><th></th></tr></thead>
            <tbody>{d.storno.map(p => <tr key={p.id}><td>{p.datum}</td><td>{t("nav_" + p.type)}</td><td>{p.stornoZahtev?.ime}: {p.stornoZahtev?.razlog}</td>
              <td><button type="button" className="ghost" onClick={() => go(p.type)}>{t("openIt")}</button></td></tr>)}</tbody></table></div>
        </section>)}

      {approver && d.popisWait > 0 && (
        <section className="panel"><h2>{t("homePopisPending")}</h2>
          <div className="actions"><button type="button" onClick={() => go("popis")}>{t("nav_popis")}</button></div>
        </section>)}

      {approver && d.pend.length > 0 && (
        <section className="panel"><h2>{t("homePendingList")}</h2>
          <div className="table-wrap"><table className="data-table"><thead><tr><th>{t("datum")}</th><th>{t("magacioner")}</th><th>{t("homeLines")}</th></tr></thead>
            <tbody>{d.pend.map(p => <tr key={p.id}><td>{p.datum}</td><td>{p.magacionerIme ?? ""}</td><td className="num">{p.lines.length}</td></tr>)}</tbody></table></div>
          <div className="actions"><button type="button" onClick={() => go("izlaz")}>{t("homeOpenIssues")}</button></div>
        </section>)}

      <section className="panel"><h2>{t("homeRecent")}</h2>
        {d.mv.length === 0 ? <p className="hint">{t("homeNoMoves")}</p> :
          <div className="table-wrap"><table className="data-table"><thead><tr><th>{t("datum")}</th><th>{t("tip")}</th><th>{t("sifra")}</th><th>{t("naziv")}</th><th>{t("lokacija")}</th><th>{t("kolicina")}</th><th>{t("magacioner")}</th></tr></thead>
            <tbody>{d.mv.map(m => <tr key={m.id}><td>{m.datum}</td><td>{typeLabel(m.type)}</td><td>{m.sifra}</td><td className="nm">{d.names[m.sifra] ?? ""}</td>
              <td>{pathOf(d.locs, m.locId)}</td><td className="num" style={{ color: m.delta > 0 ? "var(--color-success)" : "var(--color-danger)" }}>{m.delta > 0 ? `+${m.delta}` : m.delta}</td><td>{m.createdByName ?? ""}</td></tr>)}</tbody></table></div>}
      </section>
    </>
  );
}
