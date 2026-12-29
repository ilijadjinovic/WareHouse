import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { collection, deleteField, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, serverTimestamp, Timestamp, updateDoc, where } from "firebase/firestore";
import { sendPasswordResetEmail } from "firebase/auth";
import { auth, db } from "./firebase";

type Row = { id: string; name: string; status: string; warehouses: string[]; ownerUid: string; createdAt?: Timestamp; suspendedAt?: Timestamp };
type U = { id: string; email: string; ime?: string; prezime?: string; role: string; active: boolean; companyId: string };
type Stats = { wh: number; sub: number; pos: number; items: number; onStock: number; pending: number; last: Timestamp | null; popis: { name: string; status: string }[] };

const BADGE: Record<string, string> = { pending: "badge-amber", approved: "badge-green", rejected: "badge-red", suspended: "badge-red" };
const ROLES = ["admin", "rukovodilac", "magacioner", "administrativac"];
const toUser = (d: { id: string; data: () => unknown }): U => { const x = d.data() as Omit<U, "id">; return { ...x, id: d.id, active: x.active !== false }; };

function useFmt() {
  const { i18n } = useTranslation();
  return (ts?: Timestamp | null) => ts ? ts.toDate().toLocaleDateString(i18n.language === "sr" ? "sr-Latn-RS" : "en-GB") : "—";
}

export default function MasterPanel() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Row[]>([]); const [users, setUsers] = useState<U[]>([]);
  const [sel, setSel] = useState<string | null>(null); const [err, setErr] = useState("");
  const load = async () => {
    try {
      const [c, u] = await Promise.all([getDocs(collection(db, "companies")), getDocs(collection(db, "users"))]);
      setRows(c.docs.map(d => ({ id: d.id, ...(d.data() as Omit<Row, "id">) })));
      setUsers(u.docs.map(toUser));
    } catch { setErr(t("mp_errLoad")); }
  };
  useEffect(() => { load(); }, []);
  const set = async (id: string, status: string) => {
    setErr("");
    try { await updateDoc(doc(db, "companies", id), { status }); await load(); } catch { setErr(t("errUpdate")); }
  };
  const row = rows.find(r => r.id === sel);
  if (sel && row) return <CompanyDetail key={row.id} row={row} onBack={() => { setSel(null); load(); }} />;
  const cnt = (cid: string) => { const m = users.filter(u => u.companyId === cid); return `${m.filter(u => u.active).length} / ${m.length}`; };
  return (
    <section className="panel">
      {rows.length === 0 ? <p className="muted">{t("noCompanies")}</p> : (
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th>{t("companyName")}</th><th>{t("warehouses")}</th><th>{t("mp_usersCol")}</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.id} style={{ cursor: "pointer" }} tabIndex={0} onClick={() => setSel(r.id)}
              onKeyDown={e => { if (e.target === e.currentTarget && e.key === "Enter") setSel(r.id); }}>
              <td><strong>{r.name}</strong></td><td>{r.warehouses?.join(", ")}</td><td>{cnt(r.id)}</td>
              <td><span className={"badge " + (BADGE[r.status] ?? "badge-gray")}>{t("st_" + r.status)}</span></td>
              <td><div className="actions" onClick={e => e.stopPropagation()}>
                {(r.status === "pending" || r.status === "rejected") && <button onClick={() => set(r.id, "approved")}>{t("approve")}</button>}
                {r.status === "pending" && <button className="secondary" onClick={() => set(r.id, "rejected")}>{t("reject")}</button>}
                {r.status === "rejected" && <button className="ghost" onClick={() => set(r.id, "pending")}>{t("reopen")}</button>}
                <button className="ghost" onClick={() => setSel(r.id)}>{t("mp_open")}</button>
              </div></td>
            </tr>))}</tbody></table></div>
      )}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}

function CompanyDetail({ row: first, onBack }: { row: Row; onBack: () => void }) {
  const { t } = useTranslation(); const fmt = useFmt();
  const [row, setRow] = useState<Row>(first); const [users, setUsers] = useState<U[]>([]);
  const [stats, setStats] = useState<Stats | null>(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const cid = row.id;

  const loadRow = async () => { const s = await getDoc(doc(db, "companies", cid)); if (s.exists()) setRow({ id: cid, ...(s.data() as Omit<Row, "id">) }); };
  const loadUsers = async () => { const s = await getDocs(query(collection(db, "users"), where("companyId", "==", cid))); setUsers(s.docs.map(toUser)); };
  const loadStats = async () => {
    const base = (n: string) => collection(db, "companies", cid, n);
    const [locs, items, stock, pend, last] = await Promise.all([
      getDocs(base("locations")), getCountFromServer(base("items")),
      getDocs(query(base("stock"), where("qty", ">", 0))),
      getCountFromServer(query(base("docs"), where("status", "==", "cekanje"))),
      getDocs(query(base("movements"), orderBy("createdAt", "desc"), limit(1))),
    ]);
    const act = locs.docs.filter(d => d.data().active !== false);
    const whs = act.filter(d => d.data().type === "warehouse");
    const popis = await Promise.all(whs.map(async w => {
      const p = await getDoc(doc(db, "companies", cid, "popisi", w.id));
      return { name: String(w.data().name), status: p.exists() ? String(p.data().status) : "none" };
    }));
    setStats({
      wh: whs.length, sub: act.filter(d => d.data().type === "sub").length, pos: act.filter(d => d.data().type === "pos").length,
      items: items.data().count, onStock: new Set(stock.docs.map(d => d.data().sifra)).size, pending: pend.data().count,
      last: (last.docs[0]?.data().createdAt as Timestamp | undefined) ?? null, popis: popis.sort((a, b) => a.name.localeCompare(b.name)),
    });
  };
  useEffect(() => { loadUsers().catch(() => setErr(t("mp_errLoad"))); loadStats().catch(() => setErr(t("mp_errLoad"))); }, [cid]);

  const activeAdmins = users.filter(u => u.role === "admin" && u.active).length;
  const lastAdmin = (u: U) => u.role === "admin" && u.active && activeAdmins <= 1;
  const patch = async (u: U, data: Partial<Pick<U, "role" | "active">>) => {
    setErr(""); setMsg("");
    try { await updateDoc(doc(db, "users", u.id), data); await loadUsers(); } catch { setErr(t("errUpdate")); }
  };
  const changeRole = (u: U, role: string) => {
    if (role !== "admin" && lastAdmin(u)) { setErr(t("mp_lastAdmin")); return; }
    patch(u, { role });
  };
  const toggle = (u: U) => {
    if (u.active) {
      if (lastAdmin(u)) { setErr(t("mp_lastAdmin")); return; }
      if (!window.confirm(t("mp_confirmDeact", { email: u.email }))) return;
    }
    patch(u, { active: !u.active });
  };
  const sendLink = async (u: U) => {
    setErr(""); setMsg("");
    try { await sendPasswordResetEmail(auth, u.email); setMsg(t("resetSent", { email: u.email })); } catch { setErr(t("errReset")); }
  };
  const setStatus = async (status: string, extra: Record<string, unknown> = {}, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setErr(""); setMsg("");
    try { await updateDoc(doc(db, "companies", cid), { status, ...extra }); await loadRow(); } catch { setErr(t("errUpdate")); }
  };

  const v = (n: number | string | undefined) => stats ? n : "…";
  const byRole = ROLES.map(r => [r, users.filter(u => u.active && u.role === r).length] as const).filter(([, n]) => n > 0);
  const card = (label: string, value: React.ReactNode, cls = "") => <div className={"stat-card " + cls} key={label}><div className="stat-label">{label}</div><div className="stat-value">{value}</div></div>;

  return (
    <section className="panel">
      <div className="toolbar"><button type="button" className="ghost" onClick={onBack}>{t("mp_back")}</button></div>
      <h2 style={{ marginTop: 8 }}>{row.name} <span className={"badge " + (BADGE[row.status] ?? "badge-gray")}>{t("st_" + row.status)}</span></h2>
      <p className="hint">{t("mp_registered")}: {fmt(row.createdAt)}{row.status === "suspended" && row.suspendedAt ? ` · ${t("mp_suspendedOn", { d: fmt(row.suspendedAt) })}` : ""}</p>

      <div className="stat-grid" style={{ marginTop: 16 }}>
        {card(t("mp_usersCol"), `${users.filter(u => u.active).length} / ${users.length}`)}
        {card(t("mp_wh"), v(stats?.wh))}
        {card(t("mp_sub"), v(stats?.sub))}
        {card(t("mp_pos"), v(stats?.pos))}
        {card(t("mp_items"), v(stats?.items))}
        {card(t("mp_onStock"), v(stats?.onStock))}
        {card(t("mp_pending"), v(stats?.pending), stats && stats.pending > 0 ? "amber" : "")}
        {card(t("mp_last"), <span style={{ fontSize: 22 }}>{stats ? fmt(stats.last) : "…"}</span>)}
      </div>
      {byRole.length > 0 && <p className="hint">{t("mp_byRole")}: {byRole.map(([r, n]) => `${t("role_" + r)} ${n}`).join(" · ")}</p>}

      <h3 style={{ marginTop: 24 }}>{t("mp_popisTitle")}</h3>
      {!stats ? <p className="muted">…</p> : stats.popis.length === 0 ? <p className="muted">{t("mp_noWh")}</p> :
        stats.popis.map(p => <div className="row" key={p.name}><div><strong>{p.name}</strong></div><div><span className={"badge " + (p.status === "confirmed" ? "badge-green" : p.status === "none" ? "badge-gray" : "badge-amber")}>{t("mp_popis_" + p.status)}</span></div></div>)}

      <h3 style={{ marginTop: 24 }}>{t("mp_usersTitle")}</h3>
      {users.length === 0 ? <p className="muted">…</p> : users.map(u => {
        const full = [u.ime, u.prezime].filter(Boolean).join(" ");
        return (
          <div className="row" key={u.id} style={{ opacity: u.active ? 1 : 0.55 }}>
            <div>{full ? full + " · " : ""}{u.email}{!u.active && <span className="badge badge-gray" style={{ marginLeft: 8 }}>{t("mp_userOff")}</span>}</div>
            <div className="actions">
              <select aria-label={t("role")} value={u.role} onChange={e => changeRole(u, e.target.value)}>
                {ROLES.map(r => <option key={r} value={r}>{t("role_" + r)}</option>)}
              </select>
              <button type="button" className={u.active ? "secondary" : ""} onClick={() => toggle(u)}>{t(u.active ? "mp_deactivate" : "mp_activate")}</button>
              <button type="button" className="ghost" onClick={() => sendLink(u)}>{t("resetLinkUser")}</button>
            </div>
          </div>);
      })}

      <h3 style={{ marginTop: 24 }}>{t("mp_accessTitle")}</h3>
      <div className="actions">
        {row.status === "approved" && <button type="button" className="danger" onClick={() => setStatus("suspended", { suspendedAt: serverTimestamp() }, t("mp_confirmSuspend", { name: row.name }))}>{t("mp_suspend")}</button>}
        {row.status === "suspended" && <button type="button" onClick={() => setStatus("approved", { suspendedAt: deleteField() }, t("mp_confirmRestore", { name: row.name }))}>{t("mp_restore")}</button>}
        {(row.status === "pending" || row.status === "rejected") && <button type="button" onClick={() => setStatus("approved")}>{t("approve")}</button>}
        {row.status === "pending" && <button type="button" className="secondary" onClick={() => setStatus("rejected")}>{t("reject")}</button>}
        {row.status === "rejected" && <button type="button" className="ghost" onClick={() => setStatus("pending")}>{t("reopen")}</button>}
      </div>
      {row.status === "approved" && <p className="hint">{t("mp_suspendHint")}</p>}
      {msg && <p className="hint" role="status">{msg}</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}
