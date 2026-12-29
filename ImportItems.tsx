import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import readXlsxFile, { readSheetNames } from "read-excel-file";
import { doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { db } from "./firebase";
import type { Item } from "./itemRules";
import { assign, columnsOf, fillable, guessHeader, guessPicks, parseRows, text, type Field, type Pick } from "./importParse";

const PICKS: Pick[] = ["sifra", "kategorija", "naziv", "model", "jm", "napomena", "sifraModel"];
const REQUIRED: Field[] = ["sifra", "naziv", "kategorija", "jm"];

type Props = { companyId: string; existing: Map<string, Item>; canUpdate: boolean; onDone: () => void };

export default function ImportItems({ companyId, existing, canUpdate, onDone }: Props) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<string[]>([]); const [sheet, setSheet] = useState("");
  const [data, setData] = useState<unknown[][] | null>(null);
  const [header, setHeader] = useState(0); const [picks, setPicks] = useState<Pick[]>([]);
  const [defKategorija, setDefKategorija] = useState(""); const [defJm, setDefJm] = useState("");
  const [replaceSlash, setReplaceSlash] = useState(true); const [fill, setFill] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const [busy, setBusy] = useState(false);

  const width = useMemo(() => data ? data.reduce((w, r) => Math.max(w, r.length), 0) : 0, [data]);
  const applyHeader = (d: unknown[][], h: number) => {
    setHeader(h); setPicks(guessPicks(d[h] ?? [], d.reduce((w, r) => Math.max(w, r.length), 0)));
  };
  const loadSheet = async (f: File, name: string) => {
    setMsg(null); setData(null); setSheet(name);
    try {
      const d = await readXlsxFile(f, { sheet: name }) as unknown[][];
      if (!d.length) { setMsg({ ok: false, text: t("impEmptySheet") }); return; }
      setData(d); applyHeader(d, guessHeader(d));
    } catch (ex) { console.error(ex); setMsg({ ok: false, text: t("importRead") }); }
  };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return;
    setFile(f); setData(null); setSheets([]); setMsg(null); setFill(false); setDefKategorija(""); setDefJm("");
    try {
      const names = await readSheetNames(f);
      setSheets(names);
      await loadSheet(f, names.includes("ŠIFRARNIK") ? "ŠIFRARNIK" : names[0]);
    } catch (ex) { console.error(ex); setMsg({ ok: false, text: t("importRead") }); }
  };

  const cols = columnsOf(picks);
  // Kategorija i J. mere mogu da dođu iz upisane vrednosti; šifra i naziv moraju iz kolone.
  const missing = REQUIRED.filter(f => cols[f] < 0 && !(f === "kategorija" && defKategorija.trim()) && !(f === "jm" && defJm.trim()));
  const rows = useMemo(
    () => data ? parseRows(data, { header, picks, defKategorija, defJm, replaceSlash }, existing) : [],
    [data, header, picks, defKategorija, defJm, replaceSlash, existing]);
  const ready = !!data && missing.length === 0;
  const fresh = rows.filter(r => r.status === "new");
  const errs = rows.filter(r => r.status === "error");
  const toFill = canUpdate && cols.model >= 0 && cols.sifra >= 0 ? fillable(rows, existing) : [];
  const fillCount = fill ? toFill.length : 0;
  const replaced = rows.filter(r => r.replaced).length;

  const run = async () => {
    setBusy(true); setMsg(null);
    let added = 0, filled = 0;
    const ref = (s: string) => doc(db, "companies", companyId, "items", s);
    try {
      for (let i = 0; i < fresh.length; i += 400) {
        const part = fresh.slice(i, i + 400); const b = writeBatch(db);
        part.forEach(r => {
          const { model, ...rest } = r.item;
          b.set(ref(r.item.sifra), { ...rest, ...(model ? { model } : {}), createdAt: serverTimestamp() });
        });
        await b.commit(); added += part.length;
      }
      if (fill) for (let i = 0; i < toFill.length; i += 400) {
        const part = toFill.slice(i, i + 400); const b = writeBatch(db);
        part.forEach(r => b.update(ref(r.item.sifra), { model: r.item.model }));
        await b.commit(); filled += part.length;
      }
      setMsg({ ok: true, text: t("impDone", { n: added, m: filled }) });
      setData(null); setSheets([]); setFill(false);
    } catch (ex) {
      console.error(ex);
      setMsg({ ok: false, text: `${t("errSave")} ${t("impDone", { n: added, m: filled })} ${cols.model >= 0 ? t("impRules") : ""}` });
    }
    setBusy(false); onDone();
  };

  const first = data?.slice(header + 1).filter(r => r.some(c => text(c) !== "")).slice(0, 5) ?? [];
  return (
    <div className="subform">
      <p className="hint">{t("importHelp")}</p>
      <input type="file" accept=".xlsx" onChange={onFile} disabled={busy} />

      {file && sheets.length > 0 && (
        <div className="toolbar">
          <label>{t("impSheet")}
            <select value={sheet} onChange={e => loadSheet(file, e.target.value)}>{sheets.map(s => <option key={s}>{s}</option>)}</select></label>
          {data && <label>{t("impHeaderRow")}
            <select value={header} onChange={e => applyHeader(data, Number(e.target.value))}>
              {data.slice(0, 30).map((r, i) => <option key={i} value={i}>{i + 1}: {r.map(text).filter(Boolean).slice(0, 4).join(" | ").slice(0, 70)}</option>)}
            </select></label>}
        </div>
      )}

      {data && <>
        <p>{t("impPick")}</p>
        <div className="table-wrap"><table className="data-table">
          <thead><tr>{Array.from({ length: width }, (_, i) => (
            <th key={i}>
              <div>{text(data[header]?.[i]) || t("impColumn", { n: i + 1 })}</div>
              <select aria-label={t("impColumn", { n: i + 1 })} value={picks[i] ?? ""} onChange={e => setPicks(assign(picks, i, e.target.value as Pick))}>
                <option value="">{t("impSkip")}</option>
                {PICKS.map(p => <option key={p} value={p}>{t(p)}</option>)}
              </select>
            </th>))}</tr></thead>
          <tbody>{first.map((r, n) => <tr key={n}>{Array.from({ length: width }, (_, i) => <td key={i}>{text(r[i]).slice(0, 60)}</td>)}</tr>)}</tbody>
        </table></div>

        <div className="toolbar">
          <label>{t("impDefKategorija")}<input value={defKategorija} onChange={e => setDefKategorija(e.target.value)} /></label>
          <label>{t("impDefJm")}<input value={defJm} onChange={e => setDefJm(e.target.value)} placeholder="kom" /></label>
        </div>
        <label className="inline"><input type="checkbox" checked={replaceSlash} onChange={e => setReplaceSlash(e.target.checked)} />{t("impSlash")}{replaced > 0 && ` (${replaced})`}</label>

        {ready && <>
          <p>{t("importNew")}: <strong>{fresh.length}</strong> · {t("importExisting")}: {rows.length - fresh.length - errs.length} · {t("importErrors")}: {errs.length}</p>
          {errs.slice(0, 20).map(r => <p className="err" key={r.row}>{t("row")} {r.row}: {r.item.sifra || "—"} ({t(r.why!)})</p>)}
          {toFill.length > 0 && <label className="inline"><input type="checkbox" checked={fill} onChange={e => setFill(e.target.checked)} />{t("impFill", { n: toFill.length })}</label>}
        </>}
        {/* Dugme je uvek vidljivo; kad je onemogućeno, pored njega piše zašto. */}
        {!ready && <p className="err">{t("importMissing", { cols: missing.map(f => t(f)).join(", ") })}</p>}
        {ready && fresh.length + fillCount === 0 && <p className="err">{t("impNothing")}</p>}
        <div className="actions"><button type="button" disabled={busy || !ready || fresh.length + fillCount === 0} onClick={run}>{t("importDo")} ({ready ? fresh.length + fillCount : 0})</button></div>
      </>}
      {msg && <p className={msg.ok ? "ok" : "err"} role="status">{msg.text}</p>}
    </div>
  );
}
