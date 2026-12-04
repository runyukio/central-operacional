"use client";

import { SupervisorSlaMetric } from "@/components/performance-supervisor-sla";
import { ModerationDurationCell } from "@/components/performance-moderation-duration";
import type { AgentModerationDuration } from "@/lib/performance-moderation-duration";
import { formatSupervisorLatency, type SupervisorSla } from "@/lib/performance-supervisors-sla";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildForecastDisplay, forecastCycleLabel, type ForecastDisplayRow, type ForecastPayload } from "@/lib/volume-forecast-display";
import dynamic from "next/dynamic";
import { useSpaceRead } from "./meu-espaco/shared";
import { createClientRequestGate } from "@/lib/client-request-gate";
import type { getPerformanceSupervisorsWorkMetrics } from "@/lib/performance-service";
import type { TeamWorkMetric } from "@/lib/team-work-metrics";
import { formatMinutesToHHMM } from "@/lib/work-hours-rules";
import { PerformanceSupervisorAgents } from "./performance-supervisor-agents";
import {
  type LucideIcon,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  Gauge,
  LineChart as LineChartIcon,
  LockKeyhole,
  RefreshCw,
  Rows3,
  Search,
  ShieldCheck,
  Target,
  TrendingUp,
  Trophy,
  UploadCloud,
  Users,
  X
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis
} from "recharts";

import { TopActions } from "@/components/layout/app-shell";
import { PageHeader, StatCard } from "@/components/ui/primitives";
import { cn, formatNumber } from "@/lib/utils";
import { formatLatencyDisplay, latencyDisplayValue, latencyUnit } from "@/lib/latency-display";
import { performanceManualBases, type PerformanceManualBase, type ManualImportResult } from "@/lib/performance-manual-bases";
import { QualityIndicatorsPanel, QualityIndicatorCells, formatQualityIndicator } from "@/components/performance-quality-indicators";
import { QUALITY_LOBS, QUALITY_CATEGORIES, QUALITY_CATEGORY_LABELS, QUALITY_EXTRA_INDICATORS, filterQualityAgents, isTnsQualityLob, qualityTargetForLob, type QualityLob, type QualityCategory, type QualityIndicators } from "@/lib/performance-quality";

const CecFrtPanel = dynamic(() => import("@/components/performance-cec-frt").then((module) => module.CecFrtPanel));

type PerformanceGranularity = "monthly" | "weekly" | "daily" | "hourly";
type ForecastView = "hour" | "day" | "week";
type QualityGranularity = "monthly" | "weekly" | "daily";
type QualitySortDirection = "asc" | "desc";
type QualityImportScope = "ADS" | "TNS" | "CEC";
type SupervisorView = QualityGranularity;
type PerformanceTab = "queue" | "agents" | "supervisors" | "forecast" | "quality";

type PerformanceSummary = {
  records: number;
  input: number;
  submit: number;
  moderationSeconds: number;
  moderationHours: number;
  ahtSeconds: number;
  latencyMinutes: number | null;
  agents?: number;
  queues?: number;
  lastImport?: { fileName: string; importedAt: string; rowsValid: number; status: string } | null;
};

type PerformanceTrendRow = PerformanceSummary & {
  key: string;
  label: string;
};

type PerformanceQueueRow = PerformanceSummary & {
  queueId: string;
  queueName: string;
  lob: string;
  slaTargetMinutes: number | null;
  agents: number;
};

type PerformancePanel = {
  dataRange: { startDate: string; endDate: string } | null;
  lastDataAt: string | null;
  lastImport: { fileName: string; importedAt: string; rowsValid: number; rowsError?: number; status: string; ageHours?: number | null } | null;
  totalRows: number;
  totalSubmit: number;
  totalInput: number;
};

type PerformanceProductionResponse = {
  mode: "production";
  canImport: boolean;
  granularity: PerformanceGranularity;
  panel: PerformancePanel;
  filters: { lobs: string[] };
  summary: PerformanceSummary;
  trend: PerformanceTrendRow[];
  queues?: PerformanceQueueRow[];
  realtimeFallbackWarning?: string;
};

type QualitySummary = {
  correct: number;
  total: number;
  errors: number;
  quality: number;
  indicators?: QualityIndicators;
};

type QualityTrendRow = QualitySummary & {
  key: string;
  label: string;
};

type QualityAgentRow = QualitySummary & {
  employeeId: string;
  employeeName: string;
  wbLogin: string;
  lob: string;
  supervisor: string;
  lastAuditAt: string;
};

type PerformanceQualityResponse = {
  mode: "quality";
  canImport: boolean;
  canExport: boolean;
  granularity: QualityGranularity;
  period: { startDate: string; endDate: string };
  dataRange: { startDate: string; endDate: string } | null;
  selectedLob: string;
  selectedCategory: QualityCategory | null;
  unclassifiedTotal: number;
  filters: { lobs: string[]; categories: QualityCategory[] };
  summary: QualitySummary;
  trend: QualityTrendRow[];
  agents: QualityAgentRow[];
  lastImport: { fileName: string; importedAt: string; rowsValid: number; rowsError: number; status: string } | null;
};

type QualityImportResult = {
  qualityScope: QualityImportScope;
  qualityRows: number;
  qualityRowsError: number;
  qualityRowsIgnored: number;
};

type AgentSortKey = "employeeName" | "wbLogin" | "lob" | "supervisor" | "shift" | "outputTotal" | "submit" | "aht" | "quality";
type AgentSortDirection = "asc" | "desc";

type PerformanceAgentRow = {
  legacyMetricsAvailable?: boolean;
  employeeId: string | null;
  employeeName: string;
  wbLogin: string;
  lob: string;
  supervisorId: string | null;
  supervisor: string;
  shiftId: string | null;
  shift: string;
  submit: number;
  outputAveragePerDay: number;
  daysWithData: number;
  moderationSeconds: number;
  moderationDuration?: AgentModerationDuration;
  ahtSeconds: number;
  ahtMetric?: "AHT" | "CPD";
  cpdAverage?: number;
  cpdTickets?: number;
  cpdDays?: number;
  qualityCorrect: number;
  qualityTotal: number;
  qualityErrors: number;
  quality: number;
};

type PerformanceAgentsResponse = {
  mode: "agents";
  view: QualityGranularity;
  period: { startDate: string; endDate: string };
  dataRange: { startDate: string; endDate: string } | null;
  selectedLob: string;
  filters: {
    lobs: string[];
    supervisors: Array<{ id: string; fullName: string }>;
    shifts: Array<{ id: string; name: string }>;
    slaTargets: number[];
  };
  summary: {
    agents: number;
    agentsWithoutProduction?: number;
    submit: number;
    outputAveragePerDay: number;
    daysWithData: number;
    moderationSeconds: number;
    ahtSeconds: number;
    ahtMetric?: "AHT" | "CPD";
    cpdAverage?: number;
    cpdTickets?: number;
    cpdDays?: number;
    qualityCorrect: number;
    qualityTotal: number;
    qualityErrors: number;
    quality: number;
  };
  pagination: { page: number; pageSize: number; totalRows: number; totalPages: number };
  sort: { sortBy: AgentSortKey; sortDirection: AgentSortDirection };
  agents: PerformanceAgentRow[];
};

type PerformanceSupervisorRow = TeamWorkMetric & {
  sla: SupervisorSla;
  supervisorId: string;
  supervisor: string;
  teamSize: number;
  planned: number;
  absences: number;
  absRate: number;
  terminations: number;
  hcAverage: number;
  attritionRate: number;
  moodAverage: number;
  moodResponses: number;
  submit: number;
  moderationSeconds: number;
  ahtSeconds: number;
  ahtMetric?: "AHT" | "CPD";
  cpdAverage?: number;
  cpdTickets?: number;
  cpdDays?: number;
  qualityCorrect: number;
  qualityTotal: number;
  quality: number;
};

type PerformanceSupervisorsResponse = {
  mode: "supervisors";
  view: SupervisorView;
  period: { startDate: string; endDate: string };
  dataRange: { startDate: string; endDate: string } | null;
  summary: Omit<PerformanceSupervisorRow, "supervisorId" | "supervisor"> & { supervisors: number };
  supervisors: PerformanceSupervisorRow[];
  workWarnings: string[];
};

type QueueSortKey = "queue" | "input" | "submit" | "latency" | "aht" | "agents";
type QueueSortDirection = "asc" | "desc";

type ForecastHour = {
  at: Date;
  timestamp: number;
  label: string;
  real: number | null;
  forecast: number | null;
  lower: number | null;
  upper: number | null;
  adjustment: number | null;
  confidence: number | null;
  samples: number;
};

type ForecastModel = ReturnType<typeof buildForecastDisplay>;
type ForecastChartRow = ForecastDisplayRow;


const granularityOptions: Array<{ value: PerformanceGranularity; label: string }> = [
  { value: "monthly", label: "Mensal" },
  { value: "weekly", label: "Semanal" },
  { value: "daily", label: "Diario" },
  { value: "hourly", label: "Hora" }
];

const forecastViewOptions: Array<{ value: ForecastView; label: string }> = [
  { value: "hour", label: "Hora" },
  { value: "day", label: "Diario" },
  { value: "week", label: "Semanal" }
];

const forecastHorizons = [7, 14];
const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;

export function PerformanceAutomationPage({ canViewForecast }: { canViewForecast: boolean }) {
  const [activeTab, setActiveTab] = useState<PerformanceTab>("queue");
  const [queueGranularity, setQueueGranularity] = useState<PerformanceGranularity>("monthly");
  const [queueLob, setQueueLob] = useState("");
  const [queueStartDate, setQueueStartDate] = useState("");
  const [queueEndDate, setQueueEndDate] = useState("");
  const [forecastLob, setForecastLob] = useState("ADS");
  const [forecastView, setForecastView] = useState<ForecastView>("hour");
  const [forecastHorizon, setForecastHorizon] = useState(14);
  const [queuePayload, setQueuePayload] = useState<PerformanceProductionResponse | null>(null);
  const [forecastPayload, setForecastPayload] = useState<ForecastPayload | null>(null);
  const forecastRequest = useRef<AbortController | null>(null);
  const [qualityPayload, setQualityPayload] = useState<PerformanceQualityResponse | null>(null);
  const [qualityLob, setQualityLob] = useState<QualityLob>("ADS");
  const [qualityCategory, setQualityCategory] = useState<QualityCategory | "">("");
  const qualityRequest = useRef<AbortController | null>(null);
  const qualityCache = useRef(new Map<string, { loadedAt: number; payload: PerformanceQualityResponse }>());
  const [qualityGranularity, setQualityGranularity] = useState<QualityGranularity>("monthly");
  const [qualitySortDirection, setQualitySortDirection] = useState<QualitySortDirection>("desc");
  const [qualityStartDate, setQualityStartDate] = useState("");
  const [qualityEndDate, setQualityEndDate] = useState("");
  const [agentsPayload, setAgentsPayload] = useState<PerformanceAgentsResponse | null>(null);
  const [agentRequestGate] = useState(createClientRequestGate);
  const [supervisorRequestGate] = useState(createClientRequestGate);
  const [supervisorRevision, setSupervisorRevision] = useState(0);
  const [supervisorsPayload, setSupervisorsPayload] = useState<PerformanceSupervisorsResponse | null>(null);
  const [agentView, setAgentView] = useState<QualityGranularity>("monthly");
  const [supervisorView, setSupervisorView] = useState<SupervisorView>("monthly");
  const [supervisorStartDate, setSupervisorStartDate] = useState("");
  const [supervisorEndDate, setSupervisorEndDate] = useState("");
  const [agentLob, setAgentLob] = useState("");
  const [agentSlaTarget, setAgentSlaTarget] = useState("");
  const [agentShiftId, setAgentShiftId] = useState("");
  const [agentSupervisorId, setAgentSupervisorId] = useState("");
  const [agentSearch, setAgentSearch] = useState("");
  const [debouncedAgentSearch, setDebouncedAgentSearch] = useState("");
  const [agentStartDate, setAgentStartDate] = useState("");
  const [agentEndDate, setAgentEndDate] = useState("");
  const [agentSort, setAgentSort] = useState<{ key: AgentSortKey; direction: AgentSortDirection }>({ key: "submit", direction: "desc" });
  const [agentPage, setAgentPage] = useState(1);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [loadingForecast, setLoadingForecast] = useState(false);
  const [loadingQuality, setLoadingQuality] = useState(false);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [loadingSupervisors, setLoadingSupervisors] = useState(false);
  const [message, setMessage] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [manualImportVersion, setManualImportVersion] = useState(0);
  const [qualityUploadOpen, setQualityUploadOpen] = useState(false);

  const loadQueue = useCallback(async (lobOverride?: string) => {
    setLoadingQueue(true);
    const effectiveLob = typeof lobOverride === "string" ? lobOverride : queueLob;
    if (effectiveLob === "CEC") { setLoadingQueue(false); return; }
    const params = new URLSearchParams({ granularity: queueGranularity });
    if (effectiveLob) params.set("lob", effectiveLob);
    else params.set("metadataOnly", "true");
    if (queueStartDate) params.set("startDate", queueStartDate);
    if (queueEndDate) params.set("endDate", queueEndDate);
    try {
      const data = await fetchPerformance(params);
      setQueuePayload(data);
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Nao foi possivel carregar Performance.");
    } finally {
      setLoadingQueue(false);
    }
  }, [queueEndDate, queueGranularity, queueLob, queueStartDate]);

  const exportQueue = useCallback(() => {
    const params = new URLSearchParams({ granularity: queueGranularity });
    if (queueLob) params.set("lob", queueLob);
    if (queueStartDate) params.set("startDate", queueStartDate);
    if (queueEndDate) params.set("endDate", queueEndDate);
    window.location.href = `/api/performance/queue/export?${params.toString()}`;
  }, [queueEndDate, queueGranularity, queueLob, queueStartDate]);

  const exportAgents = useCallback(() => {
    if (!agentLob) return;
    const params = new URLSearchParams({
      view: agentView,
      lob: agentLob,
      sortBy: agentSort.key,
      sortDirection: agentSort.direction
    });
    if (agentSlaTarget) params.set("slaTargetMinutes", agentSlaTarget);
    if (agentStartDate) params.set("startDate", agentStartDate);
    if (agentEndDate) params.set("endDate", agentEndDate);
    if (agentShiftId) params.set("shiftId", agentShiftId);
    if (agentSupervisorId) params.set("supervisorId", agentSupervisorId);
    if (agentSearch.trim()) params.set("search", agentSearch.trim());
    window.location.href = `/api/performance/agents/export?${params.toString()}`;
  }, [agentEndDate, agentLob, agentSearch, agentShiftId, agentSlaTarget, agentSort, agentStartDate, agentSupervisorId, agentView]);

  const loadForecast = useCallback(async () => {
    forecastRequest.current?.abort();
    const controller = new AbortController();
    forecastRequest.current = controller;
    setLoadingForecast(true);
    setForecastPayload(null);
    const params = new URLSearchParams({ lob: forecastLob || "ALL", horizon: String(forecastHorizon), evaluation: "true" });
    try {
      const response = await fetch(`/api/performance/forecast?${params}`, { cache: "no-store", signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Forecast indisponível.");
      if (controller.signal.aborted) return;
      setForecastPayload(data);
      setMessage("");
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage(error instanceof Error ? error.message : "Nao foi possivel carregar Forecast.");
    } finally {
      if (!controller.signal.aborted) setLoadingForecast(false);
    }
  }, [forecastLob, forecastHorizon]);

  const loadQuality = useCallback(async (lobOverride?: QualityLob, force = false) => {
    qualityRequest.current?.abort();
    const controller = new AbortController();
    qualityRequest.current = controller;
    const effectiveLob = lobOverride ?? qualityLob;
    const params = new URLSearchParams({
      view: qualityGranularity,
      sortDirection: "desc",
      lob: effectiveLob
    });
    if (qualityStartDate) params.set("startDate", qualityStartDate);
    if (qualityEndDate) params.set("endDate", qualityEndDate);
    if (isTnsQualityLob(effectiveLob) && qualityCategory) params.set("category", qualityCategory);
    const cacheKey = params.toString();
    if (force) qualityCache.current.clear();
    const cached = qualityCache.current.get(cacheKey);
    if (cached && Date.now() - cached.loadedAt < 60_000) {
      setQualityPayload(cached.payload);
      setLoadingQuality(false);
      setMessage("");
      return;
    }
    setLoadingQuality(true);
    setQualityPayload(null);
    try {
      const response = await fetch(`/api/performance/quality?${params.toString()}`, { cache: "no-store", signal: controller.signal });
      const body = await response.json().catch(() => null) as (PerformanceQualityResponse & { error?: string; message?: string }) | null;
      if (!response.ok || !body) throw new Error(body?.error || body?.message || "Não foi possível carregar Qualidade.");
      if (controller.signal.aborted) return;
      qualityCache.current.delete(cacheKey);
      qualityCache.current.set(cacheKey, { loadedAt: Date.now(), payload: body });
      if (qualityCache.current.size > 20) qualityCache.current.delete(qualityCache.current.keys().next().value!);
      setQualityPayload(body);
      setMessage("");
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage(error instanceof Error ? error.message : "Não foi possível carregar Qualidade.");
    } finally {
      if (!controller.signal.aborted) setLoadingQuality(false);
    }
  }, [qualityCategory, qualityEndDate, qualityGranularity, qualityLob, qualityStartDate]);

  const loadAgents = useCallback(async () => {
    const request = agentRequestGate.begin();
    setLoadingAgents(true);
    const params = new URLSearchParams({
      view: agentView,
      page: String(agentPage),
      pageSize: "50",
      sortBy: agentSort.key,
      sortDirection: agentSort.direction
    });
    if (agentLob) params.set("lob", agentLob);
    else params.set("metadataOnly", "true");
    if (agentSlaTarget) params.set("slaTargetMinutes", agentSlaTarget);
    if (agentStartDate) params.set("startDate", agentStartDate);
    if (agentEndDate) params.set("endDate", agentEndDate);
    if (agentShiftId) params.set("shiftId", agentShiftId);
    if (agentSupervisorId) params.set("supervisorId", agentSupervisorId);
    if (debouncedAgentSearch) params.set("search", debouncedAgentSearch);
    try {
      const data = await fetchPerformanceAgents(params, request.signal);
      if (!agentRequestGate.isCurrent(request)) return;
      setAgentsPayload(data);
      setMessage("");
    } catch (error) {
      if (!agentRequestGate.isCurrent(request)) return;
      setMessage(error instanceof Error ? error.message : "Não foi possível carregar os dados dos agentes.");
    } finally {
      if (agentRequestGate.isCurrent(request)) setLoadingAgents(false);
    }
  }, [agentEndDate, agentLob, agentPage, agentShiftId, agentSlaTarget, agentSort, agentStartDate, agentSupervisorId, agentView, debouncedAgentSearch, agentRequestGate]);

  const loadSupervisors = useCallback(async () => {
    const request = supervisorRequestGate.begin();
    setLoadingSupervisors(true);
    const params = new URLSearchParams({ view: supervisorView, phase: "base" });
    if (supervisorStartDate) params.set("startDate", supervisorStartDate);
    if (supervisorEndDate) params.set("endDate", supervisorEndDate);
    try {
      const data = await fetchPerformanceSupervisors(params, request.signal);
      if (!supervisorRequestGate.isCurrent(request)) return;
      setSupervisorsPayload(data); setSupervisorRevision((value) => value + 1); setMessage("");
    } catch (error) {
      if (supervisorRequestGate.isCurrent(request)) setMessage(error instanceof Error ? error.message : "Não foi possível carregar os dados dos supervisores.");
    } finally {
      if (supervisorRequestGate.isCurrent(request)) setLoadingSupervisors(false);
    }
  }, [supervisorEndDate, supervisorStartDate, supervisorView, supervisorRequestGate]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (!canViewForecast || activeTab !== "forecast") return;
    let timer: number | undefined;
    const refreshVisibleForecast = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
      if (document.visibilityState !== "visible") {
        forecastRequest.current?.abort();
        return;
      }
      void loadForecast();
      timer = window.setInterval(() => void loadForecast(), hourMs);
    };
    refreshVisibleForecast();
    document.addEventListener("visibilitychange", refreshVisibleForecast);
    return () => {
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisibleForecast);
      forecastRequest.current?.abort();
    };
  }, [activeTab, canViewForecast, loadForecast, manualImportVersion]);

  useEffect(() => {
    if (activeTab === "quality") void loadQuality();
    return () => qualityRequest.current?.abort();
  }, [activeTab, loadQuality]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedAgentSearch(agentSearch.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [agentSearch]);

  useEffect(() => {
    if (agentsPayload?.selectedLob !== agentLob) return;
    if (agentSlaTarget && !agentsPayload.filters.slaTargets.includes(Number(agentSlaTarget))) {
      setAgentSlaTarget("");
      setAgentPage(1);
    }
    if (agentShiftId && !agentsPayload.filters.shifts.some(shift => shift.id === agentShiftId)) {
      setAgentShiftId("");
      setAgentPage(1);
    }
  }, [agentsPayload, agentLob, agentSlaTarget, agentShiftId]);

  useEffect(() => {
    if (activeTab !== "agents") return;
    void loadAgents();
    const refresh = () => { if (document.visibilityState === "visible") void loadAgents(); };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      agentRequestGate.cancel();
    };
  }, [activeTab, loadAgents, manualImportVersion, agentRequestGate]);

  useEffect(() => {
    if (activeTab === "supervisors") void loadSupervisors();
    return () => supervisorRequestGate.cancel();
  }, [activeTab, loadSupervisors, manualImportVersion, supervisorRequestGate]);

  const basePayload = queuePayload;
  const realtimeFallbackWarning = activeTab === "queue" && queueGranularity === "hourly"
      ? queuePayload?.realtimeFallbackWarning
      : undefined;
  const lobs = useMemo(() => normalizeLobs(basePayload?.filters.lobs ?? []), [basePayload]);
  const queueRows = queuePayload?.trend ?? [];
  const baseQueueSummary = useMemo(() => summarizeQueueRows(basePayload?.queues ?? []), [basePayload]);
  const forecast = useMemo(
    () => canViewForecast ? buildForecastDisplay(forecastPayload, forecastHorizon, forecastView) : null,
    [canViewForecast, forecastPayload, forecastHorizon, forecastView]
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Performance"
        description="Análise de Input, Output e Latência com substituição manual da base vigente."
        icon={Trophy}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {basePayload?.canImport && activeTab !== "quality" && activeTab !== "supervisors" ? (
              <button type="button" onClick={() => setUploadOpen(true)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-black text-white shadow-sm transition hover:bg-blue-700">
                <UploadCloud className="h-4 w-4" /> Subir bases
              </button>
            ) : null}
            <TopActions />
          </div>
        )}
      />

      {activeTab === "supervisors" || (activeTab === "queue" && queueLob === "CEC") ? null : activeTab === "quality" ? (
        <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <StatCard title="Último upload" value={formatQualityImportDate(qualityPayload?.lastImport?.importedAt)} helper="snapshot de qualidade vigente" icon={CheckCircle2} tone="green" />
          <StatCard title="Janela da base" value={formatQualityRange(qualityPayload?.dataRange)} helper={qualityLob === "ADS" ? "ADS + PROJECT" : qualityLob} icon={CalendarClock} tone="purple" />
          <StatCard title={qualityLob === "CEC" ? "Total auditado" : "Casos auditados"} value={formatNumber(qualityPayload?.summary.total ?? 0)} helper={qualityLob === "CEC" ? "Pass + Fail" : "chaves distintas"} icon={FileSpreadsheet} tone="blue" />
          <StatCard title="Qualidade" value={formatQualityPercent(qualityPayload?.summary.quality)} helper={isTnsQualityLob(qualityLob) ? "corretos / auditados · Meta ≥ 98%" : qualityLob === "CEC" ? "1 - Fail / Total" : "corretos / auditados"} icon={ShieldCheck} tone={isTnsQualityLob(qualityLob) && qualityPayload?.summary.indicators?.accuracy != null && qualityPayload.summary.indicators.accuracy < qualityTargetForLob(qualityLob) ? "orange" : "green"} />
        </section>
      ) : (
        <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <StatCard title="Último upload" value={formatUpload(basePayload?.panel.lastImport?.importedAt)} helper="base manual vigente" icon={CheckCircle2} tone="green" />
          <StatCard title="Janela da base" value={formatBaseRange(basePayload?.panel)} helper={formatRangeHelper(basePayload?.panel)} icon={CalendarClock} tone="purple" />
          <StatCard title="Output importado" value={formatNumber(basePayload?.panel.totalSubmit ?? basePayload?.summary.submit ?? 0)} helper="submit da base atual" icon={FileSpreadsheet} tone="blue" />
          <StatCard title="Input importado" value={formatNumber(basePayload?.panel.totalInput ?? basePayload?.summary.input ?? baseQueueSummary.input)} helper="enqueue da base atual" icon={Rows3} tone="cyan" />
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        <TabButton active={activeTab === "queue"} icon={Rows3} label="Dados de fila" onClick={() => setActiveTab("queue")} />
        <TabButton active={activeTab === "agents"} icon={Users} label="Agentes" onClick={() => setActiveTab("agents")} />
        <TabButton active={activeTab === "supervisors"} icon={ShieldCheck} label="Supervisores" onClick={() => setActiveTab("supervisors")} />
        {canViewForecast ? <TabButton active={activeTab === "forecast"} icon={LineChartIcon} label="Forecast" onClick={() => setActiveTab("forecast")} /> : null}
        <TabButton active={activeTab === "quality"} icon={ShieldCheck} label="Qualidade" onClick={() => setActiveTab("quality")} />
      </div>

      {message ? <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{message}</p> : null}
      {realtimeFallbackWarning ? (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">{realtimeFallbackWarning}</p>
      ) : null}

      {activeTab === "queue" ? (
        <QueueView
          refreshToken={manualImportVersion}
          loading={loadingQueue}
          rows={queueRows}
          payload={queuePayload}
          lobs={lobs}
          selectedLob={queueLob}
          startDate={queueStartDate}
          endDate={queueEndDate}
          granularity={queueGranularity}
          onLobChange={setQueueLob}
          onStartDateChange={setQueueStartDate}
          onEndDateChange={setQueueEndDate}
          onGranularityChange={setQueueGranularity}
          onExport={exportQueue}
          onRefresh={() => void loadQueue()}
        />
      ) : activeTab === "agents" ? (
        <AgentsView
          loading={loadingAgents}
          payload={agentsPayload}
          selectedLob={agentLob}
          selectedSlaTarget={agentSlaTarget}
          selectedShiftId={agentShiftId}
          selectedSupervisorId={agentSupervisorId}
          search={agentSearch}
          startDate={agentStartDate}
          endDate={agentEndDate}
          sort={agentSort}
          page={agentPage}
          view={agentView}
          onLobChange={(value) => { setAgentLob(value); setAgentSlaTarget(""); setAgentPage(1); }}
          onSlaTargetChange={(value) => { setAgentSlaTarget(value); setAgentPage(1); }}
          onShiftChange={(value) => { setAgentShiftId(value); setAgentPage(1); }}
          onSupervisorChange={(value) => { setAgentSupervisorId(value); setAgentPage(1); }}
          onSearchChange={(value) => { setAgentSearch(value); setAgentPage(1); }}
          onStartDateChange={(value) => { setAgentStartDate(value); setAgentPage(1); }}
          onEndDateChange={(value) => { setAgentEndDate(value); setAgentPage(1); }}
          onSortChange={(value) => { setAgentSort(value); setAgentPage(1); }}
          onPageChange={setAgentPage}
          onViewChange={(value) => {
            setAgentView(value);
            setAgentStartDate("");
            setAgentEndDate("");
            setAgentPage(1);
          }}
          onExport={exportAgents}
          onRefresh={() => void loadAgents()}
        />
      ) : activeTab === "supervisors" ? (
        <SupervisorsView
          revision={supervisorRevision}
          loading={loadingSupervisors}
          payload={supervisorsPayload}
          view={supervisorView}
          startDate={supervisorStartDate}
          endDate={supervisorEndDate}
          onViewChange={setSupervisorView}
          onStartDateChange={setSupervisorStartDate}
          onEndDateChange={setSupervisorEndDate}
          onRefresh={() => void loadSupervisors()}
        />
      ) : canViewForecast && activeTab === "forecast" && forecast ? (
        <ForecastViewPanel
          loading={loadingForecast && !forecastPayload}
          model={forecast}
          lobs={forecastPayload?.lobs ?? ["ADS", "VIDEO", "COMMENTS"]}
          selectedLob={forecastLob}
          selectedView={forecastView}
          horizon={forecastHorizon}
          onLobChange={setForecastLob}
          onViewChange={setForecastView}
          onHorizonChange={setForecastHorizon}
          onRefresh={() => void loadForecast()}
        />
      ) : (
        <QualityView
          loading={loadingQuality}
          payload={qualityPayload}
          selectedLob={qualityLob}
          selectedCategory={qualityCategory}
          onCategoryChange={setQualityCategory}
          granularity={qualityGranularity}
          sortDirection={qualitySortDirection}
          startDate={qualityStartDate}
          endDate={qualityEndDate}
          onGranularityChange={setQualityGranularity}
          onSortDirectionChange={setQualitySortDirection}
          onStartDateChange={setQualityStartDate}
          onEndDateChange={setQualityEndDate}
          onLobChange={(value) => {
            setQualityLob(value);
            setQualityCategory("");
            setQualityStartDate("");
            setQualityEndDate("");
          }}
          onRefresh={() => void loadQuality(undefined, true)}
          onUpload={(qualityPayload?.canImport ?? basePayload?.canImport) ? () => setQualityUploadOpen(true) : undefined}
        />
      )}

      {uploadOpen ? (
        <ManualImportModal
          onClose={() => setUploadOpen(false)}
          onImported={async () => {
            setManualImportVersion((version) => version + 1);
            await loadQueue();
          }}
        />
      ) : null}
      {qualityUploadOpen ? (
        <QualityImportModal
          initialScope={qualityLob === "ADS" ? "ADS" : qualityLob === "CEC" ? "CEC" : "TNS"}
          onClose={() => setQualityUploadOpen(false)}
          onImported={async (scope) => {
            const nextLob: QualityLob = scope === "ADS" ? "ADS" : scope === "CEC" ? "CEC" : "TNS";
            setQualityLob(nextLob);
            setQualityPayload(null);
            await loadQuality(nextLob, true);
          }}
        />
      ) : null}
    </div>
  );
}

export function PerformanceRestrictedPage() {
  return (
    <div className="space-y-4">
      <PageHeader title="Performance" description="Modulo em validacao operacional." icon={Trophy} actions={<TopActions />} />
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-900">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-amber-700"><LockKeyhole className="h-5 w-5" /></span>
          <div>
            <h2 className="font-black">Performance disponivel apenas para validacao.</h2>
            <p className="mt-1 text-sm font-semibold">A liberacao geral sera feita depois da conferencia dos dados automatizados.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

function QualityView({
  loading,
  payload,
  selectedLob,
  selectedCategory,
  onCategoryChange,
  granularity,
  sortDirection,
  startDate,
  endDate,
  onGranularityChange,
  onSortDirectionChange,
  onStartDateChange,
  onEndDateChange,
  onLobChange,
  onRefresh,
  onUpload
}: {
  loading: boolean;
  payload: PerformanceQualityResponse | null;
  selectedLob: QualityLob;
  selectedCategory: QualityCategory | "";
  onCategoryChange: (value: QualityCategory | "") => void;
  granularity: QualityGranularity;
  sortDirection: QualitySortDirection;
  startDate: string;
  endDate: string;
  onGranularityChange: (value: QualityGranularity) => void;
  onSortDirectionChange: (value: QualitySortDirection) => void;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onLobChange: (value: QualityLob) => void;
  onRefresh: () => void;
  onUpload?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const payloadMatchesFilters = payload?.selectedLob === selectedLob
    && payload.selectedCategory === (selectedCategory || null)
    && payload.granularity === granularity
    && (!startDate || payload.period.startDate === startDate)
    && (!endDate || payload.period.endDate === endDate);
  async function exportQuality() {
    if (!payload || !payloadMatchesFilters || loading || exporting) return;
    setExporting(true);
    setExportError("");
    const params = new URLSearchParams({ lob: payload.selectedLob, view: payload.granularity,
      startDate: payload.period.startDate, endDate: payload.period.endDate, sortDirection, search });
    if (payload.selectedCategory) params.set("category", payload.selectedCategory);
    try {
      const response = await fetch(`/api/performance/quality/export?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.error || "Não foi possível exportar os dados de qualidade.");
      }
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "qualidade.xlsx";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Não foi possível exportar os dados de qualidade.");
    } finally {
      setExporting(false);
    }
  }
  const agents = useMemo(() => {
    const filtered = filterQualityAgents(payload?.agents ?? [], search);
    const direction = sortDirection === "desc" ? -1 : 1;
    return [...filtered].sort((left, right) => (
      (left.quality - right.quality) * direction
      || right.total - left.total
      || left.employeeName.localeCompare(right.employeeName, "pt-BR")
    ));
  }, [payload?.agents, search, sortDirection]);

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-base font-black text-navy-950">Qualidade</h2>
          <p className="mt-1 text-xs font-bold text-muted">
            {selectedLob === "CEC"
              ? "Qualidade CEC calculada sobre os totais de Pass Quantity e Fail Quantity."
              : "Casos corretos distintos divididos pelos casos auditados distintos."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {payload?.canExport ? (
            <button type="button" onClick={() => void exportQuality()} disabled={loading || exporting || !payloadMatchesFilters || !payload.summary.total} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45">
              <Download className="h-4 w-4" /> {exporting ? "Exportando..." : "Exportar XLSX"}
            </button>
          ) : null}
          {onUpload ? (
            <button type="button" onClick={onUpload} className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-3 text-xs font-black text-white hover:bg-blue-700">
              <UploadCloud className="h-4 w-4" /> Subir qualidade
            </button>
          ) : null}
          <button type="button" onClick={onRefresh} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50">
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} /> Atualizar
          </button>
        </div>
      </div>

      <div className="space-y-4 p-4">
        {exportError ? <p role="alert" className="text-sm font-bold text-red-700">{exportError}</p> : null}
        <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
          <div className="flex flex-col gap-3 xl:flex-row xl:flex-wrap xl:items-end">
            <DateRangeFilter
              startDate={startDate}
              endDate={endDate}
              minDate={payload?.dataRange?.startDate ?? ""}
              maxDate={payload?.dataRange?.endDate ?? ""}
              onStartDateChange={onStartDateChange}
              onEndDateChange={onEndDateChange}
            />
            <SlicerGroup label="LOB">
              {QUALITY_LOBS.map((lob) => (
                <SlicerButton key={lob} active={selectedLob === lob} label={lob} onClick={() => onLobChange(lob)} tone="dark" />
              ))}
            </SlicerGroup>
            {isTnsQualityLob(selectedLob) ? (
              <SlicerGroup label="Categoria">
                <SlicerButton active={!selectedCategory} label="Todas" onClick={() => onCategoryChange("")} />
                {QUALITY_CATEGORIES.map((category) => (
                  <SlicerButton key={category} active={selectedCategory === category} label={QUALITY_CATEGORY_LABELS[category]} onClick={() => onCategoryChange(category)} />
                ))}
              </SlicerGroup>
            ) : null}
            <SlicerGroup label="Visão">
              <SlicerButton active={granularity === "monthly"} label="Mensal" onClick={() => onGranularityChange("monthly")} tone="dark" />
              <SlicerButton active={granularity === "weekly"} label="Semanal" onClick={() => onGranularityChange("weekly")} tone="dark" />
              <SlicerButton active={granularity === "daily"} label="Diário" onClick={() => onGranularityChange("daily")} tone="dark" />
            </SlicerGroup>
          </div>
          <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-900">
            Fórmula oficial: {selectedLob === "CEC" ? "Total = Σ Pass + Σ Fail; Qualidade = 1 - (Σ Fail / Total)" : "Correct distintos / total de casos distintos"}
          </div>
        </div>

        {selectedLob === "TNS" ? <p className="text-xs font-bold text-muted">TNS reúne os resultados de VIDEO e COMMENTS. A categoria considera a fila auditada.</p> : null}
        {loading || (payload && !payloadMatchesFilters) ? <EmptyBox label="Carregando dados de qualidade..." /> : !payload?.summary.total ? (
          <div className="grid min-h-[260px] place-items-center rounded-2xl border border-dashed border-blue-200 bg-blue-50/40 px-6 text-center">
            <div className="max-w-md">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-white text-blue-600 shadow-sm"><ShieldCheck className="h-5 w-5" /></span>
              <h3 className="mt-4 text-lg font-black text-navy-950">Sem dados de qualidade</h3>
              <p className="mt-2 text-sm font-semibold text-muted">{selectedCategory ? "Nenhum caso encontrado para esta categoria e período. Confira se a base importada contém audit_queue_id." : `Envie a base de QA de ${selectedLob === "ADS" ? "ADS/PROJECT" : selectedLob === "CEC" ? "CEC" : "VIDEO/COMMENTS"} para carregar este indicador.`}</p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {selectedLob !== "CEC" ? <QualityIndicatorsPanel indicators={payload.summary.indicators} total={payload.summary.total} correct={payload.summary.correct} lob={selectedLob} /> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <StatCard title="Qualidade" value={formatQualityPercent(payload.summary.quality)} helper={payload.selectedLob} icon={ShieldCheck} tone="green" />
              <StatCard title={selectedLob === "CEC" ? "Pass Quantity" : "Casos corretos"} value={formatNumber(payload.summary.correct)} helper={selectedLob === "CEC" ? "aprovações" : "distinct Correct"} icon={CheckCircle2} tone="green" />
              <StatCard title={selectedLob === "CEC" ? "Total auditado" : "Casos auditados"} value={formatNumber(payload.summary.total)} helper={selectedLob === "CEC" ? "Pass + Fail" : "distinct concat"} icon={FileSpreadsheet} tone="blue" />
              <StatCard title={selectedLob === "CEC" ? "Fail Quantity" : "Divergências"} value={formatNumber(payload.summary.errors)} helper={selectedLob === "CEC" ? "falhas" : "auditados - corretos"} icon={Target} tone="orange" />
            </div>}

            <div className="rounded-xl border border-border bg-white p-4">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black text-navy-950">Evolução {qualityGranularityLabel(granularity).toLocaleLowerCase("pt-BR")} da qualidade</h3>
                  <p className="mt-1 text-xs font-bold text-muted">Percentual oficial e volume de {selectedLob === "CEC" ? "Pass + Fail" : "casos auditados"} por período.</p>
                </div>
                <span className="rounded-lg bg-slate-50 px-3 py-1 text-xs font-black text-muted">{formatNumber(payload.trend.length)} {qualityGranularityUnit(granularity)}</span>
              </div>
              <QualityDashboardChart rows={payload.trend} cec={selectedLob === "CEC"} lob={selectedLob} />
            </div>

            <div className="overflow-hidden rounded-xl border border-border bg-white">
              <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-black text-navy-950">Qualidade por agente</h3>
                  <p className="mt-1 text-xs font-bold text-muted">{sortDirection === "desc" ? "Maior qualidade primeiro." : "Menor qualidade primeiro."}</p>
                </div>
                <label className="relative block w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Buscar agente, WB ou supervisor"
                    className="h-10 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm font-semibold text-navy-950 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </label>
              </div>
              <div className="overflow-x-auto">
                <table className={cn("w-full text-left text-sm", selectedLob === "CEC" ? "min-w-[980px]" : "min-w-[1900px]")}>
                  <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-black uppercase tracking-wide text-muted">
                    <tr>
                      <th className="px-3 py-3">Agente</th>
                      <th className="px-3 py-3">LOB</th>
                      <th className="px-3 py-3">Supervisor</th>
                      <th className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onSortDirectionChange(sortDirection === "desc" ? "asc" : "desc")}
                          className="ml-auto inline-flex items-center gap-1.5 hover:text-blue-600"
                          aria-label={`Ordenar qualidade do ${sortDirection === "desc" ? "menor para o maior" : "maior para o menor"}`}
                        >
                          {selectedLob === "CEC" ? "Qualidade" : "Accuracy"} {sortDirection === "desc" ? <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUp className="h-3.5 w-3.5" />}
                        </button>
                      </th>
                      <th className="px-3 py-3 text-right">{selectedLob === "CEC" ? "Pass Quantity" : "Corretos"}</th>
                      <th className="px-3 py-3 text-right">{selectedLob === "CEC" ? "Total auditado" : "Auditados"}</th>
                      <th className="px-3 py-3 text-right">{selectedLob === "CEC" ? "Fail Quantity" : "Divergências"}</th>
                      {selectedLob !== "CEC" ? QUALITY_EXTRA_INDICATORS.map((metric) => <th key={metric.key} className="whitespace-nowrap px-3 py-3 text-right">{metric.label}</th>) : null}
                      <th className="px-3 py-3 text-right">Última auditoria</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {agents.map((agent) => (
                      <tr key={agent.employeeId} className="hover:bg-blue-50/40">
                        <td className="px-3 py-2">
                          <p className="font-black text-navy-950">{agent.employeeName}</p>
                          <p className="text-xs font-bold text-muted">{agent.wbLogin}</p>
                        </td>
                        <td className="px-3 py-2"><span className="rounded-lg bg-blue-50 px-2 py-1 text-xs font-black text-blue-700">{agent.lob}</span></td>
                        <td className="px-3 py-2 font-bold text-muted">{agent.supervisor}</td>
                        <td className="px-3 py-2 text-right"><QualityScore value={agent.indicators?.accuracy ?? agent.quality} lob={selectedLob} /></td>
                        <td className="px-3 py-2 text-right font-bold text-navy-950">{formatNumber(agent.correct)}</td>
                        <td className="px-3 py-2 text-right font-bold text-navy-950">{formatNumber(agent.total)}</td>
                        <td className="px-3 py-2 text-right font-bold text-navy-950">{formatNumber(agent.errors)}</td>
                        {selectedLob !== "CEC" ? <QualityIndicatorCells indicators={agent.indicators} /> : null}
                        <td className="px-3 py-2 text-right text-xs font-bold text-muted">{formatQualityAuditDate(agent.lastAuditAt)}</td>
                      </tr>
                    ))}
                    {!agents.length ? <tr><td colSpan={selectedLob === "CEC" ? 8 : 16} className="px-3 py-8 text-center text-sm font-bold text-muted">Nenhum agente encontrado.</td></tr> : null}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function QualityDashboardChart({ rows, cec = false, lob }: { rows: QualityTrendRow[]; cec?: boolean; lob: QualityLob }) {
  const [metric, setMetric] = useState<"accuracy" | "leakageRate" | "falsePositiveRate" | "mislabeledRate">("accuracy");
  const label = { accuracy: "Accuracy", leakageRate: "Leakage Rate", falsePositiveRate: "False Positive Rate", mislabeledRate: "Mislabeled Rate" }[metric];
  const chartRows = rows.map((row) => ({ ...row, plottedRate: cec ? row.quality : row.indicators?.[metric] ?? null }));
  if (!rows.length) return <EmptyBox label="Sem histórico diário para exibir." />;
  return (
    <div className="space-y-3">
      {!cec ? <label className="flex flex-wrap items-center gap-2 text-xs font-bold text-muted">Indicador do gráfico
        <select aria-label="Indicador do gráfico" value={metric} onChange={(event) => setMetric(event.target.value as typeof metric)} className="h-9 rounded-lg border border-border bg-white px-3 text-sm font-bold text-navy-950">
          <option value="accuracy">Accuracy</option><option value="leakageRate">Leakage Rate</option><option value="falsePositiveRate">False Positive Rate</option><option value="mislabeledRate">Mislabeled Rate</option>
        </select>
      </label> : null}
      <div className="h-[360px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartRows} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fontWeight: 700, fill: "#475569" }} tickLine={false} axisLine={false} minTickGap={18} />
          <YAxis yAxisId="cases" tick={{ fontSize: 11, fontWeight: 700, fill: "#475569" }} tickLine={false} axisLine={false} tickFormatter={(value) => formatCompactAxis(Number(value))} />
          <YAxis yAxisId="quality" orientation="right" domain={cec || metric === "accuracy" ? [0, 100] : [0, "auto"]} tick={{ fontSize: 11, fontWeight: 700, fill: "#059669" }} tickLine={false} axisLine={false} tickFormatter={(value) => `${value}%`} />
          <RechartsTooltip content={<QualityDashboardTooltip cec={cec} />} cursor={{ fill: "#EFF6FF" }} />
          <Legend wrapperStyle={{ fontSize: 12, fontWeight: 800 }} />
          <Bar yAxisId="cases" dataKey="total" name={cec ? "Total auditado" : "Casos auditados"} fill="#93C5FD" radius={[5, 5, 0, 0]} maxBarSize={34} />
          {isTnsQualityLob(lob) && metric === "accuracy" ? <ReferenceLine yAxisId="quality" y={qualityTargetForLob(lob)} stroke="#F59E0B" strokeDasharray="5 4" label={{ value: "Meta 98%", position: "insideTopRight", fill: "#92400E", fontSize: 11 }} /> : null}
          <Line yAxisId="quality" type="monotone" dataKey="plottedRate" name={cec ? "Qualidade" : label} stroke="#10B981" strokeWidth={3} dot={false} activeDot={{ r: 5 }} />
        </ComposedChart>
      </ResponsiveContainer>
      </div>
    </div>
  );
}

function QualityDashboardTooltip({ active, payload, cec = false }: { active?: boolean; payload?: Array<{ payload: QualityTrendRow }>; cec?: boolean }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="rounded-xl border border-border bg-white p-3 text-xs font-bold text-navy-950 shadow-lg">
      <p className="mb-2 text-sm font-black">{row.label}</p>
      <div className="space-y-1">
        <div className="flex justify-between gap-5"><span>{cec ? "Qualidade" : "Accuracy"}</span><span>{formatQualityIndicator(cec ? row.quality : row.indicators?.accuracy, true)}</span></div>
        <div className="flex justify-between gap-5"><span>{cec ? "Pass Quantity" : "Corretos"}</span><span>{formatNumber(row.correct)}</span></div>
        <div className="flex justify-between gap-5"><span>{cec ? "Total auditado" : "Auditados"}</span><span>{formatNumber(row.total)}</span></div>
        <div className="flex justify-between gap-5"><span>{cec ? "Fail Quantity" : "Divergências"}</span><span>{formatNumber(row.errors)}</span></div>
        {!cec ? QUALITY_EXTRA_INDICATORS.filter((metric) => metric.percent).map((metric) => <div key={metric.key} className="flex justify-between gap-5"><span>{metric.label}</span><span>{formatQualityIndicator(row.indicators?.[metric.key], true)}</span></div>) : null}
      </div>
    </div>
  );
}

function QualityScore({ value, lob }: { value: number; lob: string }) {
  const target = qualityTargetForLob(lob);
  const tone = value >= target
    ? "bg-emerald-50 text-emerald-700"
    : value >= 90
      ? "bg-amber-50 text-amber-700"
      : "bg-red-50 text-red-700";
  return <span title={`Meta ≥ ${target}% · ${value >= target ? "Dentro da meta" : "Abaixo da meta"}`} className={cn("inline-flex min-w-[72px] justify-center rounded-lg px-2 py-1 text-xs font-black", tone)}>{formatQualityPercent(value)}</span>;
}

function AgentsView({
  loading,
  payload,
  selectedLob,
  selectedSlaTarget,
  selectedShiftId,
  selectedSupervisorId,
  search,
  startDate,
  endDate,
  sort,
  page,
  view,
  onLobChange,
  onSlaTargetChange,
  onShiftChange,
  onSupervisorChange,
  onSearchChange,
  onStartDateChange,
  onEndDateChange,
  onSortChange,
  onPageChange,
  onViewChange,
  onExport,
  onRefresh
}: {
  loading: boolean;
  payload: PerformanceAgentsResponse | null;
  selectedLob: string;
  selectedSlaTarget: string;
  selectedShiftId: string;
  selectedSupervisorId: string;
  search: string;
  startDate: string;
  endDate: string;
  sort: { key: AgentSortKey; direction: AgentSortDirection };
  page: number;
  view: QualityGranularity;
  onLobChange: (value: string) => void;
  onSlaTargetChange: (value: string) => void;
  onShiftChange: (value: string) => void;
  onSupervisorChange: (value: string) => void;
  onSearchChange: (value: string) => void;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onSortChange: (value: { key: AgentSortKey; direction: AgentSortDirection }) => void;
  onPageChange: (value: number) => void;
  onViewChange: (value: QualityGranularity) => void;
  onExport: () => void;
  onRefresh: () => void;
}) {
  const lobs = normalizeLobs(payload?.filters.lobs ?? []);
  const handleSort = (key: AgentSortKey) => {
    const textColumn = key === "employeeName" || key === "wbLogin" || key === "lob" || key === "supervisor" || key === "shift";
    onSortChange({
      key,
      direction: sort.key === key ? (sort.direction === "desc" ? "asc" : "desc") : textColumn ? "asc" : "desc"
    });
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-base font-black text-navy-950">Produtividade dos agentes</h2>
          <p className="mt-1 text-xs font-bold text-muted">
            {selectedLob === "CEC"
              ? "CPD e qualidade calculados a partir das bases CEC vigentes."
              : "Output, AHT e qualidade consolidados a partir das bases vigentes. Moderation Duration considera o Shift Date da escala."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onExport} disabled={!selectedLob || loading} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45">
            <Download className="h-4 w-4" /> Exportar XLSX
          </button>
          <button type="button" onClick={onRefresh} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50">
            <RefreshCw className="h-4 w-4" /> Atualizar
          </button>
        </div>
      </div>

      <div className="space-y-4 p-4">
        <div className="flex flex-col gap-4 2xl:flex-row 2xl:items-end 2xl:justify-between">
          <div className="flex flex-col gap-4 xl:flex-row xl:flex-wrap xl:items-end">
            <SlicerGroup label="Visão">
              <SlicerButton active={view === "monthly"} label="Mensal" onClick={() => onViewChange("monthly")} />
              <SlicerButton active={view === "weekly"} label="Semanal" onClick={() => onViewChange("weekly")} />
              <SlicerButton active={view === "daily"} label="Diário" onClick={() => onViewChange("daily")} />
            </SlicerGroup>
            <DateRangeFilter
              startDate={startDate}
              endDate={endDate}
              minDate={payload?.dataRange?.startDate ?? ""}
              maxDate={payload?.dataRange?.endDate ?? ""}
              onStartDateChange={onStartDateChange}
              onEndDateChange={onEndDateChange}
            />
            <SlicerGroup label="LOB">
              {lobs.map((lob) => <SlicerButton key={lob} active={selectedLob === lob} label={lob} onClick={() => onLobChange(lob)} tone="dark" />)}
            </SlicerGroup>
            {selectedLob && selectedLob !== "CEC" ? (
              <SlicerGroup label="Meta de latência">
                <SlicerButton active={!selectedSlaTarget} label="Todas" onClick={() => onSlaTargetChange("")} />
                {(payload?.filters.slaTargets ?? []).map((target) => (
                  <SlicerButton
                    key={target}
                    active={selectedSlaTarget === String(target)}
                    label={formatLatencyTargetLabel(target)}
                    onClick={() => onSlaTargetChange(String(target))}
                  />
                ))}
              </SlicerGroup>
            ) : null}
            <SlicerGroup label="Turno">
              <SlicerButton active={!selectedShiftId} label="Todos" onClick={() => onShiftChange("")} />
              {(payload?.filters.shifts ?? []).map((shift) => (
                <SlicerButton key={shift.id} active={selectedShiftId === shift.id} label={shift.name} onClick={() => onShiftChange(shift.id)} />
              ))}
            </SlicerGroup>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 2xl:w-[620px]">
            <label className="block">
              <span className="mb-2 block text-[11px] font-black uppercase tracking-wide text-muted">Supervisor</span>
              <select
                value={selectedSupervisorId}
                onChange={(event) => onSupervisorChange(event.target.value)}
                className="h-10 w-full rounded-xl border border-border bg-white px-3 text-sm font-bold text-navy-950 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              >
                <option value="">Todos os supervisores</option>
                {(payload?.filters.supervisors ?? []).map((supervisor) => <option key={supervisor.id} value={supervisor.id}>{supervisor.fullName}</option>)}
              </select>
            </label>
            <label className="relative block self-end">
              <span className="mb-2 block text-[11px] font-black uppercase tracking-wide text-muted">Agente</span>
              <Search className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 text-muted" />
              <input
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder="Buscar nome ou WB/Login"
                className="h-10 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm font-semibold text-navy-950 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
            </label>
          </div>
        </div>

        {!selectedLob ? (
          <div className="grid min-h-[300px] place-items-center rounded-2xl border border-dashed border-blue-200 bg-blue-50/40 px-6 text-center">
            <div className="max-w-md">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-white text-blue-600 shadow-sm"><Users className="h-5 w-5" /></span>
              <h3 className="mt-4 text-lg font-black text-navy-950">Selecione uma LOB</h3>
              <p className="mt-2 text-sm font-semibold text-muted">Os agentes serão consultados somente para a operação escolhida.</p>
            </div>
          </div>
        ) : loading && !payload?.agents.length ? <EmptyBox label="Carregando produtividade dos agentes..." /> : (
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <StatCard title="Agentes" value={formatNumber(payload?.summary.agents ?? 0)} helper="com produção no período" icon={Users} tone="purple" />
              <StatCard
                title="Qualidade média"
                value={(payload?.summary.qualityTotal ?? 0) > 0 ? formatQualityPercent(payload?.summary.quality) : "-"}
                helper={(payload?.summary.qualityTotal ?? 0) > 0
                  ? `${formatNumber(payload?.summary.qualityCorrect ?? 0)}/${formatNumber(payload?.summary.qualityTotal ?? 0)} casos`
                  : "sem base de qualidade no período"}
                icon={ShieldCheck}
                tone="green"
              />
              {selectedLob === "CEC" ? (
                <StatCard
                  title="Output total"
                  value={formatNumber(payload?.summary.submit ?? 0)}
                  helper="tickets no período"
                  icon={FileSpreadsheet}
                  tone="green"
                />
              ) : null}
              {selectedLob !== "CEC" ? (
                <StatCard
                  title="Output médio/dia"
                  value={formatNumber(payload?.summary.outputAveragePerDay ?? 0)}
                  helper={`${formatNumber(payload?.summary.daysWithData ?? 0)} dia(s) trabalhado(s)`}
                  icon={FileSpreadsheet}
                  tone="blue"
                />
              ) : null}
              <StatCard
                title={selectedLob === "CEC" ? "CPD médio" : "AHT médio"}
                value={selectedLob === "CEC"
                  ? formatNumber(payload?.summary.cpdAverage ?? 0)
                  : formatSeconds(payload?.summary.ahtSeconds)}
                helper={selectedLob === "CEC"
                  ? `${formatNumber(payload?.summary.cpdTickets ?? 0)} tickets / ${formatNumber(payload?.summary.cpdDays ?? 0)} dias de agente`
                  : "moderação / output"}
                icon={Clock}
                tone="orange"
              />
            </div>

            <div className="overflow-hidden rounded-xl border border-border bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div>
                  <h3 className="text-sm font-black text-navy-950">Agentes da operação</h3>
                  <p className="mt-1 text-xs font-bold text-muted">{formatNumber(payload?.pagination.totalRows ?? 0)} resultado(s) · clique no cabeçalho para ordenar</p>
                  {payload?.summary.agentsWithoutProduction ? (
                    <p className="mt-1 text-xs font-bold text-muted">
                      {formatNumber(payload.summary.agentsWithoutProduction)} agente(s) sem produção na base de {payload.period.startDate.split("-").reverse().join("/")} a {payload.period.endDate.split("-").reverse().join("/")}: exibidos como Sem dados.
                    </p>
                  ) : null}
                </div>
                {loading ? <span className="inline-flex items-center gap-2 text-xs font-black text-blue-600"><RefreshCw className="h-3.5 w-3.5 animate-spin" /> Atualizando</span> : null}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1320px] text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-black uppercase tracking-wide text-muted">
                    <tr>
                      <AgentSortHeader label="Agente" sortKey="employeeName" current={sort} onSort={handleSort} />
                      <AgentSortHeader label="WB/Login" sortKey="wbLogin" current={sort} onSort={handleSort} />
                      <AgentSortHeader label="LOB" sortKey="lob" current={sort} onSort={handleSort} />
                      <AgentSortHeader label="Supervisor" sortKey="supervisor" current={sort} onSort={handleSort} />
                      <AgentSortHeader label="Turno" sortKey="shift" current={sort} onSort={handleSort} />
                      <AgentSortHeader label="Qualidade" sortKey="quality" current={sort} onSort={handleSort} align="right" />
                      {selectedLob === "CEC" ? <AgentSortHeader label="Output" sortKey="outputTotal" current={sort} onSort={handleSort} align="right" /> : null}
                      {selectedLob !== "CEC" ? <AgentSortHeader label="Output médio/dia" sortKey="submit" current={sort} onSort={handleSort} align="right" /> : null}
                      <AgentSortHeader label={selectedLob === "CEC" ? "CPD" : "AHT"} sortKey="aht" current={sort} onSort={handleSort} align="right" />
                      <th className="px-3 py-3 text-right">Moderation Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {(payload?.agents ?? []).map((agent) => (
                      <tr key={`${agent.employeeId ?? agent.wbLogin}:${agent.lob}`} className="odd:bg-white even:bg-slate-50/45 hover:bg-blue-50/50">
                        <td className="px-3 py-3 font-black text-navy-950">{agent.employeeName}</td>
                        <td className="px-3 py-3 font-bold text-muted">{agent.wbLogin}</td>
                        <td className="px-3 py-3"><span className="rounded-lg bg-blue-50 px-2 py-1 text-xs font-black text-blue-700">{agent.lob}</span></td>
                        <td className="px-3 py-3 font-bold text-navy-950">{agent.supervisor}</td>
                        <td className="px-3 py-3 font-bold text-muted">{agent.shift}</td>
                        <td className="px-3 py-3 text-right">
                          {agent.qualityTotal > 0 ? (
                            <>
                              <QualityScore value={agent.qualityCorrect / agent.qualityTotal * 100} lob={agent.lob} />
                              <span className="mt-0.5 block text-[10px] font-bold text-muted">
                                {formatNumber(agent.qualityCorrect)}/{formatNumber(agent.qualityTotal)} casos
                              </span>
                            </>
                          ) : <span className="text-xs font-black text-slate-400">Sem base</span>}
                        </td>
                        {selectedLob === "CEC" ? <td className="px-3 py-3 text-right font-black text-navy-950">{agent.legacyMetricsAvailable === false ? "Sem dados" : formatNumber(agent.submit)}</td> : null}
                        {selectedLob !== "CEC" ? (
                          <td className="px-3 py-3 text-right font-black text-navy-950">
                            {agent.legacyMetricsAvailable === false ? "Sem dados" : formatNumber(agent.outputAveragePerDay)}
                            {agent.legacyMetricsAvailable !== false ? <span className="mt-0.5 block text-[10px] font-bold text-muted">{formatNumber(agent.daysWithData)} dia(s)</span> : null}
                          </td>
                        ) : null}
                        <td className="px-3 py-3 text-right font-black text-navy-950">
                          {agent.legacyMetricsAvailable === false ? "Sem dados" : selectedLob === "CEC" ? formatNumber(agent.cpdAverage ?? 0) : formatSeconds(agent.ahtSeconds)}
                          {selectedLob === "CEC" && agent.legacyMetricsAvailable !== false ? <span className="mt-0.5 block text-[10px] font-bold text-muted">{formatNumber(agent.cpdDays ?? 0)} dia(s)</span> : null}
                        </td>
                        <td className="px-3 py-3"><ModerationDurationCell value={agent.moderationDuration} /></td>
                      </tr>
                    ))}
                    {!payload?.agents.length ? <tr><td colSpan={9} className="px-3 py-10 text-center text-sm font-bold text-muted">Nenhum agente encontrado para os filtros selecionados.</td></tr> : null}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
                <p className="text-xs font-bold text-muted">Página {payload?.pagination.page ?? page} de {payload?.pagination.totalPages ?? 1}</p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPageChange(Math.max(1, page - 1))}
                    disabled={page <= 1 || loading}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" /> Anterior
                  </button>
                  <button
                    type="button"
                    onClick={() => onPageChange(page + 1)}
                    disabled={page >= (payload?.pagination.totalPages ?? 1) || loading}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Próxima <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function SupervisorsView({
  loading,
  payload,
  view,
  startDate,
  endDate,
  onViewChange,
  onStartDateChange,
  onEndDateChange,
  onRefresh,
  revision = 0
}: {
  loading: boolean;
  payload: PerformanceSupervisorsResponse | null;
  view: SupervisorView;
  startDate: string;
  endDate: string;
  onViewChange: (value: SupervisorView) => void;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onRefresh: () => void;
  revision?: number;
}) {
  const summary = payload?.summary;
  const workQuery = new URLSearchParams({ ...(payload?.period ?? {}), phase: "work" });
  const punctuality = useSpaceRead<Awaited<ReturnType<typeof getPerformanceSupervisorsWorkMetrics>>>(`/api/performance/supervisors?${workQuery}`, Boolean(payload) && !loading, revision);
  const [openedSupervisor, setOpenedSupervisor] = useState("");
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-base font-black text-navy-950">Consolidado por supervisor</h2>
          <p className="mt-1 text-xs font-bold text-muted">Supervisores ativos: ABS, humor, AHT/CPD, latência/SLA, qualidade, aderência e pontualidade. Clique no nome para abrir os agentes.</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <SlicerGroup label="Visão">
            <SlicerButton active={view === "monthly"} label="Mensal" onClick={() => onViewChange("monthly")} />
            <SlicerButton active={view === "weekly"} label="Semanal" onClick={() => onViewChange("weekly")} />
            <SlicerButton active={view === "daily"} label="Diário" onClick={() => onViewChange("daily")} />
          </SlicerGroup>
          <DateRangeFilter
            startDate={startDate}
            endDate={endDate}
            minDate={payload?.dataRange?.startDate ?? ""}
            maxDate={payload?.dataRange?.endDate ?? ""}
            onStartDateChange={onStartDateChange}
            onEndDateChange={onEndDateChange}
          />
          <button type="button" onClick={onRefresh} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50">
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} /> Atualizar
          </button>
        </div>
      </div>

      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-100 bg-blue-50/50 px-4 py-3">
          <p className="text-xs font-black uppercase tracking-wide text-blue-700">Período analisado</p>
          <p className="text-sm font-black text-navy-950">{formatDashboardPeriod(payload?.period)}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          <StatCard title="ABS do time" value={formatQualityPercent(summary?.absRate)} helper={`${formatNumber(summary?.absences ?? 0)} ausência(s)`} icon={Target} tone="orange" />
          <StatCard title="Attrition do time" value={formatQualityPercent(summary?.attritionRate)} helper={`${formatNumber(summary?.terminations ?? 0)} desligamento(s)`} icon={TrendingUp} tone="purple" />
          <StatCard title="Humor do time" value={formatMoodScore(summary?.moodAverage)} helper={`${formatNumber(summary?.moodResponses ?? 0)} resposta(s)`} icon={Gauge} tone="green" />
          <StatCard title="AHT do time" value={formatSeconds(summary?.ahtSeconds)} helper="ADS + TNS (filas com meta 15 min)" icon={Clock} tone="blue" />
          <StatCard title="CPD CEC" value={formatNumber(summary?.cpdAverage ?? 0)} helper={`${formatNumber(summary?.cpdTickets ?? 0)} tickets / ${formatNumber(summary?.cpdDays ?? 0)} dias de agente`} icon={Clock} tone="orange" />
          <StatCard title="Qualidade do time" value={formatQualityPercent(summary?.quality)} helper={`${formatNumber(summary?.qualityTotal ?? 0)} caso(s)`} icon={ShieldCheck} tone="green" />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title="Latência ADS" value={formatSupervisorLatency(summary?.sla.ads.minutes)} helper="hh:mm · Meta ≤ 02:00" icon={Clock} tone="blue" />
          <StatCard title="Latência TNS Vídeo" value={formatSupervisorLatency(summary?.sla.tns.minutes)} helper="hh:mm · Filas de 15 min · Meta ≤ 00:15" icon={Clock} tone="blue" />
          <StatCard title="SLA/FRT CEC · Normal" value={summary?.sla.cec.normalSla == null ? "Sem dados" : formatQualityPercent(summary.sla.cec.normalSla)} helper="FRT ≤ 24h · Meta ≥ 97%" icon={Target} tone="green" />
          <StatCard title="SLA/FRT CEC · P0 + HM" value={summary?.sla.cec.urgentSla == null ? "Sem dados" : formatQualityPercent(summary.sla.cec.urgentSla)} helper="FRT ≤ 4h · Meta ≥ 97%" icon={Target} tone="green" />
        </div>
        <p className="text-xs text-muted">ABS segue a apuração da Central, com o responsável da escala e da justificativa. Os registros dos desligados continuam nos totais do período; a lista de agentes mostra somente os ativos.</p>
        <p className="text-xs text-muted">Latência: soma dos minutos dividida pelos submits com latência válida; TNS considera somente Vídeo de 15 minutos. CEC: percentual de primeiras respostas dentro do prazo, pela data de criação do ticket, como no Meu Espaço.</p>

        <details className="rounded-xl border border-border p-3 text-xs leading-6 text-muted"><summary className="cursor-pointer font-bold">Como ler horas e pontualidade</summary><p>Aderência: horas oficiais de cada dia, limitadas a 8h, divididas por 8h por dia com registro. Dias sem horas não viram zero; a cobertura aparece em cada linha. Horas extras não compensam déficits de outros dias.</p><p>Taxas: dias com atraso ou saída antecipada observados na Captura / dias com entrada ou saída observada. Considera qualquer diferença positiva em segundos, sem desconto de tolerância. Somente turnos encerrados entram nesses indicadores. Hora extra soma as horas oficiais acima do previsto, sem incluir excedentes em validação.</p></details>
        {punctuality.error ? <div role="alert" className="rounded-xl border border-amber-300 p-3 text-sm">Os resultados do time já estão disponíveis. A pontualidade não pôde ser carregada. <button type="button" onClick={punctuality.retry} className="font-bold underline">Tentar novamente</button></div> : null}
        {punctuality.data?.workWarnings.map((warning) => <p key={warning} role="status" className="p-3 text-sm text-amber-700">{warning}</p>)}
        {payload?.workWarnings.length ? <div role="status" className="rounded-xl border border-amber-300 p-3 text-sm">{payload.workWarnings.map((warning) => <p key={warning}>{warning}</p>)}</div> : null}
        {loading && !payload ? <EmptyBox label="Carregando consolidado dos supervisores..." /> : (
          <div className="overflow-hidden rounded-xl border border-border bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div>
                <h3 className="text-sm font-black text-navy-950">Supervisores</h3>
                <p className="mt-1 text-xs font-bold text-muted">{formatNumber(summary?.supervisors ?? 0)} supervisor(es) ativo(s) no período</p>
              </div>
              {loading ? <span className="inline-flex items-center gap-2 text-xs font-black text-blue-600"><RefreshCw className="h-3.5 w-3.5 animate-spin" /> Atualizando</span> : null}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1700px] text-left text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-black uppercase tracking-wide text-muted">
                  <tr>
                    <th className="sticky left-0 z-20 bg-slate-50 px-4 py-3">Supervisor</th>
                    <th className="px-3 py-3 text-right">Time</th>
                    <th className="px-3 py-3 text-right">ABS</th>
                    <th className="px-3 py-3 text-right">Attrition</th>
                    <th className="px-3 py-3 text-right">Humor</th>
                    <th className="px-3 py-3 text-right">AHT / CPD</th>
                    <th className="px-3 py-3 text-right">Latência / SLA</th>
                    <th className="px-4 py-3 text-right">Qualidade</th>
                    <th className="px-3 py-3 text-right">Aderência · 8h</th>
                    <th className="px-3 py-3 text-right">Taxa de atraso</th>
                    <th className="px-3 py-3 text-right">Taxa de saída antecipada</th>
                    <th className="px-3 py-3 text-right">Hora extra</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {(payload?.supervisors ?? []).map((row) => (
                    <tr key={row.supervisorId} className="odd:bg-white even:bg-slate-50/45 hover:bg-blue-50/50">
                      <td className="sticky left-0 z-10 bg-white px-4 py-3 font-black text-navy-950"><button type="button" disabled={loading} aria-expanded={openedSupervisor === row.supervisorId} aria-controls={`supervisor-agents-${row.supervisorId}`} onClick={() => setOpenedSupervisor((current) => current === row.supervisorId ? "" : row.supervisorId)} className="text-left font-black text-blue-600 underline-offset-2 hover:underline disabled:opacity-50">{row.supervisor}<span className="ml-2" aria-hidden>{openedSupervisor === row.supervisorId ? "−" : "+"}</span></button></td>
                      <td className="px-3 py-3 text-right font-black text-navy-950">{formatNumber(row.teamSize)}</td>
                      <td className="px-3 py-3 text-right"><SupervisorMetric value={formatQualityPercent(row.absRate)} detail={`${formatNumber(row.absences)} / ${formatNumber(row.planned)}`} /></td>
                      <td className="px-3 py-3 text-right"><SupervisorMetric value={formatQualityPercent(row.attritionRate)} detail={`${formatNumber(row.terminations)} deslig.`} /></td>
                      <td className="px-3 py-3 text-right"><SupervisorMetric value={formatMoodScore(row.moodAverage)} detail={`${formatNumber(row.moodResponses)} resp.`} /></td>
                      <td className="px-3 py-3 text-right">
                        <SupervisorMetric
                          value={row.ahtMetric === "CPD" ? formatNumber(row.cpdAverage ?? 0) : formatSeconds(row.ahtSeconds)}
                          detail={row.ahtMetric === "CPD"
                            ? `${formatNumber(row.cpdTickets ?? 0)} tickets / ${formatNumber(row.cpdDays ?? 0)} dias trabalhados`
                            : `${formatNumber(row.submit)} output`}
                        />
                      </td>
                      <td className="px-3 py-3 text-right"><SupervisorSlaMetric sla={row.sla} /></td>
                      <td className="px-4 py-3 text-right"><SupervisorMetric value={formatQualityPercent(row.quality)} detail={`${formatNumber(row.qualityTotal)} casos`} /></td>
                      <td className="px-3 py-3 text-right"><SupervisorMetric value={formatQualityPercent(row.adherenceRate)} detail={`${row.recordedDays}/${row.expectedDays} dias com horas`} /></td>
                      <SupervisorPunctualityCells metric={punctuality.data?.supervisors.find((work) => work.supervisorId === row.supervisorId)} loading={punctuality.loading} error={Boolean(punctuality.error)} />
                      <td className="px-3 py-3 text-right font-bold">{row.officialOvertimeHours == null ? "Sem dados" : formatMinutesToHHMM(row.officialOvertimeHours * 60)}</td>
                    </tr>
                  ))}
                  {!payload?.supervisors.length ? <tr><td colSpan={12} className="px-4 py-10 text-center text-sm font-bold text-muted">Nenhum supervisor encontrado para o período.</td></tr> : null}
                </tbody>
              </table>
            </div>
            {openedSupervisor && payload && !loading && payload.supervisors.some((row) => row.supervisorId === openedSupervisor) ? <div id={`supervisor-agents-${openedSupervisor}`} className="border-t border-border bg-blue-50/20"><PerformanceSupervisorAgents key={`${openedSupervisor}:${payload.period.startDate}:${payload.period.endDate}:${revision}`} supervisorId={openedSupervisor} period={payload.period} /></div> : null}
          </div>
        )}
      </div>
    </section>
  );
}

function SupervisorPunctualityCells({ metric, loading, error }: { metric?: TeamWorkMetric; loading: boolean; error: boolean }) {
  const label = (value?: number | null) => loading ? "Carregando…" : error ? "Indisponível" : formatQualityPercent(value);
  return <><td className="px-3 py-3 text-right"><SupervisorMetric value={label(metric?.lateRate)} detail={metric ? `${metric.lateEntries}/${metric.observedEntries} entradas observadas` : "Captura de Horas"} /></td>
    <td className="px-3 py-3 text-right"><SupervisorMetric value={label(metric?.earlyRate)} detail={metric ? `${metric.earlyExits}/${metric.observedExits} saídas observadas` : "Captura de Horas"} /></td></>;
}

function SupervisorMetric({ value, detail }: { value: string; detail: string }) {
  return (
    <span className="inline-flex flex-col items-end">
      <strong className="font-black text-navy-950">{value}</strong>
      <span className="mt-0.5 text-[10px] font-bold text-muted">{detail}</span>
    </span>
  );
}

function AgentSortHeader({
  label,
  sortKey,
  current,
  onSort,
  align = "left"
}: {
  label: string;
  sortKey: AgentSortKey;
  current: { key: AgentSortKey; direction: AgentSortDirection };
  onSort: (key: AgentSortKey) => void;
  align?: "left" | "right";
}) {
  const active = current.key === sortKey;
  const Icon = !active ? ArrowUpDown : current.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th className={cn("px-3 py-3", align === "right" && "text-right")}>
      <button type="button" onClick={() => onSort(sortKey)} className={cn("inline-flex items-center gap-1.5 hover:text-blue-600", align === "right" && "ml-auto")}>
        {label}<Icon className="h-3.5 w-3.5" />
      </button>
    </th>
  );
}

function QueueView({
  refreshToken,
  loading,
  rows,
  payload,
  lobs,
  selectedLob,
  startDate,
  endDate,
  granularity,
  onLobChange,
  onStartDateChange,
  onEndDateChange,
  onGranularityChange,
  onExport,
  onRefresh
}: {
  refreshToken: number;
  loading: boolean;
  rows: PerformanceTrendRow[];
  payload: PerformanceProductionResponse | null;
  lobs: string[];
  selectedLob: string;
  startDate: string;
  endDate: string;
  granularity: PerformanceGranularity;
  onLobChange: (value: string) => void;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  onGranularityChange: (value: PerformanceGranularity) => void;
  onExport: () => void;
  onRefresh: () => void;
}) {
  const [cecRefresh, setCecRefresh] = useState(0);
  const [queueSearch, setQueueSearch] = useState("");
  const [queueSort, setQueueSort] = useState<{ key: QueueSortKey; direction: QueueSortDirection }>({ key: "input", direction: "desc" });
  const queueRows = useMemo(() => {
    const search = queueSearch.trim().toLocaleLowerCase("pt-BR");
    const filtered = (payload?.queues ?? []).filter((row) => {
      if (!search) return true;
      return row.queueId.toLocaleLowerCase("pt-BR").includes(search)
        || row.queueName.toLocaleLowerCase("pt-BR").includes(search);
    });
    return [...filtered].sort((a, b) => compareQueueRows(a, b, queueSort.key, queueSort.direction)).slice(0, 250);
  }, [payload, queueSearch, queueSort]);
  const queueSummary = useMemo(() => summarizeQueueRows(queueRows), [queueRows]);
  const chartLimit = granularity === "hourly" ? 48 : granularity === "daily" ? 30 : 24;
  const chartRows = rows.slice(-chartLimit);
  const summaryInput = payload?.summary.input || queueSummary.input;
  const summarySubmit = payload?.summary.submit || queueSummary.submit;
  const summaryLatency = payload?.summary.latencyMinutes;
  const summaryRecords = payload?.summary.records || queueSummary.records;
  const summaryQueues = payload?.summary.queues ?? queueSummary.queues;
  const handleQueueSort = (key: QueueSortKey) => {
    setQueueSort((current) => ({
      key,
      direction: current.key === key ? (current.direction === "desc" ? "asc" : "desc") : key === "queue" ? "asc" : "desc"
    }));
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-base font-black text-navy-950">Dados de fila</h2>
        <button type="button" onClick={() => selectedLob === "CEC" ? setCecRefresh((v) => v + 1) : onRefresh()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50">
          <RefreshCw className="h-4 w-4" /> Atualizar
        </button>
      </div>

      <div className="space-y-4 p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-end">
            {selectedLob !== "CEC" ? <><DateRangeFilter
              startDate={startDate}
              endDate={endDate}
              minDate={payload?.panel.dataRange?.startDate ?? ""}
              maxDate={payload?.panel.dataRange?.endDate ?? ""}
              onStartDateChange={onStartDateChange}
              onEndDateChange={onEndDateChange}
            />
            <SlicerGroup label="Visao">
              {granularityOptions.map((option) => <SlicerButton key={option.value} active={granularity === option.value} label={option.label} onClick={() => onGranularityChange(option.value)} />)}
            </SlicerGroup></> : null}
            <SlicerGroup label="LOB">
              {lobs.map((lob) => <SlicerButton key={lob} active={selectedLob === lob} label={lob} onClick={() => onLobChange(lob)} tone="dark" />)}
            </SlicerGroup>
          </div>
          {selectedLob !== "CEC" ? <button type="button" onClick={onExport} disabled={!selectedLob} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45">
            <Download className="h-4 w-4" /> Exportar XLSX
          </button> : null}
        </div>

        {selectedLob === "CEC" ? <CecFrtPanel refreshToken={cecRefresh + refreshToken} /> : !selectedLob ? (
          <div className="grid min-h-[300px] place-items-center rounded-2xl border border-dashed border-blue-200 bg-blue-50/40 px-6 text-center">
            <div className="max-w-md">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-white text-blue-600 shadow-sm"><BarChart3 className="h-5 w-5" /></span>
              <h3 className="mt-4 text-lg font-black text-navy-950">Selecione uma LOB</h3>
              <p className="mt-2 text-sm font-semibold text-muted">O gráfico e a tabela serão carregados somente para a operação escolhida.</p>
            </div>
          </div>
        ) : loading ? <EmptyBox label="Carregando dados de Performance..." /> : (
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <StatCard title="Input" value={formatNumber(summaryInput)} helper={`${formatNumber(summaryQueues)} filas`} icon={Rows3} tone="cyan" />
              <StatCard title="Output" value={formatNumber(summarySubmit)} helper={`${formatNumber(summaryRecords)} registros`} icon={FileSpreadsheet} tone="blue" />
              <StatCard title={`Latência (${latencyUnit(selectedLob)})`} value={formatLatencyDisplay(summaryLatency, selectedLob)} helper="latência ponderada pelo output" icon={Clock} tone="orange" />
            </div>

            <div className="rounded-xl border border-border bg-white p-4">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black text-navy-950">Input, Output e Latência</h3>
                  <p className="mt-1 text-xs font-bold text-muted">{selectedLob} · {granularityOptions.find((option) => option.value === granularity)?.label}</p>
                </div>
                <span className="rounded-lg bg-slate-50 px-3 py-1 text-xs font-black text-muted">{formatNumber(chartRows.length)} pontos</span>
              </div>
              {chartRows.length ? <QueueDashboardChart rows={chartRows} lob={selectedLob} /> : <EmptyBox label="Sem dados para o filtro selecionado." />}
            </div>

            <div className="overflow-hidden rounded-xl border border-border bg-white">
              <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-black text-navy-950">Filas da operação</h3>
                  <p className="mt-1 text-xs font-bold text-muted">Ordene os indicadores pelo cabeçalho da tabela.</p>
                </div>
                <label className="relative block w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                  <input
                    value={queueSearch}
                    onChange={(event) => setQueueSearch(event.target.value)}
                    placeholder="Buscar ID ou nome da fila"
                    className="h-10 w-full rounded-xl border border-border bg-white pl-9 pr-3 text-sm font-semibold text-navy-950 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </label>
              </div>
              <div className="overflow-x-auto">
              <table className="w-full min-w-[840px] text-left text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-black uppercase tracking-wide text-muted">
                  <tr>
                    <QueueSortHeader label="Fila" sortKey="queue" current={queueSort} onSort={handleQueueSort} />
                    <th className="px-3 py-3">LOB</th>
                    <QueueSortHeader label="Input" sortKey="input" current={queueSort} onSort={handleQueueSort} align="right" />
                    <QueueSortHeader label="Output" sortKey="submit" current={queueSort} onSort={handleQueueSort} align="right" />
                    <QueueSortHeader label="Latência" sortKey="latency" current={queueSort} onSort={handleQueueSort} align="right" />
                    <QueueSortHeader label="AHT" sortKey="aht" current={queueSort} onSort={handleQueueSort} align="right" />
                    <QueueSortHeader label="Agentes" sortKey="agents" current={queueSort} onSort={handleQueueSort} align="right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {queueRows.map((row) => (
                    <tr key={row.queueId} className="hover:bg-blue-50/40">
                      <td className="px-3 py-2">
                        <p className="max-w-[360px] truncate font-black text-navy-950" title={row.queueName}>{row.queueName}</p>
                        <p className="text-xs font-bold text-muted">{row.queueId}</p>
                      </td>
                      <td className="px-3 py-2 font-bold text-muted">{row.lob || "N/A"}</td>
                      <td className="px-3 py-2 text-right font-bold text-navy-950">{formatNumber(row.input)}</td>
                      <td className="px-3 py-2 text-right font-bold text-navy-950">{formatNumber(row.submit)}</td>
                      <td className="px-3 py-2 text-right font-bold text-navy-950">{formatLatencyDisplay(row.latencyMinutes, row.lob || selectedLob)}</td>
                      <td className="px-3 py-2 text-right font-bold text-navy-950">{formatSeconds(row.ahtSeconds)}</td>
                      <td className="px-3 py-2 text-right font-bold text-navy-950">{formatNumber(row.agents)}</td>
                    </tr>
                  ))}
                  {!queueRows.length ? <tr><td colSpan={7} className="px-3 py-8 text-center text-sm font-bold text-muted">Sem filas para o filtro selecionado.</td></tr> : null}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function QueueDashboardChart({ rows, lob }: { rows: PerformanceTrendRow[]; lob: string }) {
  return (
    <div className="h-[360px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows.map((row) => ({ ...row, latencyDisplay: latencyDisplayValue(row.latencyMinutes, lob) }))} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fontWeight: 700, fill: "#475569" }} tickLine={false} axisLine={false} minTickGap={18} />
          <YAxis yAxisId="volume" tick={{ fontSize: 11, fontWeight: 700, fill: "#475569" }} tickLine={false} axisLine={false} tickFormatter={(value) => formatCompactAxis(Number(value))} />
          <YAxis yAxisId="latency" orientation="right" tick={{ fontSize: 11, fontWeight: 700, fill: "#EA580C" }} tickLine={false} axisLine={false} tickFormatter={(value) => `${Number(value || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ${latencyUnit(lob)}`} />
          <RechartsTooltip content={<QueueDashboardTooltip lob={lob} />} cursor={{ fill: "#EFF6FF" }} />
          <Legend wrapperStyle={{ fontSize: 12, fontWeight: 800 }} />
          <Bar yAxisId="volume" dataKey="input" name="Input" fill="#06B6D4" radius={[5, 5, 0, 0]} maxBarSize={34} />
          <Bar yAxisId="volume" dataKey="submit" name="Output" fill="#2563EB" radius={[5, 5, 0, 0]} maxBarSize={34} />
          <Line yAxisId="latency" type="monotone" dataKey="latencyDisplay" name={`Latência (${latencyUnit(lob)})`} stroke="#F97316" strokeWidth={3} dot={false} activeDot={{ r: 5 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function QueueDashboardTooltip({ active, payload, lob }: { active?: boolean; payload?: Array<{ payload: PerformanceTrendRow }>; lob: string }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="rounded-xl border border-border bg-white p-3 text-xs font-bold text-navy-950 shadow-lg">
      <p className="mb-2 text-sm font-black">{row.label}</p>
      <div className="space-y-1">
        <div className="flex justify-between gap-5"><span>Input</span><span>{formatNumber(row.input)}</span></div>
        <div className="flex justify-between gap-5"><span>Output</span><span>{formatNumber(row.submit)}</span></div>
        <div className="flex justify-between gap-5"><span>Latência</span><span>{formatLatencyDisplay(row.latencyMinutes, lob)}</span></div>
        <div className="flex justify-between gap-5"><span>AHT</span><span>{formatSeconds(row.ahtSeconds)}</span></div>
      </div>
    </div>
  );
}

function QueueSortHeader({
  label,
  sortKey,
  current,
  onSort,
  align = "left"
}: {
  label: string;
  sortKey: QueueSortKey;
  current: { key: QueueSortKey; direction: QueueSortDirection };
  onSort: (key: QueueSortKey) => void;
  align?: "left" | "right";
}) {
  const active = current.key === sortKey;
  const Icon = !active ? ArrowUpDown : current.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th className={cn("px-3 py-3", align === "right" && "text-right")}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn("inline-flex items-center gap-1.5 hover:text-blue-600", align === "right" && "ml-auto")}
      >
        {label}<Icon className="h-3.5 w-3.5" />
      </button>
    </th>
  );
}

export function ManualImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => Promise<void> | void }) {
  const [files, setFiles] = useState<Partial<Record<PerformanceManualBase, File>>>({});
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ManualImportResult | null>(null);
  const uploadFiles = performanceManualBases.flatMap(({ key }) => files[key] ? [{ file: files[key]!, fileType: key }] : []);

  const submit = async () => {
    if (uploading || result) return;
    if (!uploadFiles.length) {
      setError("Selecione pelo menos uma base para atualizar.");
      return;
    }
    if (uploadFiles.some(({ file }) => !file.name.toLowerCase().endsWith(".xlsx") || !file.size || file.size > 30 * 1024 * 1024)) {
      setError("Cada arquivo deve ser um XLSX não vazio de até 30 MB.");
      return;
    }
    setUploading(true);
    setUploadProgress(0);
    setError("");
    setResult(null);
    try {
      const start = await performanceUploadRequest<{ uploadId: string }>("/api/performance/import/manual?action=start", { method: "POST" });
      const chunkSize = 2 * 1024 * 1024;
      const totalChunks = uploadFiles.reduce((total, item) => total + Math.ceil(item.file.size / chunkSize), 0);
      let uploadedChunks = 0;

      for (const item of uploadFiles) {
        const fileChunks = Math.ceil(item.file.size / chunkSize);
        for (let chunkIndex = 0; chunkIndex < fileChunks; chunkIndex++) {
          const params = new URLSearchParams({
            action: "chunk",
            uploadId: start.uploadId,
            fileType: item.fileType,
            fileName: item.file.name,
            chunkIndex: String(chunkIndex),
            totalChunks: String(fileChunks)
          });
          await performanceUploadRequest(`/api/performance/import/manual?${params.toString()}`, {
            method: "POST",
            headers: { "content-type": "application/octet-stream" },
            body: item.file.slice(chunkIndex * chunkSize, Math.min(item.file.size, (chunkIndex + 1) * chunkSize))
          });
          uploadedChunks += 1;
          setUploadProgress(Math.round((uploadedChunks / Math.max(1, totalChunks)) * 85));
        }
      }

      setUploadProgress(90);
      const finalizeParams = new URLSearchParams({ action: "finalize", uploadId: start.uploadId, fileTypes: uploadFiles.map((item) => item.fileType).join(",") });
      const body = await performanceUploadRequest<ManualImportResult>(`/api/performance/import/manual?${finalizeParams.toString()}`, { method: "POST" });
      setUploadProgress(100);
      setResult(body);
      try { await onImported(); }
      catch { setError("As bases foram atualizadas, mas não foi possível recarregar os números na tela. Atualize a página; não é necessário reenviar os arquivos."); }
    } catch (uploadError) {
      const message = uploadError instanceof Error ? uploadError.message : "Não foi possível substituir a base de Performance.";
      setError(message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/35 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="performance-upload-title">
      <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-blue-600">Performance</p>
            <h2 id="performance-upload-title" className="mt-1 text-xl font-black text-navy-950">Atualizar bases de Performance</h2>
            <p className="mt-1 text-sm font-semibold text-muted">Selecione uma ou mais planilhas. Você não precisa enviar todas juntas.</p>
          </div>
          <button type="button" onClick={onClose} disabled={uploading} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border text-muted hover:bg-slate-50 hover:text-navy-950 disabled:opacity-40" aria-label="Fechar">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 space-y-4 overflow-y-auto p-5">
          <div className="grid gap-4 md:grid-cols-2">
            {performanceManualBases.map((base) => <PerformanceFileField key={base.key}
              label={base.label} helper={base.helper} file={files[base.key] ?? null} disabled={uploading || Boolean(result)}
              onChange={(file) => { setFiles((current) => ({ ...current, [base.key]: file ?? undefined })); setError(""); }}
              removable
            />)}
          </div>

          <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-900">
            Somente as bases selecionadas serão substituídas por inteiro; as demais serão mantidas. Envie o arquivo completo do período que deseja manter em cada base.
          </div>
          <p className="text-xs font-semibold text-muted">Até 30 MB por arquivo. Todos os arquivos selecionados são validados antes da gravação. As regras atuais de tratamento de linhas permanecem.</p>

          {error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{error}</p> : null}
          {result ? (
            <div role="status" className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-sm font-bold text-emerald-950">Bases selecionadas atualizadas. As demais foram preservadas.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {performanceManualBases.filter((base) => result.selectedBases.includes(base.key)).map((base) => <ImportResultMetric key={base.key} label={base.label} value={result[base.resultKey] ?? 0} />)}
                <ImportResultMetric label="Linhas ignoradas" value={result.rowsError} />
              </div>
              {result.cecFrtRows !== undefined ? <p className="text-xs text-emerald-950">SLA/FRT CEC: {result.startDate?.split("-").reverse().join("/")} a {result.endDate?.split("-").reverse().join("/")}. {result.unmatchedLogins} logins sem cadastro ({result.unmatchedRows} linhas), mantidos nos totais das filas.</p> : null}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-border bg-slate-50/70 px-5 py-4 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={uploading} className="h-10 rounded-xl border border-border bg-white px-4 text-sm font-black text-navy-950 hover:bg-slate-50 disabled:opacity-40">
            {result ? "Concluir" : "Cancelar"}
          </button>
          {!result ? (
            <button type="button" onClick={() => void submit()} disabled={uploading || !uploadFiles.length} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-black text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45">
              {uploading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
              {uploading ? `Enviando e validando... ${uploadProgress}%` : `Atualizar ${uploadFiles.length || ""} ${uploadFiles.length === 1 ? "base selecionada" : "bases selecionadas"}`}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function QualityImportModal({
  initialScope,
  onClose,
  onImported
}: {
  initialScope: QualityImportScope;
  onClose: () => void;
  onImported: (scope: QualityImportScope) => Promise<void> | void;
}) {
  const [qualityScope, setQualityScope] = useState<QualityImportScope>(initialScope);
  const [qualityFile, setQualityFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<QualityImportResult | null>(null);

  const submit = async () => {
    if (!qualityFile) {
      setError("Selecione a base de Qualidade.");
      return;
    }
    if (qualityFile.size > 250 * 1024 * 1024) {
      setError("A base de Qualidade deve ter no máximo 250 MB.");
      return;
    }
    setUploading(true);
    setUploadProgress(0);
    setError("");
    setResult(null);
    try {
      const start = await performanceUploadRequest<{ uploadId: string }>("/api/performance/import/manual?action=start", { method: "POST" });
      const chunkSize = 2 * 1024 * 1024;
      const totalChunks = Math.max(1, Math.ceil(qualityFile.size / chunkSize));

      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        const params = new URLSearchParams({
          action: "chunk",
          uploadId: start.uploadId,
          fileType: "quality",
          fileName: qualityFile.name,
          chunkIndex: String(chunkIndex),
          totalChunks: String(totalChunks)
        });
        await performanceUploadRequest(`/api/performance/import/manual?${params.toString()}`, {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: qualityFile.slice(chunkIndex * chunkSize, Math.min(qualityFile.size, (chunkIndex + 1) * chunkSize))
        });
        setUploadProgress(Math.round(((chunkIndex + 1) / totalChunks) * 85));
      }

      setUploadProgress(90);
      const finalizeParams = new URLSearchParams({ action: "finalize", uploadId: start.uploadId, qualityScope });
      const body = await performanceUploadRequest<QualityImportResult>(`/api/performance/import/manual?${finalizeParams.toString()}`, { method: "POST" });
      setUploadProgress(100);
      setResult({
        qualityScope: body.qualityScope,
        qualityRows: body.qualityRows,
        qualityRowsError: body.qualityRowsError,
        qualityRowsIgnored: body.qualityRowsIgnored
      });
      await onImported(qualityScope);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Não foi possível substituir a base de Qualidade.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/35 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="quality-upload-title">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/70 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-blue-600">Performance</p>
            <h2 id="quality-upload-title" className="mt-1 text-xl font-black text-navy-950">Substituir base de Qualidade</h2>
            <p className="mt-1 text-sm font-semibold text-muted">Envie o XLSX de QA e escolha qual snapshot operacional será atualizado.</p>
          </div>
          <button type="button" onClick={onClose} disabled={uploading} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border text-muted hover:bg-slate-50 hover:text-navy-950 disabled:opacity-40" aria-label="Fechar">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <SlicerGroup label="Base de qualidade">
            <SlicerButton active={qualityScope === "ADS"} label="ADS / PROJECT" onClick={() => { setQualityScope("ADS"); setQualityFile(null); setResult(null); }} tone="dark" />
            <SlicerButton active={qualityScope === "TNS"} label="VIDEO / COMMENTS" onClick={() => { setQualityScope("TNS"); setQualityFile(null); setResult(null); }} tone="dark" />
            <SlicerButton active={qualityScope === "CEC"} label="CEC" onClick={() => { setQualityScope("CEC"); setQualityFile(null); setResult(null); }} tone="dark" />
          </SlicerGroup>
          <PerformanceFileField
            label={qualityScope === "ADS" ? "Qualidade ADS / PROJECT" : qualityScope === "CEC" ? "Qualidade CEC" : "Qualidade VIDEO / COMMENTS"}
            helper={qualityScope === "CEC"
              ? "Base com Monitor day, Employee Name, Pass Quantity e Fail Quantity. Linhas repetidas do mesmo agente e dia são somadas."
              : "Base com audit_name, final_result, IDs dos casos e audit_queue_id. Allow Amount e Labeled Amount alimentam as taxas; negative_sign também é aceito. Até 1.000.000 de linhas e 250 MB."}
            file={qualityFile}
            onChange={setQualityFile}
          />
          <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-900">
            Após a validação, o envio substitui apenas o snapshot de {qualityScope === "ADS" ? "ADS/PROJECT" : qualityScope === "CEC" ? "CEC" : "VIDEO/COMMENTS"}. As demais bases de qualidade serão preservadas.
          </div>
          {error ? <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">{error}</p> : null}
          {result ? (
            <div className="grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:grid-cols-3">
              <ImportResultMetric label="Importadas" value={result.qualityRows} />
              <ImportResultMetric label="Ignoradas" value={result.qualityRowsIgnored} />
              <ImportResultMetric label="Com erro" value={result.qualityRowsError} />
            </div>
          ) : null}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-border bg-slate-50/70 px-5 py-4 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={uploading} className="h-10 rounded-xl border border-border bg-white px-4 text-sm font-black text-navy-950 hover:bg-slate-50 disabled:opacity-40">
            {result ? "Concluir" : "Cancelar"}
          </button>
          {!result ? (
            <button type="button" onClick={() => void submit()} disabled={uploading || !qualityFile} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-black text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45">
              {uploading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
              {uploading ? `${uploadProgress < 90 ? "Enviando" : "Processando em lotes"}... ${uploadProgress}%` : "Substituir qualidade"}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

async function performanceUploadRequest<T = Record<string, unknown>>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const bodyText = await response.text();
  let body: (T & { error?: string; message?: string }) | null = null;
  if (bodyText) {
    try {
      body = JSON.parse(bodyText) as T & { error?: string; message?: string };
    } catch {
      body = null;
    }
  }
  if (!response.ok || !body) {
    const platformMessage = response.status === 413
      ? "Uma parte do arquivo excedeu o limite do servidor. Tente novamente."
      : response.status === 504
        ? "O processamento demorou além do limite. Tente novamente; as partes já enviadas não alteraram a base vigente."
        : `O upload falhou (HTTP ${response.status}).`;
    throw new Error(body?.error ?? body?.message ?? platformMessage);
  }
  return body;
}

function PerformanceFileField({ label, helper, file, onChange, disabled = false, removable = false }: { label: string; helper: string; file: File | null; onChange: (file: File | null) => void; disabled?: boolean; removable?: boolean }) {
  return (
    <div className={cn("relative rounded-2xl border border-dashed p-4 transition", file ? "border-blue-400 bg-blue-50/50" : "border-slate-300 bg-slate-50/70")}>
    <label className={cn("group flex min-h-[150px] flex-col justify-between", disabled ? "cursor-default" : "cursor-pointer")}>
      <input type="file" aria-label={label} disabled={disabled} accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(event) => { const selected = event.target.files?.[0]; if (selected) onChange(selected); event.target.value = ""; }} />
      <span>
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-white text-blue-600 shadow-sm"><FileSpreadsheet className="h-5 w-5" /></span>
        <span className="mt-3 block text-sm font-black text-navy-950">{label}</span>
        <span className="mt-1 block text-xs font-semibold leading-5 text-muted">{helper}</span>
      </span>
      <span className="mt-3 block truncate rounded-lg bg-white px-3 py-2 text-xs font-bold text-muted shadow-sm" title={file?.name}>
        {file ? `${file.name} · ${formatFileSize(file.size)}` : "Selecionar XLSX"}
      </span>
    </label>
    {removable && file ? <button type="button" aria-label={`Remover ${label}`} disabled={disabled} onClick={() => onChange(null)} className="absolute right-3 top-3 rounded-lg p-2 text-muted hover:bg-white disabled:opacity-40"><X className="h-4 w-4" /></button> : null}
    </div>
  );
}

function ImportResultMetric({ label, value }: { label: string; value: number }) {
  return <div><p className="text-[11px] font-black uppercase tracking-wide text-emerald-700">{label}</p><p className="mt-1 text-xl font-black text-emerald-950">{formatNumber(value)}</p></div>;
}

/** Presentation can be rendered with a read-only fixture for visual checks. */
export function ForecastViewPanel({
  loading,
  model,
  lobs,
  selectedLob,
  selectedView,
  horizon,
  onLobChange,
  onViewChange,
  onHorizonChange,
  onRefresh
}: {
  loading: boolean;
  model: ForecastModel;
  lobs: string[];
  selectedLob: string;
  selectedView: ForecastView;
  horizon: number;
  onLobChange: (value: string) => void;
  onViewChange: (value: ForecastView) => void;
  onHorizonChange: (value: number) => void;
  onRefresh: () => void;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-base font-black text-navy-950">Forecast de enqueue</h2>
        <button type="button" onClick={onRefresh} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 hover:bg-slate-50">
          <RefreshCw className="h-4 w-4" /> Atualizar
        </button>
      </div>

      <div className="space-y-4 p-4">
        <div className="grid w-full gap-4 md:grid-cols-2 xl:grid-cols-[minmax(320px,0.9fr)_auto_auto_minmax(390px,1.1fr)] xl:items-end">
          <div className="min-w-0">
            <p className="mb-2 text-[11px] font-black uppercase tracking-wide text-muted">Periodo</p>
            <div className="grid grid-cols-2 gap-2">
              <InfoTile title="Último real importado" value={formatForecastDate(model.lastRealAt)} />
              <InfoTile title="Projetado ate" value={formatForecastDate(model.projectedUntil)} />
            </div>
          </div>

          <SlicerGroup label="Visao">
            {forecastViewOptions.map((option) => <SlicerButton key={option.value} active={selectedView === option.value} label={option.label} onClick={() => onViewChange(option.value)} />)}
          </SlicerGroup>
          <SlicerGroup label="Horizonte">
            {forecastHorizons.map((days) => <SlicerButton key={days} active={horizon === days} label={`${days} dias`} onClick={() => onHorizonChange(days)} tone="cyan" />)}
          </SlicerGroup>
          <SlicerGroup label="LOB">
            <SlicerButton active={!selectedLob} label="Todas as LOBs" onClick={() => onLobChange("")} tone="dark" />
            {lobs.filter((lob) => lob !== "N/A").map((lob) => <SlicerButton key={lob} active={selectedLob === lob} label={lob} onClick={() => onLobChange(lob)} tone="dark" />)}
          </SlicerGroup>
        </div>

        {model.adaptive ? <div className="grid gap-3 md:grid-cols-3">
          <ForecastCard title="Base histórica · hoje" value={formatOptionalNumber(model.adaptive.referenceToday)} helper="referência calculada antes do dia" icon={BarChart3} tone="blue" />
          <ForecastCard title="Recebido no Real Time" value={formatOptionalNumber(model.adaptive.actualToday)} helper={`até ${forecastCycleLabel(model.adaptive.cycle)} · Brasil`} icon={Clock} tone="green" />
          <ForecastCard title="Estimativa atualizada · hoje" value={formatOptionalNumber(model.adaptive.updatedDayEstimate)} helper={`recebido + ${formatOptionalNumber(model.adaptive.remainingToday)} previstos no restante do dia`} icon={TrendingUp} tone="cyan" />
        </div> : null}

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {!model.adaptive && model.hasBaseline ? <ForecastCard title="Base histórica · hoje" value={formatOptionalNumber(model.baselineToday)} helper="referência calculada antes do dia" icon={BarChart3} tone="blue" /> : null}
          {!model.adaptive ? <ForecastCard title={model.hasBaseline ? "Estimativa hoje" : "Hoje · 24h"} value={formatOptionalNumber(model.next24h)} helper={model.next24h === null ? "sem previsão operacional neste ciclo" : model.hasBaseline ? "previsão operacional disponível" : "base histórica do dia completo"} icon={TrendingUp} tone="cyan" /> : null}
          <ForecastCard title={`${horizon} dias`} value={formatOptionalNumber(model.horizonTotal)} helper={`${model.horizonHours} horas base`} icon={BarChart3} tone="blue" />
          <ForecastCard title="Viés da base histórica" value={formatOptionalPercent(model.bias)} helper="positivo: superestimação no teste histórico" icon={RefreshCw} tone="green" />
          <ForecastCard title="Assertividade horária da base" value={formatOptionalPercent(model.accuracy)} helper={`1 − WAPE · ${model.evaluatedHours} horas testadas`} icon={Gauge} tone="green" />
          <ForecastCard title="Assertividade diária da base" value={formatOptionalPercent(model.dailyAccuracy)} helper="erro dos totais de cada dia no teste histórico" icon={Gauge} tone="blue" />
          <ForecastCard title="Pico previsto" value={formatOptionalNumber(model.peak.at ? model.peak.value : null)} helper={formatForecastDate(model.peak.at)} icon={Clock} tone="orange" />
        </div>

        <p className="text-xs font-bold text-muted">{model.modelLabels.join(" · ")}</p>
        {model.adaptive ? <p className="text-xs text-muted">A estimativa de ADS combina o recebido no Real Time até o ciclo indicado com a previsão atualizada do restante de hoje. Os dias seguintes mantêm a base histórica. Atualização a cada hora enquanto esta aba estiver visível e ao voltar para ela.</p> : null}
        <p className="text-xs text-muted">A base histórica usa somente dias completos anteriores ao dia previsto. Assertividade e viés comparam essa base com o realizado dos últimos 7 dias completos, sem usar o realizado do próprio dia para recalibrar a previsão testada. Esses indicadores não medem o acerto da atualização intradiária. Assertividade horária mede também quando o volume entra; diária compara os totais. Não representa garantia de acerto.</p>
        {model.warnings.map((warning) => <p key={warning} role="status" className="text-xs font-bold text-amber-700 dark:text-amber-300">{warning}</p>)}
        <div className="rounded-xl border border-border bg-white p-3">
          <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-sm font-black text-navy-950">Forecast {forecastViewOptions.find((option) => option.value === selectedView)?.label.toLowerCase()}</h3>
            <span className="text-xs font-bold text-muted">{selectedLob || "Todas as LOBs"} · {horizon} dias</span>
          </div>
          {loading ? <EmptyBox label="Carregando forecast..." /> : <ForecastChart rows={model.chartRows} showBaseline={model.hasBaseline} />}
        </div>

        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-black uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-3">Periodo</th>
                <th className="px-3 py-3 text-right">Enqueue real</th>
                {model.hasBaseline ? <th className="px-3 py-3 text-right">Base histórica</th> : null}
                <th className="px-3 py-3 text-right">{model.hasBaseline ? "Estimativa" : "Forecast"}</th>
                <th className="px-3 py-3 text-right">{model.hasBaseline ? "Real − Base" : "Real − Forecast"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {model.tableRows.map((row) => (
                <tr key={row.key} className="hover:bg-blue-50/40">
                  <td className="px-3 py-2 font-black text-navy-950">{row.label}</td>
                  <td className="px-3 py-2 text-right font-bold text-muted">{formatOptionalNumber(row.real)}{row.real !== null && !row.realComplete ? <small className="ml-1 text-amber-700 dark:text-amber-300">parcial</small> : null}</td>
                  {model.hasBaseline ? <td className="px-3 py-2 text-right font-bold text-muted">{formatOptionalNumber(row.baseline)}</td> : null}
                  <td className="px-3 py-2 text-right font-bold text-navy-950">{formatOptionalNumber(row.forecast)}</td>
                  <td className="px-3 py-2 text-right font-bold text-muted">{formatOptionalNumber(!row.realComplete || row.real === null || (model.hasBaseline ? row.baseline : row.forecast) === null ? null : row.real - (model.hasBaseline ? row.baseline! : row.forecast!))}</td>
                </tr>
              ))}
              {!model.tableRows.length ? <tr><td colSpan={model.hasBaseline ? 5 : 4} className="px-3 py-8 text-center text-sm font-bold text-muted">Sem forecast valido para o filtro selecionado.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function ForecastChart({ rows, showBaseline }: { rows: ForecastChartRow[]; showBaseline: boolean }) {
  if (!rows.length) return <EmptyBox label="Sem pontos para exibir." />;
  return (
    <ResponsiveContainer width="100%" height={420}>
      <ComposedChart data={rows} margin={{ top: 14, right: 22, left: 0, bottom: 8 }}>
        <CartesianGrid stroke="#E5EAF2" vertical={false} strokeDasharray="4 4" />
        <XAxis dataKey="label" tick={{ fill: "#64748B", fontSize: 11, fontWeight: 700 }} tickLine={false} axisLine={false} minTickGap={18} />
        <YAxis tick={{ fill: "#64748B", fontSize: 12 }} tickLine={false} axisLine={false} />
        <RechartsTooltip content={<ForecastTooltip showBaseline={showBaseline} />} cursor={{ stroke: "#0f172a", strokeDasharray: "4 4" }} />
        <Legend />
        <Line type="monotone" dataKey="real" name="Enqueue real" stroke="#2563EB" strokeWidth={3} dot={false} connectNulls={false} />
        {showBaseline ? <Line type="monotone" dataKey="baseline" name="Base histórica" stroke="#94A3B8" strokeWidth={2} strokeDasharray="3 3" dot={false} connectNulls={false} /> : null}
        <Line type="monotone" dataKey="forecast" name={showBaseline ? "Estimativa" : "Forecast"} stroke="#0284C7" strokeWidth={3} strokeDasharray="5 5" dot={false} connectNulls={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function ForecastTooltip({ active, payload, showBaseline }: { active?: boolean; payload?: Array<{ payload: ForecastChartRow }>; showBaseline: boolean }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-xl border border-border bg-white p-3 text-xs font-bold shadow-xl">
      <p className="mb-2 font-black text-navy-950">{row.label}</p>
      <div className="space-y-1 text-muted">
        <div className="flex justify-between gap-4"><span>Enqueue real{row.real !== null && !row.realComplete ? " (parcial)" : ""}</span><span>{formatOptionalNumber(row.real)}</span></div>
        {showBaseline ? <div className="flex justify-between gap-4"><span>Base histórica</span><span>{formatOptionalNumber(row.baseline)}</span></div> : null}
        <div className="flex justify-between gap-4"><span>{showBaseline ? "Estimativa" : "Forecast"}</span><span>{formatOptionalNumber(row.forecast)}</span></div>
      </div>
    </div>
  );
}

function TabButton({ active, icon: Icon, label, onClick }: { active: boolean; icon: LucideIcon; label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={cn("inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-black transition", active ? "border-blue-600 bg-blue-600 text-white" : "border-border bg-white text-navy-950 hover:bg-blue-50")}><Icon className="h-4 w-4" />{label}</button>;
}

function SlicerGroup({ label, children, centered = false }: { label: string; children: React.ReactNode; centered?: boolean }) {
  return <div className={cn("flex flex-wrap gap-2", centered ? "justify-center text-center" : "items-center")}><span className="w-full text-[11px] font-black uppercase tracking-wide text-muted">{label}</span>{children}</div>;
}

function DateRangeFilter({
  startDate,
  endDate,
  minDate,
  maxDate,
  onStartDateChange,
  onEndDateChange,
  label = "Data"
}: {
  startDate: string;
  endDate: string;
  minDate: string;
  maxDate: string;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  label?: string;
}) {
  const hasRange = Boolean(startDate || endDate);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-full text-[11px] font-black uppercase tracking-wide text-muted">{label}</span>
      <input
        type="date"
        value={startDate}
        min={minDate || undefined}
        max={endDate || maxDate || undefined}
        onChange={(event) => onStartDateChange(event.target.value)}
        className="h-9 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
        aria-label="Data inicial"
      />
      <input
        type="date"
        value={endDate}
        min={startDate || minDate || undefined}
        max={maxDate || undefined}
        onChange={(event) => onEndDateChange(event.target.value)}
        className="h-9 rounded-lg border border-border bg-white px-3 text-xs font-black text-navy-950 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
        aria-label="Data final"
      />
      {hasRange ? (
        <button
          type="button"
          onClick={() => {
            onStartDateChange("");
            onEndDateChange("");
          }}
          className="h-9 rounded-lg border border-border bg-white px-3 text-xs font-black text-muted hover:bg-slate-50 hover:text-navy-950"
        >
          Limpar
        </button>
      ) : null}
    </div>
  );
}

function SlicerButton({ active, label, onClick, tone = "blue", disabled = false }: { active: boolean; label: string; onClick: () => void; tone?: "blue" | "cyan" | "dark"; disabled?: boolean }) {
  const activeClass = tone === "cyan" ? "border-cyan-600 bg-cyan-600 text-white" : tone === "dark" ? "border-navy-950 bg-navy-950 text-white" : "border-blue-600 bg-blue-600 text-white";
  return <button type="button" aria-pressed={active} disabled={disabled} onClick={onClick} className={cn("h-9 rounded-lg border px-3 text-xs font-black transition disabled:cursor-default", active ? activeClass : "border-border bg-white text-navy-950 hover:bg-slate-50")}>{label}</button>;
}

function InfoTile({ title, value }: { title: string; value: string }) {
  return <div className="rounded-xl border border-border bg-white px-4 py-3"><p className="text-xs font-black uppercase tracking-wide text-muted">{title}</p><p className="mt-1 text-sm font-black text-navy-950">{value}</p></div>;
}

function ForecastCard({ title, value, helper, icon: Icon, tone }: { title: string; value: string; helper: string; icon: LucideIcon; tone: "blue" | "cyan" | "green" | "orange" }) {
  const toneClass = tone === "green" ? "bg-emerald-50 text-emerald-600" : tone === "orange" ? "bg-orange-50 text-orange-600" : tone === "cyan" ? "bg-cyan-50 text-cyan-600" : "bg-blue-50 text-blue-600";
  return <div className="rounded-2xl border border-border bg-white p-4 shadow-sm"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-wide text-muted">{title}</p><p className="mt-2 text-2xl font-black text-navy-950">{value}</p><p className="mt-1 text-xs font-bold text-muted">{helper}</p></div><span className={cn("grid h-9 w-9 place-items-center rounded-xl", toneClass)}><Icon className="h-4 w-4" /></span></div></div>;
}

function MetricBar({ value, max, className }: { value: number; max: number; className: string }) {
  const width = `${Math.max(2, Math.min(100, (value / Math.max(1, max)) * 100))}%`;
  return <div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className={cn("h-full rounded-full", className)} style={{ width }} /></div>;
}

function EmptyBox({ label }: { label: string }) {
  return <div className="grid min-h-[120px] place-items-center rounded-xl border border-dashed border-border p-6 text-center text-sm font-bold text-muted">{label}</div>;
}

async function fetchPerformance(params: URLSearchParams): Promise<PerformanceProductionResponse> {
  const response = await fetch(`/api/performance?${params.toString()}`, { cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(body?.error ?? "Nao foi possivel carregar Performance.");
  }
  const data = await response.json() as PerformanceProductionResponse;
  if (data.mode !== "production") throw new Error("Resposta de Performance inesperada.");
  return data;
}

async function fetchPerformanceAgents(params: URLSearchParams, signal?: AbortSignal): Promise<PerformanceAgentsResponse> {
  const response = await fetch(`/api/performance/agents?${params.toString()}`, { cache: "no-store", signal });
  const body = await response.json().catch(() => null) as (PerformanceAgentsResponse & { error?: string; message?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error || body?.message || "Não foi possível carregar os dados dos agentes.");
  if (body.mode !== "agents") throw new Error("Resposta de agentes inesperada.");
  return body;
}

async function fetchPerformanceSupervisors(params: URLSearchParams, signal?: AbortSignal): Promise<PerformanceSupervisorsResponse> {
  const response = await fetch(`/api/performance/supervisors?${params.toString()}`, { cache: "no-store", signal });
  const body = await response.json().catch(() => null) as (PerformanceSupervisorsResponse & { error?: string; message?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error || body?.message || "Não foi possível carregar os dados dos supervisores.");
  if (body.mode !== "supervisors") throw new Error("Resposta de supervisores inesperada.");
  return body;
}

function normalizeLobs(lobs: string[]) {
  const preferred = ["ADS", "VIDEO", "COMMENTS", "CEC", "N/A"];
  const set = new Set(lobs.map((lob) => String(lob).trim().toUpperCase()).filter(Boolean));
  return preferred.filter((lob) => set.has(lob));
}

function summarizeQueueRows(rows: PerformanceQueueRow[]) {
  const summary = rows.reduce(
    (acc, row) => {
      acc.records += row.records || 0;
      acc.input += row.input || 0;
      acc.submit += row.submit || 0;
      return acc;
    },
    { records: 0, input: 0, submit: 0 }
  );

  return {
    records: summary.records,
    input: summary.input,
    submit: summary.submit,
    queues: rows.length
  };
}

function compareQueueRows(a: PerformanceQueueRow, b: PerformanceQueueRow, key: QueueSortKey, direction: QueueSortDirection) {
  const multiplier = direction === "asc" ? 1 : -1;
  if (key === "queue") return a.queueName.localeCompare(b.queueName, "pt-BR", { sensitivity: "base" }) * multiplier;
  if (key === "latency" && (a.latencyMinutes === null || b.latencyMinutes === null)) {
    return Number(a.latencyMinutes === null) - Number(b.latencyMinutes === null)
      || a.queueName.localeCompare(b.queueName, "pt-BR", { sensitivity: "base" });
  }
  const valueA = key === "input" ? a.input
    : key === "submit" ? a.submit
      : key === "latency" ? (a.latencyMinutes ?? 0)
        : key === "aht" ? a.ahtSeconds
          : a.agents;
  const valueB = key === "input" ? b.input
    : key === "submit" ? b.submit
      : key === "latency" ? (b.latencyMinutes ?? 0)
        : key === "aht" ? b.ahtSeconds
          : b.agents;
  if (valueA !== valueB) return (valueA - valueB) * multiplier;
  return a.queueName.localeCompare(b.queueName, "pt-BR", { sensitivity: "base" });
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function round(value: number) {
  return Math.round(Number.isFinite(value) ? value : 0);
}

function roundRatio(value: number) {
  return Math.round((Number.isFinite(value) ? value : 0) * 1000) / 1000;
}

function startOfUtcDay(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function utcDayKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function startOfUtcWeek(date: Date) {
  const day = date.getUTCDay();
  const sinceMonday = day === 0 ? 6 : day - 1;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - sinceMonday));
}

function formatUpload(value?: string | null) {
  return value || "-";
}

function formatQualityPercent(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
    : "-";
}

function qualityGranularityLabel(granularity: QualityGranularity) {
  if (granularity === "monthly") return "Mensal";
  if (granularity === "weekly") return "Semanal";
  return "Diária";
}

function qualityGranularityUnit(granularity: QualityGranularity) {
  if (granularity === "monthly") return "meses";
  if (granularity === "weekly") return "semanas";
  return "dias";
}

function formatQualityRange(range?: { startDate: string; endDate: string } | null) {
  if (!range) return "-";
  return `${formatDateOnlyPtBr(range.startDate)} - ${formatDateOnlyPtBr(range.endDate)}`;
}

function formatDashboardPeriod(period?: { startDate: string; endDate: string } | null) {
  if (!period) return "-";
  const start = formatDateOnlyPtBr(period.startDate);
  const end = formatDateOnlyPtBr(period.endDate);
  return start === end ? start : `${start} a ${end}`;
}

function formatMoodScore(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? `${value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/5`
    : "-";
}

function formatQualityImportDate(value?: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatQualityAuditDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatDateOnlyPtBr(value: string) {
  const date = parseDateOnly(value);
  if (!date) return value;
  return date.toLocaleDateString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatBaseRange(panel?: PerformancePanel | null) {
  if (!panel?.dataRange) return "-";
  const start = formatDateCompact(panel.dataRange.startDate);
  const end = panel.lastDataAt ? formatDateTimeCompact(panel.lastDataAt) : formatDateCompact(panel.dataRange.endDate);
  return `${start} - ${end}`;
}

function formatRangeHelper(panel?: PerformancePanel | null) {
  if (!panel?.dataRange) return "range do upload";
  const start = parseDateOnly(panel.dataRange.startDate);
  const end = parseDateOnly(panel.dataRange.endDate);
  if (!start || !end) return "range do upload";
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / dayMs) + 1);
  return `${formatNumber(days)} dias recebidos no upload`;
}

function formatDateCompact(value: string) {
  const date = parseDateOnly(value);
  if (!date) return value;
  return `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}, 00`;
}

function formatDateTimeCompact(value: string) {
  const match = value.match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (match) return `${match[1]}/${match[2]}, ${match[4]}`;
  return value;
}

function parseDateOnly(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, year, month, day] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
}

function formatHourLabel(date: Date) {
  return `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")} ${String(date.getUTCHours()).padStart(2, "0")}:00`;
}

function formatDayLabel(date: Date) {
  return `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatWeekLabel(date: Date) {
  const end = new Date(date.getTime() + 6 * dayMs);
  return `${formatDayLabel(date)}-${formatDayLabel(end)}`;
}

function formatForecastDate(date?: Date | null) {
  return date ? formatHourLabel(date) : "N/A";
}

function formatOptionalNumber(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) ? formatNumber(Math.round(value)) : "N/A";
}

function formatOptionalMultiplier(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x` : "N/A";
}

function formatOptionalPercent(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) ? `${(value * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : "N/A";
}

function formatLatencyTargetLabel(minutes: number) {
  if (minutes >= 1_440 && minutes % 1_440 === 0) {
    const days = minutes / 1_440;
    return `${days} ${days === 1 ? "dia" : "dias"}`;
  }
  if (minutes >= 60 && minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours}h`;
  }
  return `${minutes} min`;
}

function formatSeconds(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}s` : "-";
}

function formatCompactAxis(value: number) {
  if (!Number.isFinite(value)) return "0";
  if (Math.abs(value) >= 1000) return `${(value / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
}

function formatFileSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "0 KB";
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
  return `${Math.ceil(size / 1024).toLocaleString("pt-BR")} KB`;
}
