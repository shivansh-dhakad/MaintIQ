import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronRight,
  ClipboardList,
  Gauge,
  Info,
  MapPin,
  MessageSquareText,
  QrCode,
  MonitorPlay,
  ScanLine,
  ClipboardPlus,
  Wrench,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { z } from "zod";
import { useAuth } from "../auth/AuthProvider";
import { useIsMobile } from "../lib/useIsMobile";
import { MechTabs } from "../components/engineer/Mech";
import { MachineChatModal } from "../components/machines/MachineChatModal";
import { MachineQrPanel } from "../components/machines/QrPanel";
import { ProblemReportForm } from "../components/machines/ProblemReportForm";
import { MachineFormFields, machineBody, machineFormFrom, machineMeta, emptyMachine, type MachineForm } from "../components/machines/machine-form";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingIndicator, ResponsiveContainer } from "../components/ui";
import { ApiClientError, apiMutate } from "../lib/api";
import { CONFIDENCE_NOTE, confidenceLabel, prettyFault } from "../lib/engineer";
import { CaseSchema, DiagnosticSchema, DocumentSchema, InvestigationSchema, MachineSchema, getData } from "../lib/workspace";

const MachineHistorySchema = z.object({
  machineId: z.string(),
  uploads: z.array(z.object({ id: z.string(), fileName: z.string(), status: z.string(), createdAt: z.string() }).passthrough()),
  diagnostics: z.array(DiagnosticSchema),
  maintenanceCases: z.array(CaseSchema),
  investigations: z.array(InvestigationSchema),
  documents: z.array(DocumentSchema).default([]),
});

const STATUS_TONE: Record<string, "success" | "warning" | "info" | "neutral" | "danger"> = {
  OPEN: "warning",
  RESOLVED: "success",
  CLOSED: "neutral",
  DRAFT: "neutral",
  IN_PROGRESS: "info",
  AWAITING_REVIEW: "warning",
  APPROVED: "success",
  COMPLETED: "success",
  QUEUED: "info",
  RUNNING: "info",
  FAILED: "danger",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Class scores are read from the stored model response when the model returned them. */
function classScores(result: unknown): { fault: string; score: number }[] {
  if (!isRecord(result)) return [];
  const raw = result["classProbabilities"] ?? result["classScores"] ?? result["probabilities"];
  if (!isRecord(raw)) return [];
  return Object.entries(raw)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]))
    .map(([fault, score]) => ({ fault, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
}

function modelVersionOf(result: unknown): string | null {
  return isRecord(result) && typeof result["modelVersion"] === "string" ? result["modelVersion"] : null;
}

function formatDate(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleDateString() : "Not recorded";
}

function formatDateTime(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : "Time not recorded";
}

function percent(score: number): string {
  return `${(score * 100).toFixed(1)}%`;
}

/**
 * Machine Digital Profile: the single page for one machine. It composes the existing
 * diagnostics, investigations, maintenance cases and documents for that machine and adds
 * the QR identity and problem report actions. Predictions are labelled separately from
 * confirmed maintenance findings.
 */
export function MachineDetailPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const { hasPermission, activeOrganization } = useAuth();
  const isMobile = useIsMobile();
  const isAdmin = activeOrganization?.role === "ADMIN";
  const machineQuery = useQuery({
    queryKey: ["workspace", "machine", id],
    queryFn: ({ signal }) => getData(`/machines/${id}`, MachineSchema, signal),
    enabled: Boolean(id),
  });
  const historyQuery = useQuery({
    queryKey: ["workspace", "machine-history", id],
    queryFn: ({ signal }) => getData(`/machines/${id}/history`, MachineHistorySchema, signal),
    enabled: Boolean(id),
  });
  const [editing, setEditing] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [chatThread, setChatThread] = useState<"INVESTIGATION" | "ASSISTANT" | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<MachineForm>(emptyMachine);
  const [historyTab, setHistoryTab] = useState("diagnostics");

  const canWrite = hasPermission("machines:write");
  const canManageDetails = isAdmin;
  const canArchive = hasPermission("machines:delete");
  const canManageQr = hasPermission("machines:qr");
  const canDiagnose = hasPermission("diagnostics:run");
  const canInvestigate = hasPermission("investigations:create");

  async function saveMachine(event: FormEvent) {
    event.preventDefault();
    if (!machineQuery.data) return;
    setSaving(true);
    setError(null);
    try {
      await apiMutate("PATCH", `/machines/${id}`, {
        schema: z.object({ success: z.literal(true), data: MachineSchema }).passthrough(),
        body: machineBody(form, machineQuery.data.metadata),
      });
      setEditing(false);
      setFeedback("Machine details updated.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace", "machine", id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace", "machines"] }),
      ]);
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "Machine details could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  async function archiveMachine() {
    if (!window.confirm("Archive this machine? It will remain in historical records.")) return;
    setError(null);
    try {
      await apiMutate("POST", `/machines/${id}/archive`, { schema: z.object({ success: z.literal(true), data: MachineSchema }).passthrough() });
      setFeedback("Machine archived.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace", "machine", id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace", "machines"] }),
      ]);
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "Machine could not be archived.");
    }
  }

  if (machineQuery.isPending) return <ResponsiveContainer><LoadingIndicator label="Loading machine profile" /></ResponsiveContainer>;
  if (machineQuery.isError || !machineQuery.data) {
    return (
      <ResponsiveContainer>
        <Card>
          <ErrorState
            title="Machine unavailable"
            description="The machine may have been removed, or your role may not have access to it."
            action={<Link className="btn btn--secondary" to="/machines">Back to machines</Link>}
          />
        </Card>
      </ResponsiveContainer>
    );
  }

  const machine = machineQuery.data;
  const history = historyQuery.data;
  const meta = machineMeta(machine);
  const diagnostics = history?.diagnostics ?? [];
  const latest = diagnostics[0];
  const scores = classScores(latest?.result);
  const scoreTotal = scores.reduce((sum, item) => sum + item.score, 0);
  const categoryLabel = machine.category.replaceAll("_", " ").toLowerCase();
  const locationSummary = [meta["factory"], meta["unit"], meta["floor"], meta["department"]].filter(Boolean).join(" · ")
    || machine.location
    || "Location not recorded";

  function startEditing() {
    setForm(machineFormFrom(machine));
    setEditing(true);
  }

  const diagnosticsLink = `/diagnostics?machine=${machine.id}`;
  const knowledgeLink = `/knowledge?machine=${machine.id}`;

  if (isMobile) {
    return (
      <div className="mobile-mp">
        <header className="mobile-mp-header">
          <div className="mobile-mp-top">
            <Link className="mobile-mp-back" to="/machines"><ArrowLeft size={14} aria-hidden="true" /> Machines</Link>
            <span className="mobile-mp-eyebrow">{machine.externalId ?? machine.name} · {categoryLabel}</span>
          </div>
          <div className="mobile-mp-title-row">
            <h1 className="mobile-mp-title">{machine.name}</h1>
            <div className="mobile-mp-badges">
              <span className="mobile-mp-badge mobile-mp-badge--crit">Crit {machine.criticality ?? "—"}/5</span>
              <span className={`mobile-mp-badge mobile-mp-badge--${machine.archivedAt ? "neutral" : "success"}`}>{machine.archivedAt ? "Archived" : "Active"}</span>
            </div>
          </div>
          <p className="mobile-mp-meta">{locationSummary}</p>
          <div className="mobile-mp-actions">
            {canDiagnose ? <Link className="btn btn--primary btn--sm" to={diagnosticsLink}><Activity size={14} aria-hidden="true" /> Run diagnostic</Link> : null}
            <Link className="btn btn--secondary btn--sm" to="/scan"><ScanLine size={14} aria-hidden="true" /> Scan</Link>
            {canManageDetails ? <Button variant="secondary" size="sm" leadingIcon={<Wrench size={14} aria-hidden="true" />} onClick={startEditing}>Edit</Button> : null}
          </div>
        </header>

        {feedback ? <p className="workspace-success" role="status">{feedback}</p> : null}
        {error ? <p className="workspace-error" role="alert">{error}</p> : null}

        {editing ? (
          <div className="mobile-mp-card">
            <h2 className="mobile-mp-card-title">Edit details</h2>
            <form className="stack" onSubmit={(event) => void saveMachine(event)}>
              <MachineFormFields value={form} onChange={setForm} />
              <div className="row"><Button type="submit" loading={saving}>Save changes</Button><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
            </form>
          </div>
        ) : null}

        <div className="mobile-mp-card">
          <header className="mobile-mp-card-head">
            <h2 className="mobile-mp-card-title">Health status</h2>
            <span className="mobile-mp-badge mobile-mp-badge--warning">Advisory</span>
          </header>
          {historyQuery.isPending ? (
            <LoadingIndicator label="Loading diagnostics" />
          ) : historyQuery.isError ? (
            <ErrorState title="Diagnostics unavailable" description="Machine history could not be loaded." action={<Button variant="secondary" onClick={() => void historyQuery.refetch()}>Retry</Button>} />
          ) : latest ? (
            <>
              <div className="mobile-mp-fault">
                <div className="mobile-mp-fault-left">
                  <span className="mobile-mp-fault-label">Predicted fault</span>
                  <span className="mobile-mp-fault-value">{prettyFault(latest.faultClass)}</span>
                </div>
                <div className="mobile-mp-fault-right">
                  <span className="mobile-mp-fault-conf">{confidenceLabel(latest.confidence)}</span>
                  <span className="mobile-mp-fault-model">{modelVersionOf(latest.result) ?? "Not recorded"}</span>
                </div>
              </div>
              {scores.length ? (
                <div className="mobile-mp-scores">
                  <div className="mobile-mp-scores-head">
                    <span>Class score breakdown</span>
                    <span>Sum: {percent(scoreTotal)}</span>
                  </div>
                  {scores.map((item, index) => (
                    <div className={index === 0 ? "mobile-mp-score mobile-mp-score--top" : "mobile-mp-score"} key={item.fault}>
                      <span className="mobile-mp-score-label">{prettyFault(item.fault)}</span>
                      <span className="mobile-mp-score-track"><span className="mobile-mp-score-fill" style={{ width: `${Math.max(1, Math.round(item.score * 100))}%` }} /></span>
                      <span className="mobile-mp-score-value">{percent(item.score)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              <p className="mobile-mp-note"><Info size={14} aria-hidden="true" /> {CONFIDENCE_NOTE}</p>
            </>
          ) : (
            <EmptyState title="No diagnostic on record" description="Run a vibration diagnostic to record the first model result for this machine." icon={<Gauge size={24} aria-hidden="true" />} action={canDiagnose ? <Link className="btn btn--primary btn--sm" to={diagnosticsLink}>Run diagnostic</Link> : undefined} />
          )}
        </div>

        <div className="mobile-mp-actions-grid">
          {canInvestigate ? (
            <button type="button" className="mobile-mp-action mobile-mp-action--accent" onClick={() => setChatThread("INVESTIGATION")}>
              <Activity size={16} aria-hidden="true" /> Investigate
            </button>
          ) : null}
          {canInvestigate ? (
            <button type="button" className="mobile-mp-action" onClick={() => setChatThread("ASSISTANT")}>
              <MessageSquareText size={16} aria-hidden="true" /> Ask AI
            </button>
          ) : null}
          {canWrite ? (
            <button type="button" className="mobile-mp-action mobile-mp-action--warn" onClick={() => setReportOpen((open) => !open)}>
              <AlertTriangle size={16} aria-hidden="true" /> Report
            </button>
          ) : null}
          <Link className="mobile-mp-action" to={knowledgeLink}>
            <BookOpen size={16} aria-hidden="true" /> Docs
          </Link>
        </div>

        {canWrite ? (
          <ProblemReportForm machine={machine} open={reportOpen} onClose={() => setReportOpen(false)} onSaved={() => setFeedback("Problem report saved to maintenance history.")} />
        ) : null}

        <div className="mobile-mp-card">
          <header className="mobile-mp-card-head">
            <h2 className="mobile-mp-card-title">Recorded activity</h2>
            <span className="mobile-mp-meta-sm">{diagnostics.length + (history?.maintenanceCases.length ?? 0) + (history?.investigations.length ?? 0) + (history?.documents.length ?? 0)} total</span>
          </header>
          <div className="mobile-mp-tabs" role="tablist" aria-label="Activity categories">
            <button type="button" className={`mobile-mp-tab${historyTab === "diagnostics" ? " mobile-mp-tab--active" : ""}`} onClick={() => setHistoryTab("diagnostics")}>Diag ({diagnostics.length})</button>
            <button type="button" className={`mobile-mp-tab${historyTab === "maintenance" ? " mobile-mp-tab--active" : ""}`} onClick={() => setHistoryTab("maintenance")}>Maint ({history?.maintenanceCases.length ?? 0})</button>
            <button type="button" className={`mobile-mp-tab${historyTab === "investigations" ? " mobile-mp-tab--active" : ""}`} onClick={() => setHistoryTab("investigations")}>Inv ({history?.investigations.length ?? 0})</button>
            <button type="button" className={`mobile-mp-tab${historyTab === "documents" ? " mobile-mp-tab--active" : ""}`} onClick={() => setHistoryTab("documents")}>Docs ({history?.documents.length ?? 0})</button>
          </div>

          {historyQuery.isPending ? <LoadingIndicator label="Loading machine history" /> : null}
          {historyQuery.isError ? <ErrorState title="History unavailable" description="Machine records could not be loaded." action={<Button variant="secondary" onClick={() => void historyQuery.refetch()}>Retry</Button>} /> : null}

          {historyTab === "diagnostics" && !historyQuery.isPending && !historyQuery.isError ? (
            diagnostics.length ? (
              <div className="mobile-mp-records">
                {diagnostics.map((item, index) => (
                  <div className="mobile-mp-record" key={item.id}>
                    <div className="mobile-mp-record-body">
                      <span className="mobile-mp-record-title">{prettyFault(item.faultClass)} {index === 0 ? <span className="mobile-mp-badge mobile-mp-badge--warning">Latest</span> : null}</span>
                      <span className="mobile-mp-record-meta">{formatDateTime(item.createdAt)} · {modelVersionOf(item.result) ?? "model version not recorded"}</span>
                    </div>
                    <div className="mobile-mp-record-side">
                      <span className="mobile-mp-record-score">{confidenceLabel(item.confidence)}</span>
                      <Link className="mobile-mp-record-action" to={diagnosticsLink}>Inspect</Link>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title="No diagnostic history" description="Completed and queued diagnostics for this machine appear here." icon={<MonitorPlay size={24} aria-hidden="true" />} action={canDiagnose ? <Link className="btn btn--secondary btn--sm" to={diagnosticsLink}>Run diagnostic</Link> : undefined} />
            )
          ) : null}

          {historyTab === "maintenance" && !historyQuery.isPending && !historyQuery.isError ? (
            history?.maintenanceCases.length ? (
              <div className="mobile-mp-records">
                {history.maintenanceCases.map((item) => (
                  <div className="mobile-mp-record" key={item.id}>
                    <div className="mobile-mp-record-body">
                      <span className="mobile-mp-record-title">{item.title} <span className={`mobile-mp-badge mobile-mp-badge--${STATUS_TONE[item.status] ?? "neutral"}`}>{item.status}</span></span>
                      <span className="mobile-mp-record-meta">{formatDate(item.occurredAt ?? item.createdAt)} · {item.severity ?? "Severity not recorded"}</span>
                      {item.symptoms ? <span className="mobile-mp-record-note">Symptoms: {item.symptoms}</span> : null}
                      {item.resolution ? <span className="mobile-mp-record-note">Resolution: {item.resolution}</span> : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title="No maintenance cases logged" description="Maintenance cases and reported problems for this machine appear here." icon={<ClipboardList size={24} aria-hidden="true" />} action={canWrite ? <Button variant="secondary" size="sm" onClick={() => setReportOpen(true)}>Report a problem</Button> : undefined} />
            )
          ) : null}

          {historyTab === "investigations" && !historyQuery.isPending && !historyQuery.isError ? (
            history?.investigations.length ? (
              <div className="mobile-mp-records">
                {history.investigations.map((item) => (
                  <div className="mobile-mp-record" key={item.id}>
                    <div className="mobile-mp-record-body">
                      <span className="mobile-mp-record-title">{item.title} <span className={`mobile-mp-badge mobile-mp-badge--${STATUS_TONE[item.status] ?? "neutral"}`}>{item.status}</span></span>
                      <span className="mobile-mp-record-meta">{formatDateTime(item.createdAt)}</span>
                      <span className="mobile-mp-record-note">{item.summary ?? "No summary recorded"}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title="No investigations yet" description="Start an AI-assisted root-cause investigation with this machine pre-selected." icon={<ClipboardPlus size={24} aria-hidden="true" />} action={canInvestigate ? <Button variant="secondary" size="sm" onClick={() => setChatThread("INVESTIGATION")}>Start new investigation</Button> : undefined} />
            )
          ) : null}

          {historyTab === "documents" && !historyQuery.isPending && !historyQuery.isError ? (
            history?.documents.length ? (
              <div className="mobile-mp-records">
                {history.documents.map((document) => (
                  <div className="mobile-mp-record" key={document.id}>
                    <div className="mobile-mp-record-body">
                      <span className="mobile-mp-record-title">{document.title}</span>
                      <span className="mobile-mp-record-meta">{document.documentType} · v{document.version} · {document.ingestionStatus}</span>
                    </div>
                    <div className="mobile-mp-record-side">
                      <Link className="mobile-mp-record-action" to={knowledgeLink}>Open</Link>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title="No technical documents linked" description="Link the OEM manual, balancing procedure or bearing specification from the knowledge base." icon={<BookOpen size={24} aria-hidden="true" />} action={<Link className="btn btn--secondary btn--sm" to={knowledgeLink}>Open knowledge base</Link>} />
            )
          ) : null}
        </div>

        <div className="mobile-mp-card">
          <header className="mobile-mp-card-head">
            <h2 className="mobile-mp-card-title">Asset specs</h2>
            <span className="mobile-mp-qr-badge"><QrCode size={14} aria-hidden="true" /> QR Registered</span>
          </header>
          {editing ? null : (
            <dl className="mobile-mp-specs">
              <div><dt>Machine ID</dt><dd className="mobile-mp-mono">{machine.externalId ?? "Not recorded"}</dd></div>
              <div><dt>Category</dt><dd>{categoryLabel}</dd></div>
              <div><dt>Manufacturer</dt><dd>{machine.manufacturer ?? "Not recorded"}</dd></div>
              <div><dt>Model number</dt><dd className="mobile-mp-mono">{machine.model ?? "Not recorded"}</dd></div>
              <div><dt>Serial number</dt><dd className="mobile-mp-mono">{machine.serialNumber ?? "Not recorded"}</dd></div>
              <div><dt>Plant location</dt><dd>{locationSummary}</dd></div>
              <div><dt>Installation date</dt><dd className="mobile-mp-mono">{formatDate(meta["installedAt"] ?? machine.createdAt)}</dd></div>
              <div><dt>Criticality</dt><dd className="mobile-mp-mono">{machine.criticality ?? "—"} / 5</dd></div>
            </dl>
          )}
          {canArchive && !machine.archivedAt ? (
            <Button variant="danger" size="sm" leadingIcon={<Archive size={14} aria-hidden="true" />} onClick={() => void archiveMachine()}>Archive</Button>
          ) : null}
        </div>

        {canManageQr ? <MachineQrPanel machine={machine} /> : (
          <div className="mobile-mp-card">
            <h2 className="mobile-mp-card-title">QR identification</h2>
            <p className="mobile-mp-muted">This machine has a registered FERON QR label. Scan the label on the machine to open this profile, or ask an administrator for a replacement label.</p>
          </div>
        )}

        <MachineChatModal machine={machine} thread={chatThread ?? "ASSISTANT"} open={chatThread !== null} onClose={() => setChatThread(null)} />
      </div>
    );
  }

  return (
    <ResponsiveContainer size="wide">
      <header className="mp-head">
        <div className="mp-head__main">
          <p className="mp-head__crumbs">
            <Link className="mp-back" to="/machines">
              <ArrowLeft size={14} aria-hidden="true" /> All machines
            </Link>
            <span aria-hidden="true">/</span>
            <span>Machine digital profile · {categoryLabel}</span>
          </p>
          <div className="mp-head__title-row">
            <h1 className="mp-head__title">{machine.name}</h1>
            <span className={`mp-badge mp-badge--${machine.archivedAt ? "neutral" : "success"}`} role="status">
              {machine.archivedAt ? "Archived" : "Active"}
            </span>
          </div>
          <p className="mp-head__meta">
            <span className="mp-head__meta-location">
              <MapPin size={15} aria-hidden="true" /> {locationSummary}
            </span>
            <span aria-hidden="true">·</span>
            <span className="mp-mono">{machine.model ?? machine.externalId ?? "Model not recorded"}</span>
            <span aria-hidden="true">·</span>
            <span className="mp-mono">Criticality {machine.criticality ?? "—"}/5</span>
          </p>
        </div>
        <div className="mp-head__actions">
          <Link className="btn btn--secondary" to="/scan">
            <ScanLine size={16} aria-hidden="true" /> Scan another
          </Link>
          {canManageDetails ? (
            <Button variant="secondary" leadingIcon={<Wrench size={16} aria-hidden="true" />} onClick={startEditing}>
              Edit details
            </Button>
          ) : null}
          {canDiagnose ? (
            <Link className="btn btn--primary" to={diagnosticsLink}>
              <Activity size={16} aria-hidden="true" /> Run diagnostic
            </Link>
          ) : null}
        </div>
      </header>

      {feedback ? <p className="workspace-success" role="status">{feedback}</p> : null}
      {error ? <p className="workspace-error" role="alert">{error}</p> : null}

      <div className="mp-grid">
        <div className="mp-main">
          <section className="mp-card" aria-labelledby="health-heading">
            <div className="mp-card__head">
              <div>
                <div className="mp-card__title-line">
                  <h2 id="health-heading" className="mp-card__title">Health &amp; diagnostics</h2>
                  <span className="mp-badge mp-badge--warning" role="status">Advisory</span>
                </div>
                <p className="mp-card__sub">Model output is advisory. A predicted fault class is not a confirmed mechanical failure.</p>
              </div>
              {canDiagnose ? (
                <Link className="btn btn--secondary btn--sm" to={diagnosticsLink}>Run new diagnostic</Link>
              ) : null}
            </div>

            {historyQuery.isPending ? (
              <LoadingIndicator label="Loading diagnostics" />
            ) : historyQuery.isError ? (
              <ErrorState
                title="Diagnostics unavailable"
                description="Machine history could not be loaded."
                action={<Button variant="secondary" onClick={() => void historyQuery.refetch()}>Retry</Button>}
              />
            ) : latest ? (
              <>
                <div className="mp-stats">
                  <div className="mp-stat">
                    <span className="mp-stat__label">Latest model class</span>
                    <span className="mp-stat__value mp-stat__value--warning">{prettyFault(latest.faultClass)}</span>
                    <span className="mp-stat__note">{formatDateTime(latest.createdAt)}</span>
                  </div>
                  <div className="mp-stat">
                    <span className="mp-stat__label">Model confidence</span>
                    <span className="mp-stat__value">{confidenceLabel(latest.confidence)}</span>
                    <span className="mp-stat__note">{latest.status.toLowerCase()} run</span>
                  </div>
                  <div className="mp-stat">
                    <span className="mp-stat__label">Model version</span>
                    <span className="mp-stat__value mp-mono">{modelVersionOf(latest.result) ?? "Not recorded"}</span>
                    <span className="mp-stat__note">5-class vibration classifier</span>
                  </div>
                </div>

                {scores.length ? (
                  <div className="mp-scores">
                    <div className="mp-scores__head">
                      <span>Class score breakdown</span>
                      <span>Sum: {percent(scoreTotal)}</span>
                    </div>
                    {scores.map((item, index) => (
                      <div className={index === 0 ? "mp-score mp-score--top" : "mp-score"} key={item.fault}>
                        <span className="mp-score__label">{prettyFault(item.fault)}</span>
                        <span className="mp-score__track">
                          <span className="mp-score__fill" style={{ width: `${Math.max(1, Math.round(item.score * 100))}%` }} />
                        </span>
                        <span className="mp-score__value">{percent(item.score)}</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                <p className="mp-note"><Info size={15} aria-hidden="true" /> {CONFIDENCE_NOTE}</p>
              </>
            ) : (
              <EmptyState
                title="No diagnostic on record"
                description="Run a vibration diagnostic to record the first model result for this machine."
                icon={<Gauge size={30} aria-hidden="true" />}
                action={canDiagnose ? <Link className="btn btn--primary" to={diagnosticsLink}>Run diagnostic</Link> : undefined}
              />
            )}
          </section>

          <section className="mp-card" aria-labelledby="records-heading">
            <div className="mp-card__head">
              <h2 id="records-heading" className="mp-card__title">Recorded activity</h2>
              <div className="mp-records__tabs">
                <MechTabs
                  label="Machine record categories"
                  value={historyTab}
                  onChange={setHistoryTab}
                  items={[
                    { key: "diagnostics", label: "Diagnostics", count: diagnostics.length },
                    { key: "maintenance", label: "Maintenance", count: history?.maintenanceCases.length ?? 0 },
                    { key: "investigations", label: "Investigations", count: history?.investigations.length ?? 0 },
                    { key: "documents", label: "Documents", count: history?.documents.length ?? 0 },
                  ]}
                />
              </div>
            </div>

            {historyQuery.isPending ? (
              <LoadingIndicator label="Loading machine history" />
            ) : historyQuery.isError ? (
              <ErrorState
                title="History unavailable"
                description="Machine records could not be loaded."
                action={<Button variant="secondary" onClick={() => void historyQuery.refetch()}>Retry</Button>}
              />
            ) : null}

            {historyTab === "diagnostics" ? (
              diagnostics.length ? (
                <div className="mp-records__list">
                  {diagnostics.map((item, index) => (
                    <div className="mp-record" key={item.id}>
                      <div className="mp-record__body">
                        <span className="mp-record__title-row">
                          {prettyFault(item.faultClass)}
                          {index === 0 ? <span className="mp-badge mp-badge--warning">Latest</span> : null}
                        </span>
                        <span className="mp-record__meta">
                          {formatDateTime(item.createdAt)} · {modelVersionOf(item.result) ?? "model version not recorded"}
                        </span>
                      </div>
                      <div className="mp-record__side">
                        <span className="mp-record__score">{confidenceLabel(item.confidence)}</span>
                        <Link className="mp-record__action" to={diagnosticsLink}>Inspect run</Link>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No diagnostic history"
                  description="Completed and queued diagnostics for this machine appear here."
                  icon={<MonitorPlay size={30} aria-hidden="true" />}
                  action={canDiagnose ? <Link className="btn btn--secondary" to={diagnosticsLink}>Run diagnostic</Link> : undefined}
                />
              )
            ) : null}

            {historyTab === "maintenance" ? (
              history?.maintenanceCases.length ? (
                <div className="mp-records__list">
                  {history.maintenanceCases.map((item) => (
                    <div className="mp-record" key={item.id}>
                      <div className="mp-record__body">
                        <span className="mp-record__title-row">
                          {item.title}
                          <span className={`mp-badge mp-badge--${STATUS_TONE[item.status] ?? "neutral"}`}>{item.status}</span>
                        </span>
                        <span className="mp-record__meta">
                          {formatDate(item.occurredAt ?? item.createdAt)} · {item.severity ?? "Severity not recorded"}
                        </span>
                        {item.symptoms ? <span className="mp-record__note">Symptoms: {item.symptoms}</span> : null}
                        {item.resolution ? <span className="mp-record__note">Resolution: {item.resolution}</span> : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No maintenance cases logged"
                  description="Maintenance cases and reported problems for this machine appear here."
                  icon={<ClipboardList size={30} aria-hidden="true" />}
                  action={canWrite ? <Button variant="secondary" onClick={() => setReportOpen(true)}>Report a problem</Button> : undefined}
                />
              )
            ) : null}

            {historyTab === "investigations" ? (
              history?.investigations.length ? (
                <div className="mp-records__list">
                  {history.investigations.map((item) => (
                    <div className="mp-record" key={item.id}>
                      <div className="mp-record__body">
                        <span className="mp-record__title-row">
                          {item.title}
                          <span className={`mp-badge mp-badge--${STATUS_TONE[item.status] ?? "neutral"}`}>{item.status}</span>
                        </span>
                        <span className="mp-record__meta">{formatDateTime(item.createdAt)}</span>
                        <span className="mp-record__note">{item.summary ?? "No summary recorded"}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No investigations yet"
                  description="Start an AI-assisted root-cause investigation with this machine pre-selected."
                  icon={<ClipboardPlus size={30} aria-hidden="true" />}
                  action={canInvestigate ? <Button variant="secondary" onClick={() => setChatThread("INVESTIGATION")}>Start new investigation</Button> : undefined}
                />
              )
            ) : null}

            {historyTab === "documents" ? (
              history?.documents.length ? (
                <div className="mp-records__list">
                  {history.documents.map((document) => (
                    <div className="mp-record" key={document.id}>
                      <div className="mp-record__body">
                        <span className="mp-record__title-row">{document.title}</span>
                        <span className="mp-record__meta">
                          {document.documentType} · v{document.version} · {document.ingestionStatus}
                        </span>
                      </div>
                      <div className="mp-record__side">
                        <Link className="mp-record__action" to={knowledgeLink}>Open</Link>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No technical documents linked"
                  description="Link the OEM manual, balancing procedure or bearing specification from the knowledge base."
                  icon={<BookOpen size={30} aria-hidden="true" />}
                  action={<Link className="btn btn--secondary" to={knowledgeLink}>Open knowledge base</Link>}
                />
              )
            ) : null}
          </section>

          <section className="mp-card" aria-labelledby="specs-heading">
            <div className="mp-card__head">
              <div>
                <h2 id="specs-heading" className="mp-card__title">Asset specifications</h2>
                <p className="mp-card__sub">Latest registered identity. Changes are audited against your role.</p>
              </div>
              {canArchive && !machine.archivedAt ? (
                <Button variant="danger" size="sm" leadingIcon={<Archive size={14} aria-hidden="true" />} onClick={() => void archiveMachine()}>
                  Archive
                </Button>
              ) : null}
            </div>

            {editing ? (
              <form className="stack" onSubmit={(event) => void saveMachine(event)}>
                <MachineFormFields value={form} onChange={setForm} />
                <div className="row">
                  <Button type="submit" loading={saving}>Save changes</Button>
                  <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
                </div>
              </form>
            ) : (
              <dl className="mp-specs">
                <div><dt>Machine ID</dt><dd className="mp-mono">{machine.externalId ?? "Not recorded"}</dd></div>
                <div><dt>Category</dt><dd>{categoryLabel}</dd></div>
                <div><dt>Manufacturer</dt><dd>{machine.manufacturer ?? "Not recorded"}</dd></div>
                <div><dt>Model number</dt><dd className="mp-mono">{machine.model ?? "Not recorded"}</dd></div>
                <div><dt>Serial number</dt><dd className="mp-mono">{machine.serialNumber ?? "Not recorded"}</dd></div>
                <div><dt>Plant location</dt><dd>{locationSummary}</dd></div>
                <div><dt>Installation date</dt><dd className="mp-mono">{formatDate(meta["installedAt"] ?? machine.createdAt)}</dd></div>
                <div><dt>Criticality</dt><dd className="mp-mono">{machine.criticality ?? "—"} / 5</dd></div>
              </dl>
            )}
          </section>
        </div>

        <aside className="mp-rail">
          <section className="mp-card" aria-labelledby="actions-heading">
            <div className="mp-card__head">
              <div>
                <h2 id="actions-heading" className="mp-card__title">Field actions</h2>
                <p className="mp-card__sub">
                  Actions below automatically link Machine ID <span className="mp-mono">{machine.externalId ?? machine.name}</span>.
                </p>
              </div>
            </div>
            <div className="mp-actions">
              {canInvestigate ? (
                <button type="button" className="mp-action mp-action--accent" onClick={() => setChatThread("INVESTIGATION")}>
                  <span className="mp-action__label"><Activity size={16} aria-hidden="true" /> Start new investigation</span>
                  <ArrowRight size={15} className="mp-action__end" aria-hidden="true" />
                </button>
              ) : null}
              {canInvestigate ? (
                <button type="button" className="mp-action" onClick={() => setChatThread("ASSISTANT")}>
                  <span className="mp-action__label">
                    <MessageSquareText size={16} className="mp-action__icon--accent" aria-hidden="true" /> Ask FERON assistant
                  </span>
                  <ChevronRight size={15} className="mp-action__end" aria-hidden="true" />
                </button>
              ) : null}
              {canWrite ? (
                <button type="button" className="mp-action" onClick={() => setReportOpen((open) => !open)}>
                  <span className="mp-action__label">
                    <AlertTriangle size={16} className="mp-action__icon--warning" aria-hidden="true" /> Report a problem
                  </span>
                  <ChevronRight size={15} className="mp-action__end" aria-hidden="true" />
                </button>
              ) : null}
              <Link className="mp-action" to={knowledgeLink}>
                <span className="mp-action__label">
                  <BookOpen size={16} className="mp-action__icon--accent" aria-hidden="true" /> Open knowledge base
                </span>
                <ArrowRight size={15} className="mp-action__end" aria-hidden="true" />
              </Link>
            </div>
            {canWrite ? (
              <ProblemReportForm
                machine={machine}
                open={reportOpen}
                onClose={() => setReportOpen(false)}
                onSaved={() => setFeedback("Problem report saved to maintenance history.")}
              />
            ) : (
              <p className="workspace-muted">Your role can view machine records but not report problems. Contact a maintenance engineer or administrator.</p>
            )}
          </section>

          {canManageQr ? (
            <MachineQrPanel machine={machine} />
          ) : (
            <section className="mp-card" aria-labelledby="qr-heading">
              <div className="mp-card__head">
                <div>
                  <h2 id="qr-heading" className="mp-card__title">QR identification</h2>
                  <p className="mp-card__sub">Opaque FERON identity tag. Always resolves to the live machine profile.</p>
                </div>
              </div>
              <p className="workspace-muted">
                This machine has a registered FERON QR label. Scan the label on the machine to open this profile, or ask an administrator for a replacement label.
              </p>
            </section>
          )}
        </aside>
      </div>

      <MachineChatModal
        machine={machine}
        thread={chatThread ?? "ASSISTANT"}
        open={chatThread !== null}
        onClose={() => setChatThread(null)}
      />
    </ResponsiveContainer>
  );
}
