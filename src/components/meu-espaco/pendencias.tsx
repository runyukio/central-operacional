"use client";

import { AbsenceNoticeField } from "@/components/absence-notice-field";
import { ABSENCE_NOTICE_REQUIRED, absenceNoticeLabel, requiresAbsenceNotice } from "@/lib/absence-notice";
import { scheduleDisplayLabel } from "@/lib/schedule-display-label";
import { useEffect, useState } from "react";
import { SpaceCoveragePanel } from "./requerido";
import { spaceAge, spaceAgePriority } from "@/lib/meu-espaco-order";
import styles from "./space.module.css";
import { Check, ChevronDown } from "lucide-react";
import { apiJson, FormInput } from "@/components/modules/shared";
import { officialAbsenceReasons } from "@/lib/absence-reasons";
import { createSpacePendingFeed, emptySpaceFeed, type SpacePendingPage } from "@/lib/meu-espaco-feed";
import type { SpacePending } from "@/lib/meu-espaco-contract";
import { WORK_HOUR_JUSTIFICATIONS_ENABLED } from "@/lib/work-hour-justifications-feature";
import { formatMinutesToHHMM } from "@/lib/work-hours-rules";
import { dateLabel, SpaceButtons, SpaceLoad, useSpaceRead } from "./shared";

function PendingDetail({ row, supervisorId, canRespond: canRespondToSpace, onAnswered }: { row: SpacePending; supervisorId: string; canRespond: boolean; onAnswered: (row: SpacePending) => void }) {
  const canRespond = canRespondToSpace && row.canRespond !== false && (WORK_HOUR_JUSTIFICATIONS_ENABLED || row.kind !== "hours");
  const endpoint = `/api/meu-espaco/pendencias/${row.kind}/${encodeURIComponent(row.id)}?${new URLSearchParams({ supervisorId })}`;
  const history = useSpaceRead<{ history: Array<{ id: string; date: string; actor: string; text: string }> }>(endpoint);
  const [reason, setReason] = useState("");
  const [reasonCategory, setReasonCategory] = useState("Operacional");
  const [justification, setJustification] = useState("");
  const [notifiedWithin48h, setNotifiedWithin48h] = useState<boolean | null>(row.notifiedWithin48h ?? null);
  const noticeRequired = row.kind === "absence" && requiresAbsenceNotice(row.status);
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  async function decideOvertime(action: "approve" | "reject") {
    if (saving) return;
    if (!justification.trim()) { setError(action === "approve" ? "Informe a justificativa da aprovação." : "Informe o motivo da recusa."); return; }
    setSaving(true); setError("");
    try {
      const result = await apiJson<{ data: SpacePending }>(endpoint, { method: "POST", body: JSON.stringify({
        action, version: row.version, justification: justification.trim()
      }) });
      onAnswered(result.data);
    } catch (error) { setError(error instanceof Error ? error.message : "Não foi possível decidir. Sua resposta foi mantida."); }
    finally { setSaving(false); }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (saving) return;
    if (noticeRequired && typeof notifiedWithin48h !== "boolean") { setError(ABSENCE_NOTICE_REQUIRED); return; }
    setSaving(true); setError("");
    try {
      const result = await apiJson<{ data: SpacePending }>(endpoint, { method: "POST", body: JSON.stringify({ justification, ...(row.kind === "absence" ? { reason, reasonCategory, notifiedWithin48h } : {}) }) });
      onAnswered(result.data);
    } catch (error) { setError(error instanceof Error ? error.message : "Não foi possível salvar. Sua resposta foi mantida."); }
    finally { setSaving(false); }
  }
  return <div className="mt-4 border-t border-border pt-4">
    {row.kind === "overtime" ? <div className="mb-3 space-y-2 text-sm">
      <p>Regra: {row.ruleLabel} · Turno: {row.plannedStart || "—"}–{row.plannedEnd || "—"}</p>
      <p>Captura: {row.capturedMinutes == null ? "Sem dados" : formatMinutesToHHMM(row.capturedMinutes)} · Total calculado: {formatMinutesToHHMM((row.calculatedHours ?? 0) * 60)}</p>
      <p>Horas contabilizadas: {formatMinutesToHHMM((row.effectiveHours ?? 0) * 60)} · Excedente: {formatMinutesToHHMM((row.excessHours ?? 0) * 60)}</p>
      {row.pending ? <p className="font-bold text-amber-700">Horas em validação: {formatMinutesToHHMM((row.excessHours ?? 0) * 60)}. O excedente só entra no total após aprovação.</p> : <p className="font-bold">{row.status === "APPROVED" ? "Excedente aprovado" : "Excedente recusado"}{row.answeredBy ? ` por ${row.answeredBy}` : ""}{row.answeredAt ? ` em ${new Date(row.answeredAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : ""}</p>}
    </div> : null}
    {noticeRequired && (!row.pending || !canRespond) ? <p className="mb-3 text-sm font-bold">Aviso dentro de 48h: {absenceNoticeLabel(row.notifiedWithin48h)}</p> : null}
    {row.kind === "hours" ? <p className="mb-3 text-sm text-muted">Classificação: {row.reason} · Previsto: {row.plannedStart || "—"}–{row.plannedEnd || "—"} · Captura na ocorrência: {row.capturedMinutes == null ? "Sem dados" : formatMinutesToHHMM(row.capturedMinutes).padStart(5, "0")}</p> : null}
    {canRespond && row.pending && row.kind === "overtime" ? <div className="space-y-3">
      <label className="block text-sm font-bold">Justificativa (obrigatória para aprovar ou recusar)<textarea required maxLength={10000} value={justification} onChange={(event) => setJustification(event.target.value)} className="premium-control mt-2 min-h-24 w-full p-3 font-normal" /></label>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      <div className="flex flex-wrap gap-3"><button type="button" disabled={saving} onClick={() => void decideOvertime("approve")} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? "Salvando…" : "Aprovar excedente"}</button><button type="button" disabled={saving} onClick={() => void decideOvertime("reject")} className="rounded-xl border border-red-300 px-4 py-2 text-sm font-bold text-red-700 disabled:opacity-50">Recusar excedente</button></div>
    </div> : canRespond && row.pending ? <form onSubmit={submit} className="space-y-3">
      {row.kind === "absence" ? <label className="block text-sm font-bold">Motivo<select required value={reason} onChange={(e) => setReason(e.target.value)} className="premium-control mt-2 w-full p-2"><option value="">Selecione o motivo</option>{officialAbsenceReasons.map((value) => <option key={value} value={value}>{scheduleDisplayLabel(value)}</option>)}</select></label> : null}
      {row.kind === "absence" ? <label className="block text-sm font-bold">Categoria<select value={reasonCategory} onChange={(e) => setReasonCategory(e.target.value)} className="premium-control mt-2 w-full p-2">{["Cronograma", "Operacional", "Saúde", "Infraestrutura", "Equipamentos", "Internet", "Outros"].map((value) => <option key={value} value={value}>{scheduleDisplayLabel(value)}</option>)}</select></label> : null}
      {noticeRequired ? <AbsenceNoticeField value={notifiedWithin48h} onChange={setNotifiedWithin48h} /> : null}
      <label className="block text-sm font-bold">{row.kind === "absence" ? "Descrição da ocorrência" : "Justificativa de aderência"}<textarea required minLength={row.kind === "hours" ? 5 : 1} maxLength={10000} value={justification} onChange={(e) => setJustification(e.target.value)} className="premium-control mt-2 min-h-24 w-full p-3 font-normal" /></label>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"><Check className="h-4 w-4" />{saving ? "Salvando…" : "Enviar justificativa"}</button>
    </form> : <div className="space-y-2 text-sm"><p>{row.pending ? "Seu perfil acompanha esta pendência em modo de consulta." : `Motivo: ${row.reason || "—"}`}</p>{row.justification ? <p className="whitespace-pre-wrap">{row.justification}</p> : null}{/^https?:\/\//i.test(row.evidenceUrl) ? <a href={row.evidenceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Abrir evidência</a> : null}</div>}
    <details className="mt-4 text-sm"><summary className="cursor-pointer font-bold">Histórico original</summary><SpaceLoad {...history} />{history.data?.history.length ? <ol className="mt-3 space-y-3">{history.data.history.map((entry) => <li key={entry.id} className="border-l-2 border-border pl-3"><p className="text-xs text-muted">{new Date(entry.date).toLocaleString("pt-BR")} · {entry.actor}</p><p className="whitespace-pre-wrap">{entry.text}</p></li>)}</ol> : !history.loading && !history.error ? <p className="mt-2 text-muted">Nenhuma resposta registrada.</p> : null}<p className="mt-2 text-xs text-muted">Até 30 registros mais recentes do fluxo original.</p></details>
  </div>;
}

export function SpacePendingTab({ supervisorId, lobs, canRespond, onAnswered, initialKind = "all", requiredCount = 0 }: { supervisorId: string; lobs: string[]; canRespond: boolean; onAnswered: () => void; initialKind?: string; requiredCount?: number }) {
  const initialFilterKind = !WORK_HOUR_JUSTIFICATIONS_ENABLED && initialKind === "hours" ? "overtime" : initialKind;
  const [filters, setFilters] = useState({ order: "asc", kind: initialFilterKind, state: "pending", search: "", lob: "", startDate: "", endDate: "" });
  const [search, setSearch] = useState("");
  const [opened, setOpened] = useState("");
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [state, setState] = useState(emptySpaceFeed);
  const [feed] = useState(() => createSpacePendingFeed(async (query, cursor, signal) => {
    const params = new URLSearchParams(query); if (cursor) params.set("cursor", cursor);
    return apiJson<SpacePendingPage>(`/api/meu-espaco/pendencias?${params}`, { signal });
  }, setState));
  const query = new URLSearchParams({ ...filters, kind: filters.kind === "required" ? "all" : filters.kind, search, supervisorId }).toString();
  const rows = WORK_HOUR_JUSTIFICATIONS_ENABLED ? state.rows : state.rows.filter((row) => row.kind !== "hours");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const valid = !filters.startDate || !filters.endDate || filters.startDate <= filters.endDate;
  useEffect(() => { const timer = setTimeout(() => setSearch(filters.search.trim()), 300); return () => clearTimeout(timer); }, [filters.search]);
  useEffect(() => {
    setOpened("");
    if (filters.kind === "required" || !valid || search !== filters.search.trim()) { feed.invalidate(); return; }
    void feed.reset(query); return () => feed.invalidate();
  }, [query, valid, search, filters.search, filters.kind, feed]);
  function change(patch: Partial<typeof filters>) { feed.invalidate(); setFilters((value) => ({ ...value, ...patch })); }
  return <div className="space-y-4">
    <section className="card space-y-4 p-4" aria-label="Filtros de pendências">
      <div className={styles.compactFilters}><SpaceButtons label="Tipo" value={filters.kind} onChange={(kind) => change({ kind })} options={[{ id: "all", label: "Todas" }, { id: "absence", label: "Faltas" }, ...(WORK_HOUR_JUSTIFICATIONS_ENABLED ? [{ id: "hours", label: "Horas" }] : []), { id: "overtime", label: "Excedente de horas" }, { id: "required", label: `Requerido (${requiredCount})` }]} />{filters.kind !== "required" ? <><SpaceButtons label="Situação das pendências" value={filters.state} onChange={(state) => change({ state })} options={[{ id: "pending", label: "Pendentes" }, { id: "answered", label: "Respondidas" }]} /><SpaceButtons label="Ordem das pendências" value={filters.order} onChange={(order) => change({ order })} options={[{ id: "asc", label: "Mais antigas" }, { id: "desc", label: "Mais recentes" }]} /></> : null}</div>
      {filters.kind !== "required" ? <>
      <div className="flex flex-wrap items-end gap-4"><FormInput label="Parceiro" value={filters.search} onChange={(search) => change({ search })} placeholder="Nome ou WB" /><button type="button" onClick={() => change({ kind: "all", state: "pending", order: "asc", search: "", lob: "", startDate: "", endDate: "" })} className="pb-3 text-xs font-bold text-blue-600">Limpar filtros</button></div>
      <details><summary className="cursor-pointer text-xs font-bold text-blue-600">Mais filtros · {filters.lob || "Todas as LOBs"} · {filters.startDate || filters.endDate ? `${dateLabel(filters.startDate)} a ${filters.endDate ? dateLabel(filters.endDate) : "hoje"}` : "todas as datas até hoje"}</summary><div className="mt-3 space-y-3"><SpaceButtons label="LOB das pendências" value={filters.lob} onChange={(lob) => change({ lob })} options={[{ id: "", label: "Todas as LOBs" }, ...lobs.map((lob) => ({ id: lob, label: lob }))]} /><div className="grid gap-3 sm:grid-cols-2"><FormInput label="Ocorrências desde (opcional)" type="date" value={filters.startDate} onChange={(startDate) => change({ startDate })} /><FormInput label="Ocorrências até (opcional)" type="date" value={filters.endDate} onChange={(endDate) => change({ endDate })} /></div></div></details>
      <p className="text-xs text-muted">Pendências incluem meses anteriores. As cores indicam antiguidade, não atraso de SLA.</p>
      {!valid ? <p role="alert" className="text-sm text-red-700">A data inicial deve ser anterior ou igual à final.</p> : null}
      </> : null}
    </section>
    {filters.kind === "required" ? <SpaceCoveragePanel supervisorId={supervisorId} /> : filters.kind === "all" ? <details className="card p-4" onToggle={(event) => setCoverageOpen(event.currentTarget.open)}><summary className="cursor-pointer text-sm font-bold">Requerido · {requiredCount} alertas de cobertura</summary>{coverageOpen ? <div className="mt-4"><SpaceCoveragePanel supervisorId={supervisorId} /></div> : null}</details> : null}
    {filters.kind !== "required" ? <>
    {message ? <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{message}</p> : null}
    <SpaceLoad loading={state.loading || search !== filters.search.trim()} error={state.error} retry={() => void feed.retry()} />
    {valid && !state.loading && search === filters.search.trim() ? <>
      {!rows.length && state.initialized && !state.error ? <div className="card p-8 text-center text-muted">Nenhuma ocorrência encontrada para estes filtros.</div> : null}
      {rows.map((row) => { const key = `${row.kind}:${row.id}`; return <article key={key} className="card p-4">
        <button type="button" onClick={() => setOpened(opened === key ? "" : key)} aria-expanded={opened === key} className="flex w-full flex-wrap items-center justify-between gap-3 text-left">
          <div><p className="font-bold text-navy-950">{row.employeeName} <span className="text-xs font-medium text-muted">{row.wbLogin}</span></p><p className="mt-1 text-xs text-muted">{dateLabel(row.date)} · {row.lob} · Responsável: {row.supervisor}</p></div>
          <div className="flex flex-wrap items-center gap-3"><span className={styles.ageBadge} data-priority={spaceAgePriority(row.date, today, row.oldestDate === row.date, row.pending)} title="Prioridade visual pela antiguidade; não indica atraso de SLA">{spaceAge(row.date, today)}{row.pending && row.oldestDate === row.date ? " · Mais antiga" : ""}</span><span className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-bold">{row.kind === "overtime" ? "Excedente de horas" : row.kind === "hours" ? "Aderência de horas" : "Falta / ocorrência"}</span><span className="text-xs text-muted">{row.kind === "overtime" ? row.pending ? "Horas em validação" : row.status === "APPROVED" ? "Aprovado" : "Recusado" : row.pending ? "Pendente" : row.status === "FALTA_INJUSTIFICADA" ? "Classificada como injustificada" : "Respondida"}</span><ChevronDown className="h-4 w-4" /></div>
        </button>
        {row.kind === "absence" && requiresAbsenceNotice(row.status) ? <p className="mt-2 text-xs font-semibold">Aviso dentro de 48h: {absenceNoticeLabel(row.notifiedWithin48h)}</p> : null}
        {opened === key ? <PendingDetail key={key} row={row} supervisorId={supervisorId} canRespond={canRespond} onAnswered={(updated) => { feed.answer(updated); setOpened(""); setMessage(row.kind === "overtime" ? "Decisão registrada e horas contabilizadas atualizadas." : "Justificativa salva no fluxo original."); onAnswered(); }} /> : null}
      </article>; })}
      {state.hasMore ? <button type="button" onClick={() => void feed.more()} disabled={state.loadingMore || Boolean(state.error)} className="premium-control w-full p-3 text-sm font-bold disabled:opacity-50">{state.loadingMore ? "Carregando…" : "Carregar mais 50"}</button> : null}
      {state.initialized ? <p className="text-center text-xs text-muted">{rows.length} ocorrências carregadas{state.hasMore ? " · Há mais resultados" : " · Fim da lista"}</p> : null}
    </> : null}
    </> : null}
  </div>;
}
