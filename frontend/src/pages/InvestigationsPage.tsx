import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BrainCircuit, CheckCircle2, FileCheck2, FileSearch, MessageSquareText, Sparkles } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { z } from "zod";
import { useAuth } from "../auth/AuthProvider";
import { InvestigationReport } from "../components/engineer/EngineerPanels";
import { MechHeader, MechPanel } from "../components/engineer/Mech";
import { Badge, Button, Card, EmptyState, ErrorState, Input, LoadingIndicator, PageHeader, ResponsiveContainer, Select } from "../components/ui";
import { ApiClientError, apiGet, apiMutate } from "../lib/api";
import { OUTCOMES, buildReport, confidenceLabel, prettyFault } from "../lib/engineer";
import { DiagnosticSchema, InvestigationSchema, MachineSchema, ReportSchema, getData } from "../lib/workspace";

const MachineListSchema = z.object({ items: z.array(MachineSchema) });
const DiagnosticListSchema = z.array(DiagnosticSchema);
const InvestigationListSchema = z.object({ items: z.array(InvestigationSchema) });
const ReportResponseSchema = z.object({ success: z.literal(true), data: ReportSchema }).passthrough();
const RunResultSchema = z.object({
  investigationId: z.string(),
  summary: z.string(),
  predictedFault: z.string().nullable(),
  rootCauseHypotheses: z.array(z.object({ finding: z.string(), evidenceIds: z.array(z.string()), uncertainty: z.string() })),
  missingInformation: z.array(z.string()),
  suggestedInspections: z.array(z.object({ finding: z.string(), evidenceIds: z.array(z.string()) })),
  sourceCitations: z.array(z.object({ evidenceId: z.string(), sourceType: z.string(), citation: z.record(z.unknown()) })),
  evidence: z.array(z.object({ evidenceId: z.string(), sourceType: z.string(), content: z.string(), citation: z.record(z.unknown()) })),
  limitations: z.array(z.string()),
  abstained: z.boolean(),
  requiresHumanApproval: z.literal(true),
});
const InvestigationResponseSchema = z.object({ success: z.literal(true), data: InvestigationSchema }).passthrough();
const RunResponseSchema = z.object({ success: z.literal(true), data: RunResultSchema }).passthrough();
const FeedbackResponseSchema = z.object({ success: z.literal(true), data: InvestigationSchema }).passthrough();

export function InvestigationsPage() {
  const { activeOrganization, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canCreate = hasPermission("investigations:create");
  const canUpdate = hasPermission("investigations:update");
  const canApprove = hasPermission("investigations:approve");
  const machinesQuery = useQuery({
    queryKey: ["workspace", "machines", activeOrganization?.organizationId],
    queryFn: ({ signal }) => getData("/machines?page=1&pageSize=100", MachineListSchema, signal),
  });
  const investigationsQuery = useQuery({
    queryKey: ["workspace", "investigations", activeOrganization?.organizationId],
    queryFn: ({ signal }) => getData("/investigations?page=1&pageSize=100", InvestigationListSchema, signal),
  });
  const diagnosticsQuery = useQuery({
    queryKey: ["workspace", "diagnostics", activeOrganization?.organizationId],
    queryFn: ({ signal }) => getData("/diagnostics", DiagnosticListSchema, signal),
  });
  const [searchParams] = useSearchParams();
  const [machineId, setMachineId] = useState(() => searchParams.get("machine") ?? "");
  const [question, setQuestion] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [reportInput, setReportInput] = useState({ inspection: "", confirmed: "", action: "", outcome: OUTCOMES[0] as string });
  const [result, setResult] = useState<z.infer<typeof RunResultSchema> | null>(null);
  const machineOptions = useMemo(() => machinesQuery.data?.items.map((machine) => ({ value: machine.id, label: machine.name })) ?? [], [machinesQuery.data?.items]);

  async function runInvestigation(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setResult(null);
    if (!machineId || question.trim().length < 3) {
      setError("Choose a machine and enter a question with at least three characters.");
      return;
    }
    setRunning(true);
    try {
      const created = await apiMutate("POST", "/investigations", {
        schema: InvestigationResponseSchema,
        body: { machineId, title: question.trim().slice(0, 240) },
      });
      setSelectedId(created.data.id);
      const response = await apiMutate("POST", `/investigations/${created.data.id}/investigate`, {
        schema: RunResponseSchema,
        body: { query: question.trim() },
        timeoutMs: 120_000,
      });
      setResult(response.data);
      setNotice("Investigation completed. Findings require qualified engineer review.");
      await queryClient.invalidateQueries({ queryKey: ["workspace", "investigations"] });
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "The investigation could not be completed.");
    } finally {
      setRunning(false);
    }
  }

  async function loadInvestigation(id: string) {
    setSelectedId(id);
    setResult(null);
    setError(null);
    if (!id) return;
    try {
      const response = await apiGet(`/investigations/${id}`, {
        schema: z.object({ success: z.literal(true), data: InvestigationSchema }).passthrough(),
      });
      const parsed = RunResultSchema.safeParse(response.data.result);
      if (parsed.success) setResult(parsed.data);
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "Investigation details could not be loaded.");
    }
  }

  async function submitFeedback(event: FormEvent) {
    event.preventDefault();
    if (!selectedId || !feedback.trim()) return;
    setError(null);
    try {
      await apiMutate("POST", `/investigations/${selectedId}/feedback`, {
        schema: FeedbackResponseSchema,
        body: { feedback: feedback.trim() },
      });
      setNotice("Engineer feedback saved.");
      setFeedback("");
      await queryClient.invalidateQueries({ queryKey: ["workspace", "investigations"] });
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "Feedback could not be saved.");
    }
  }

  async function approveInvestigation() {
    if (!selectedId) return;
    setError(null);
    try {
      await apiMutate("PATCH", `/investigations/${selectedId}/approve`, { schema: InvestigationResponseSchema });
      setNotice("Investigation approved by an engineer.");
      await queryClient.invalidateQueries({ queryKey: ["workspace", "investigations"] });
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "Investigation approval failed.");
    }
  }

  const selectedInvestigation = investigationsQuery.data?.items.find((item) => item.id === selectedId);
  const reportMachineId = selectedInvestigation?.machineId ?? machineId;
  const reportMachine = machinesQuery.data?.items.find((item) => item.id === reportMachineId);
  const latestDiagnostic = diagnosticsQuery.data?.find((item) => item.machineId === reportMachineId && item.status === "COMPLETED");
  const canSaveReport = hasPermission("reports:create");
  const reportFields = buildReport({
    machine: reportMachine?.name ?? "Machine not selected",
    prediction: prettyFault(result?.predictedFault ?? latestDiagnostic?.faultClass),
    confidence: latestDiagnostic ? `${confidenceLabel(latestDiagnostic.confidence)} model confidence` : "Not scored",
    evidence: result ? `${result.evidence.length} cited passages · ${result.sourceCitations.length} citations` : "No evidence retrieved",
    hypotheses: result?.rootCauseHypotheses.length
      ? result.rootCauseHypotheses.map((item) => item.finding).join("; ")
      : "No supported hypothesis",
    inspection: reportInput.inspection,
    confirmed: reportInput.confirmed,
    action: reportInput.action,
    outcome: reportInput.outcome,
  });

  async function saveReport(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) return;
    setError(null);
    setNotice(null);
    setSavingReport(true);
    try {
      await apiMutate("POST", "/reports", {
        schema: ReportResponseSchema,
        body: {
          name: `Investigation report — ${reportFields.machine} — ${new Date().toLocaleDateString()}`,
          reportType: "INVESTIGATION_REPORT",
          payload: {
            investigationId: selectedId,
            machineId: reportMachineId,
            machine: reportFields.machine,
            mlPrediction: reportFields.prediction,
            modelConfidence: reportFields.confidence,
            supportingEvidence: reportFields.evidence,
            aiHypotheses: reportFields.hypotheses,
            inspectionPerformed: reportFields.inspection,
            confirmedFault: reportFields.confirmed,
            correctiveAction: reportFields.action,
            outcome: reportFields.outcome,
          },
        },
      });
      setNotice("Investigation report saved. Prediction, hypothesis and confirmed fault stay in separate fields.");
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "The investigation report could not be saved.");
    } finally {
      setSavingReport(false);
    }
  }

  return (
    <ResponsiveContainer size="wide">
      <MechHeader
        eyebrow="Evidence-led reasoning"
        meta="Ranked hypotheses · engineer review required"
        title="AI investigation"
        description="Synthesize diagnostic readings, repair history and manuals into ranked hypotheses for engineer review."
      />
      <div className="mech-board">
        {notice ? <p className="workspace-success" role="status">{notice}</p> : null}
        {error ? <p className="workspace-error" role="alert">{error}</p> : null}
        <div className="mech-split mech-split--even">
          <MechPanel title="Start an investigation" subtitle="Describe the symptom and the operating context." actions={<Sparkles size={18} aria-hidden="true" />}>
            {canCreate ? (
              <form className="stack" onSubmit={(event) => void runInvestigation(event)}>
                {machinesQuery.isPending ? <LoadingIndicator label="Loading machines" /> : machinesQuery.isError ? <ErrorState title="Machine list unavailable" description="Retry to load machines." action={<Button variant="secondary" onClick={() => void machinesQuery.refetch()}>Retry</Button>} /> : <>
                  <Select label="Machine" placeholder="Select a machine" value={machineId} options={machineOptions} onChange={(event) => setMachineId(event.target.value)} />
                  <label className="field"><span className="field__label">Maintenance question</span><textarea className="control workspace-textarea" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Describe the symptom, operating context, and what you need to understand…" rows={5} minLength={3} maxLength={4000} required /></label>
                  <p className="workspace-muted">The investigation includes available diagnostic, maintenance, and machine history. Retrieved documents are treated as untrusted evidence, not instructions.</p>
                  <div className="mech-subhead">
                    <span className="mech-eyebrow">Sample investigation prompts</span>
                    <div className="eng-prompts">
                      {[
                        "What is the likely root cause of the recent vibration fault?",
                        "Which actions worked for similar bearing faults?",
                        "Is there evidence of lubrication degradation?",
                        "What information is missing to confirm the fault?",
                      ].map((q) => (
                        <Button key={q} size="sm" variant="secondary" onClick={() => setQuestion(q)}>{q}</Button>
                      ))}
                    </div>
                  </div>
                  <Button type="submit" loading={running} disabled={!machineId || question.trim().length < 3} leadingIcon={<BrainCircuit size={16} aria-hidden="true" />}>{running ? "Retrieving evidence and analyzing…" : "Run investigation"}</Button>
                  {running ? <div className="workspace-progress" role="status"><span className="workspace-progress__track"><span /></span><span>Reviewing available organization evidence. This may take a minute.</span></div> : null}
                </>}
              </form>
            ) : <EmptyState title="Investigation permission required" description="Your role cannot start an investigation." />}
          </MechPanel>
          <MechPanel title="Investigation history" subtitle={`${investigationsQuery.data?.items.length ?? 0} records`} actions={<FileSearch size={18} aria-hidden="true" />}>
            {investigationsQuery.isPending ? <LoadingIndicator label="Loading investigations" /> : investigationsQuery.isError ? <ErrorState title="History unavailable" description="Try again to load investigation history." action={<Button variant="secondary" onClick={() => void investigationsQuery.refetch()}>Retry</Button>} /> : investigationsQuery.data?.items.length ? (
              <div className="mech-rows mech-investigation-history">{investigationsQuery.data.items.map((item) => <button type="button" className={`mech-row${selectedId === item.id ? " is-active" : ""}`} key={item.id} onClick={() => void loadInvestigation(item.id)}><span><span className="mech-row__title">{item.title}</span><span className="mech-row__meta">{machinesQuery.data?.items.find((machine) => machine.id === item.machineId)?.name ?? "Machine"} · {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : "Updated time unavailable"}</span></span><Badge tone={item.status === "APPROVED" ? "success" : item.status === "CLOSED" ? "neutral" : "warning"}>{item.status.replaceAll("_", " ")}</Badge></button>)}</div>
            ) : <EmptyState title="No investigations yet" description="Start an investigation to compare machine evidence with available technical knowledge." />}
          </MechPanel>
        </div>
        {result ? (
          <div className="stack">
            <Card title="Investigation findings" headerAction={<Badge tone={result.abstained ? "warning" : "info"}>{result.abstained ? "Insufficient evidence" : "Engineer review required"}</Badge>}>
              <div className="stack">
                <div className="workspace-result-head"><span className="workspace-result-label">Summary</span><p>{result.summary}</p>{result.predictedFault ? <Badge tone="warning">{result.predictedFault.replaceAll("_", " ")}</Badge> : null}</div>
                {result.limitations.length ? <div className="workspace-callout"><strong>Limitations</strong><ul>{result.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null}
              </div>
            </Card>
            <div className="grid grid--2">
              <Card title="Root-cause hypotheses" className="eng-fill">
                {result.rootCauseHypotheses.length ? <ul className="workspace-bullet-list">{result.rootCauseHypotheses.map((item, index) => <li key={index}><strong>{item.finding}</strong><span>Uncertainty: {item.uncertainty}</span><small>Evidence: {item.evidenceIds.join(", ") || "No linked evidence"}</small></li>)}</ul> : <EmptyState title="No supported hypotheses" description="The investigation did not find evidence strong enough to support a root-cause hypothesis." />}
              </Card>
              <Card title="Recommended inspections" className="eng-fill">
                {result.suggestedInspections.length ? <ul className="workspace-bullet-list">{result.suggestedInspections.map((item, index) => <li key={index}><strong>{item.finding}</strong><small>Evidence: {item.evidenceIds.join(", ") || "No linked evidence"}</small></li>)}</ul> : <EmptyState title="No inspections suggested" description="Review the available evidence and decide on an appropriate next step." />}
              </Card>
              <Card title="Missing information" className="eng-fill">
                {result.missingInformation.length ? <ul className="workspace-bullet-list">{result.missingInformation.map((item, index) => <li key={index}><span>{item}</span></li>)}</ul> : <EmptyState title="No missing information identified" description="The system did not identify specific evidence gaps." />}
              </Card>
              <Card title="Retrieved evidence & citations" className="eng-fill eng-wide">
                {result.evidence.length ? <ul className="workspace-bullet-list">{result.evidence.map((item) => <li key={item.evidenceId}><strong><Badge tone="info">{item.sourceType}</Badge> {item.evidenceId}</strong><span>{item.content}</span><small>{JSON.stringify(item.citation)}</small></li>)}</ul> : <EmptyState title="No evidence retrieved" description="No supporting source content was returned for this question." />}
              </Card>
            </div>
            {selectedId && canUpdate ? <Card title="Engineer review" headerAction={<MessageSquareText size={18} aria-hidden="true" />}>
              <div className="stack">
                {selectedInvestigation?.engineerFeedback ? <p className="workspace-callout">{selectedInvestigation.engineerFeedback}</p> : null}
                <form className="stack" onSubmit={(event) => void submitFeedback(event)}>
                  <Input label="Feedback or review notes" value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="Record verified findings, corrections, or follow-up…" required />
                  <div className="row"><Button type="submit" variant="secondary" leadingIcon={<MessageSquareText size={15} aria-hidden="true" />}>Save feedback</Button>{selectedInvestigation?.status === "AWAITING_REVIEW" && canApprove ? <Button type="button" leadingIcon={<CheckCircle2 size={15} aria-hidden="true" />} onClick={() => void approveInvestigation()}>Approve findings</Button> : null}</div>
                </form>
              </div>
            </Card> : null}
            {selectedId && result ? (
              <Card title="Investigation report" headerAction={<Badge tone="neutral">Engineer record</Badge>}>
                <div className="eng-split">
                  <form className="stack" onSubmit={(event) => void saveReport(event)}>
                    <label className="field">
                      <span className="field__label">Inspection performed</span>
                      <textarea className="control workspace-textarea" value={reportInput.inspection} onChange={(event) => setReportInput((value) => ({ ...value, inspection: event.target.value }))} rows={3} maxLength={8000} placeholder="What you checked, measured and isolated on the machine." />
                    </label>
                    <Input label="Confirmed fault" value={reportInput.confirmed} onChange={(event) => setReportInput((value) => ({ ...value, confirmed: event.target.value }))} placeholder="Your final finding after the inspection" />
                    <label className="field">
                      <span className="field__label">Corrective action</span>
                      <textarea className="control workspace-textarea" value={reportInput.action} onChange={(event) => setReportInput((value) => ({ ...value, action: event.target.value }))} rows={3} maxLength={8000} placeholder="Parts replaced, alignment, lubrication or rework." />
                    </label>
                    <Select label="Outcome" value={reportInput.outcome} options={OUTCOMES.map((value) => ({ value, label: value }))} onChange={(event) => setReportInput((value) => ({ ...value, outcome: event.target.value }))} hint="Resolved, monitoring, or unresolved." />
                    <Button type="submit" loading={savingReport} disabled={!canSaveReport} leadingIcon={<FileCheck2 size={16} aria-hidden="true" />}>Save investigation report</Button>
                    <p className="workspace-footnote">The model class, the assistant hypothesis and your confirmed fault are saved as separate fields. Saved reports join the organization knowledge base for future investigations.</p>
                  </form>
                  <div className="stack">
                    <h3 className="workspace-subtitle">Report preview</h3>
                    <InvestigationReport report={reportFields} />
                  </div>
                </div>
              </Card>
            ) : null}
          </div>
        ) : selectedId ? <Card><EmptyState title="No generated result available" description="Select a new investigation or run it again if the previous attempt did not finish." /></Card> : null}
      </div>
    </ResponsiveContainer>
  );
}
