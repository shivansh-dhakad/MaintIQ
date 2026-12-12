import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileCheck2, Paperclip } from "lucide-react";
import { useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { useAuth } from "../auth/AuthProvider";
import { useIsMobile } from "../lib/useIsMobile";
import { MechHeader, MechPanel, MechTabs, MechTiles } from "../components/engineer/Mech";
import { Badge, Button, EmptyState, ErrorState, Input, ResponsiveContainer, Select, Skeleton } from "../components/ui";
import { assetProfile } from "../lib/admin";
import { ApiClientError, apiMutate } from "../lib/api";
import { INSPECTION_CHECKS, OUTCOMES, buildPriority, confidenceLabel, prettyFault, workingMachines } from "../lib/engineer";
import { CaseSchema, DiagnosticSchema, MachineSchema, getData } from "../lib/workspace";

const MachineListSchema = z.object({ items: z.array(MachineSchema) });
const CaseListSchema = z.array(CaseSchema);
const DiagnosticListSchema = z.array(DiagnosticSchema);
const CaseResponseSchema = z.object({ success: z.literal(true), data: CaseSchema }).passthrough();

type Draft = { observations: string; parts: string; labor: string; repair: string; attachments: string[]; outcome: string };
const emptyDraft: Draft = { observations: "", parts: "", labor: "", repair: "", attachments: [], outcome: OUTCOMES[0] };

const OUTCOME_HINT = "Completion is saved as resolved work. An approver reviews the record in maintenance history.";

export function WorkOrdersPage() {
  const { activeOrganization, user, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const canWrite = hasPermission("machines:write");
  const orgId = activeOrganization?.organizationId;

  const machinesQuery = useQuery({
    queryKey: ["workspace", "machines", orgId],
    queryFn: ({ signal }) => getData("/machines?page=1&pageSize=100", MachineListSchema, signal),
  });
  const casesQuery = useQuery({
    queryKey: ["workspace", "cases", orgId],
    queryFn: ({ signal }) => getData("/maintenance-cases", CaseListSchema, signal),
  });
  const diagnosticsQuery = useQuery({
    queryKey: ["workspace", "diagnostics", orgId],
    queryFn: ({ signal }) => getData("/diagnostics", DiagnosticListSchema, signal),
  });

  const [selectedId, setSelectedId] = useState(() => searchParams.get("order") ?? "");
  const [tab, setTab] = useState("overview");
  const [checked, setChecked] = useState<number[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isMobile = useIsMobile();

  const scope = useMemo(() => workingMachines(machinesQuery.data?.items ?? [], user?.id), [machinesQuery.data?.items, user?.id]);
  const machineIds = useMemo(() => new Set(scope.machines.map((machine) => machine.id)), [scope.machines]);
  const scopedCases = useMemo(
    () => (casesQuery.data ?? []).filter((item) => machineIds.has(item.machineId)),
    [casesQuery.data, machineIds],
  );
  const scopedDiagnostics = useMemo(
    () => (diagnosticsQuery.data ?? []).filter((item) => machineIds.has(item.machineId)),
    [diagnosticsQuery.data, machineIds],
  );
  const priority = useMemo(
    () => buildPriority({ machines: scope.machines, diagnostics: scopedDiagnostics, cases: scopedCases, investigations: [] }),
    [scope.machines, scopedDiagnostics, scopedCases],
  );

  const openOrders = priority.openOrders;
  const currentId = openOrders.some((item) => item.id === `wo-${selectedId}`) ? selectedId : openOrders[0]?.id.replace("wo-", "") ?? "";
  const currentCase = scopedCases.find((item) => item.id === currentId);
  const machine = scope.machines.find((item) => item.id === currentCase?.machineId);
  const machineProfile = machine ? assetProfile(machine) : null;
  const latestDiagnostic = scopedDiagnostics.find((item) => item.machineId === machine?.id && item.status === "COMPLETED");
  const completed = scopedCases.filter((item) => item.status !== "OPEN").slice(0, 4);
  const currentOrder = openOrders.find((item) => item.id === `wo-${currentId}`) ?? null;
  const overdueCount = openOrders.filter((item) => item.badge === "Overdue").length;

  function selectOrder(id: string) {
    setSelectedId(id);
    setTab("overview");
    setChecked([]);
    setDraft(emptyDraft);
    setError(null);
    setNotice(null);
  }

  function toggleCheck(index: number) {
    setChecked((list) => (list.includes(index) ? list.filter((item) => item !== index) : [...list, index]));
  }

  function selectFiles(event: ChangeEvent<HTMLInputElement>) {
    setDraft((value) => ({ ...value, attachments: Array.from(event.target.files ?? []).map((file) => file.name) }));
  }

  async function submitCompletion(event: FormEvent) {
    event.preventDefault();
    if (!currentCase) return;
    if (!draft.observations.trim() || !draft.repair.trim()) {
      setError("Record your observations and the repair work before you submit.");
      return;
    }
    setSaving(true);
    setError(null);
    const record = [
      `Engineer observations: ${draft.observations.trim()}`,
      draft.parts.trim() ? `Spare parts: ${draft.parts.trim()}` : null,
      draft.labor.trim() ? `Labour: ${draft.labor.trim()}` : null,
      `Repair performed: ${draft.repair.trim()}`,
      `Outcome: ${draft.outcome}`,
      draft.attachments.length ? `Supporting files: ${draft.attachments.join(", ")}` : null,
      `Inspection checklist: ${checked.length} of ${INSPECTION_CHECKS.length} steps recorded`,
    ].filter(Boolean).join("\n\n");
    try {
      await apiMutate("PATCH", `/maintenance-cases/${currentCase.id}`, {
        schema: CaseResponseSchema,
        body: { resolution: record, status: "RESOLVED" },
      });
      setNotice("Completion submitted. The findings and repair are now in maintenance history.");
      setDraft(emptyDraft);
      setChecked([]);
      setSelectedId("");
      setTab("overview");
      await queryClient.invalidateQueries({ queryKey: ["workspace", "cases"] });
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "The completion could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const reload = () => void Promise.all([machinesQuery.refetch(), casesQuery.refetch(), diagnosticsQuery.refetch()]);
  const loading = machinesQuery.isPending || casesQuery.isPending;
  const failed = machinesQuery.isError || casesQuery.isError;

  if (isMobile) {
    if (loading) {
      return (
        <div className="mobile-orders">
          <Skeleton height="6rem" />
          <Skeleton height="12rem" />
          <Skeleton height="12rem" />
        </div>
      );
    }
    if (failed) {
      return (
        <div className="mobile-orders">
          <ErrorState title="Work orders unavailable" description="Machines or maintenance cases could not be loaded." action={<Button variant="secondary" onClick={reload}>Retry</Button>} />
        </div>
      );
    }
    return (
      <div className="mobile-orders">
        <header className="mobile-ord-header">
          <span className="mobile-ord-eyebrow">Field execution · {openOrders.length} open · {overdueCount} overdue</span>
          <h1 className="mobile-ord-title">Work orders</h1>
          <p className="mobile-ord-desc">Select an assigned work order to review machine telemetry, complete the safety checklist, and log repairs.</p>
        </header>

        {notice ? <p className="workspace-success" role="status">{notice}</p> : null}
        {error ? <p className="workspace-error" role="alert">{error}</p> : null}

        <div className="mobile-ord-card">
          <div className="mobile-ord-card-head">
            <div>
              <h2 className="mobile-ord-card-title">Open work orders ({openOrders.length})</h2>
              <p className="mobile-ord-card-sub">{scope.assigned ? "Assigned to you." : "Across the machines you can access."}</p>
            </div>
            <Badge tone={overdueCount ? "danger" : "success"}>{overdueCount ? `${overdueCount} overdue` : "On schedule"}</Badge>
          </div>
          {openOrders.length ? (
            <div className="mobile-ord-list mobile-ord-list--scroll">
              {openOrders.map((item) => {
                const id = item.id.replace("wo-", "");
                return (
                  <button key={item.id} type="button" className={`mobile-ord-item${currentId === id ? " mobile-ord-item--active" : ""}`} onClick={() => selectOrder(id)}>
                    <div className="mobile-ord-item-head">
                      <h3 className="mobile-ord-item-title">{item.title}</h3>
                      <Badge tone={item.tone}>{item.badge}</Badge>
                    </div>
                    <p className="mobile-ord-item-meta">{item.detail}</p>
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyState title="No open work orders" description="Orders raised from diagnostics and recorded incidents appear here, ranked by urgency and machine criticality." />
          )}
        </div>

        {currentCase ? (
          <div className="mobile-ord-exec">
            <header className="mobile-ord-exec-head">
              <div>
                <h2 className="mobile-ord-exec-title">{currentCase?.title ?? "Work order"}</h2>
                <p className="mobile-ord-exec-sub">{machine?.name ?? "Machine"} · criticality {machine?.criticality ?? "—"}/5 · {machine?.location ?? machineProfile?.productionLine ?? "Location not recorded"}</p>
              </div>
              {currentOrder ? <Badge tone={currentOrder.tone}>{currentOrder.badge}</Badge> : null}
            </header>

            <div className="mobile-ord-tabs" role="tablist" aria-label="Order sections">
              <button type="button" className={`mobile-ord-tab${tab === "overview" ? " mobile-ord-tab--active" : ""}`} onClick={() => setTab("overview")}>Overview</button>
              <button type="button" className={`mobile-ord-tab${tab === "checklist" ? " mobile-ord-tab--active" : ""}`} onClick={() => setTab("checklist")}>Checklist ({checked.length}/{INSPECTION_CHECKS.length})</button>
              <button type="button" className={`mobile-ord-tab${tab === "record" ? " mobile-ord-tab--active" : ""}`} onClick={() => setTab("record")}>Complete</button>
            </div>

            {tab === "overview" ? (
              <div className="mobile-ord-panel">
                <p className="mobile-ord-text">{currentCase.description ?? "No issue description was recorded on this order."}</p>
                {latestDiagnostic ? (
                  <p className="mobile-ord-note">Machine {machine?.name ?? ""} reported <strong>{prettyFault(latestDiagnostic.faultClass)}</strong> at {confidenceLabel(latestDiagnostic.confidence)} model confidence. Latest model class: {prettyFault(latestDiagnostic.faultClass)} (classifier score, not a confirmed fault).</p>
                ) : (
                  <p className="mobile-ord-muted">No completed diagnostic is on record for this machine. Use diagnostics before you decide on a repair.</p>
                )}
                <div className="mobile-ord-grid">
                  <div className="mobile-ord-cell"><span>Plant ID</span><span>{machine?.externalId ?? "Not recorded"}</span></div>
                  <div className="mobile-ord-cell"><span>Model</span><span>{machine?.model ?? "Not recorded"}</span></div>
                  <div className="mobile-ord-cell"><span>Type</span><span>{machine?.category.replaceAll("_", " ").toLowerCase() ?? "—"}</span></div>
                  <div className="mobile-ord-cell"><span>Last diagnosed</span><span>{dateOnly(latestDiagnostic?.createdAt, "Never")}</span></div>
                  <div className="mobile-ord-cell"><span>Manufacturer</span><span>{machine?.manufacturer ?? "Not recorded"}</span></div>
                  <div className="mobile-ord-cell"><span>Installed</span><span>{dateOnly(machineProfile?.installedAt)}</span></div>
                </div>
                <div className="mobile-ord-actions">
                  <Link className="btn btn--secondary btn--sm" to={`/diagnostics?machine=${currentCase.machineId}`}>Run diagnostics</Link>
                  <Link className="btn btn--secondary btn--sm" to={`/machines/${currentCase.machineId}`}>Open machine</Link>
                </div>
              </div>
            ) : null}

            {tab === "checklist" ? (
              <div className="mobile-ord-panel">
                <ul className="mobile-ord-checklist">
                  {INSPECTION_CHECKS.map((step, index) => (
                    <li key={step} className={checked.includes(index) ? "is-checked" : undefined}>
                      <input type="checkbox" id={`mcheck-${index}`} checked={checked.includes(index)} onChange={() => toggleCheck(index)} />
                      <label htmlFor={`mcheck-${index}`}>
                        <span>Step {index + 1}</span>
                        <p>{step}</p>
                      </label>
                    </li>
                  ))}
                </ul>
                <p className="mobile-ord-muted">{checked.length} of {INSPECTION_CHECKS.length} steps recorded. The checklist is saved with the completion record.</p>
              </div>
            ) : null}

            {tab === "record" ? (
              <form className="mobile-ord-panel" onSubmit={(event) => void submitCompletion(event)}>
                <label className="field">
                  <span className="field__label">Observations from the inspection</span>
                  <textarea className="control workspace-textarea" value={draft.observations} onChange={(event) => setDraft((value) => ({ ...value, observations: event.target.value }))} rows={3} maxLength={8000} placeholder="What you saw, heard or measured, and how it compares with the model class." />
                </label>
                <div className="mobile-ord-form-grid">
                  <Input label="Spare parts used" value={draft.parts} onChange={(event) => setDraft((value) => ({ ...value, parts: event.target.value }))} placeholder="e.g. Bearing 6205, 2 seals" />
                  <Input label="Labour" value={draft.labor} onChange={(event) => setDraft((value) => ({ ...value, labor: event.target.value }))} placeholder="e.g. 2 fitters, 3.5 hours" />
                </div>
                <label className="field">
                  <span className="field__label">Repair work performed</span>
                  <textarea className="control workspace-textarea" value={draft.repair} onChange={(event) => setDraft((value) => ({ ...value, repair: event.target.value }))} rows={3} maxLength={8000} placeholder="Describe the work that was done." />
                </label>
                <label className="field">
                  <span className="field__label">Supporting files</span>
                  <input className="control workspace-file-input" type="file" multiple onChange={selectFiles} />
                  <span className="field__hint">File names are written into the completion record. Binary upload is not enabled for work orders.</span>
                </label>
                {draft.attachments.length ? (
                  <p className="workspace-file-summary"><Paperclip size={15} aria-hidden="true" />{draft.attachments.join(", ")}</p>
                ) : null}
                <Select label="Outcome" value={draft.outcome} options={OUTCOMES.map((value) => ({ value, label: value }))} onChange={(event) => setDraft((value) => ({ ...value, outcome: event.target.value }))} hint="Resolved, monitoring, or unresolved work." />
                <div className="row">
                  <Button type="submit" loading={saving} disabled={!canWrite} leadingIcon={<FileCheck2 size={16} aria-hidden="true" />}>Submit completion</Button>
                  {canWrite ? null : <span className="workspace-muted">Your role cannot complete work orders.</span>}
                </div>
                <p className="workspace-footnote">{OUTCOME_HINT}</p>
              </form>
            ) : null}
          </div>
        ) : (
          <div className="mobile-ord-card">
            <EmptyState title="Nothing selected" description="Choose a work order to see the machine, the issue and the checklist." />
          </div>
        )}

        <div className="mobile-ord-card">
          <div className="mobile-ord-card-head">
            <div>
              <h2 className="mobile-ord-card-title">Recently completed</h2>
              <p className="mobile-ord-card-sub">Repairs recorded from this workspace.</p>
            </div>
            <Link className="workspace-text-link" to="/maintenance">History</Link>
          </div>
          {completed.length ? (
            <div className="mobile-ord-completed">
              {completed.map((item) => (
                <article className="mobile-ord-completed-item" key={item.id}>
                  <div className="mobile-ord-completed-head">
                    <strong className="mobile-ord-completed-title">{item.title}</strong>
                    <Badge tone="success">Resolved</Badge>
                  </div>
                  <span className="mobile-ord-completed-meta">{scope.machines.find((entry) => entry.id === item.machineId)?.name ?? "Machine"} · {item.resolvedAt ? new Date(item.resolvedAt).toLocaleDateString() : "Date not recorded"}</span>
                  <p className="mobile-ord-completed-box">{item.resolution ?? "No completion record saved"}</p>
                </article>
              ))}
            </div>
          ) : <p className="mobile-ord-muted">Completed orders appear here with the repair you recorded.</p>}
        </div>
      </div>
    );
  }

  return (
    <ResponsiveContainer size="wide">
      <MechHeader
        eyebrow="Field execution"
        meta={`${openOrders.length} open · ${overdueCount} overdue`}
        title="Work orders"
        description="Select an assigned work order to review machine telemetry, complete the safety checklist, and log repairs."
        actions={<Link className="btn btn--secondary" to="/workspace">Back to my work</Link>}
      />
      <div className="mech-board">
        {notice ? <p className="workspace-success" role="status">{notice}</p> : null}
        {error ? <p className="workspace-error" role="alert">{error}</p> : null}

        {loading ? (
          <div className="mech-split" aria-busy="true">
            <Skeleton height="22rem" />
            <Skeleton height="22rem" />
          </div>
        ) : failed ? (
          <section className="mech-panel">
            <div className="mech-panel__body">
              <ErrorState title="Work orders unavailable" description="Machines or maintenance cases could not be loaded." action={<Button variant="secondary" onClick={reload}>Retry</Button>} />
            </div>
          </section>
        ) : (
          <>
            <div className="mech-split mech-split--wide">
              <MechPanel
                title={`Open work orders (${openOrders.length})`}
                subtitle={scope.assigned ? "Assigned to you." : "Across the machines you can access."}
                actions={<Badge tone={overdueCount ? "danger" : "success"}>{overdueCount ? `${overdueCount} overdue` : "On schedule"}</Badge>}
              >
                {openOrders.length ? (
                  <div className="mech-rows mech-open-orders">
                    {openOrders.map((item) => {
                      const id = item.id.replace("wo-", "");
                      return (
                        <button key={item.id} type="button" className={`mech-row${currentId === id ? " is-active" : ""}`} onClick={() => selectOrder(id)}>
                          <span>
                            <span className="mech-row__title">{item.title}</span>
                            <span className="mech-row__meta">{item.detail}</span>
                          </span>
                          <Badge tone={item.tone}>{item.badge}</Badge>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <EmptyState title="No open work orders" description="Orders raised from diagnostics and recorded incidents appear here, ranked by urgency and machine criticality." />
                )}
              </MechPanel>

              <MechPanel
                title={currentCase?.title ?? "Work order"}
                subtitle={currentCase
                  ? `${machine?.name ?? "Machine"} · criticality ${machine?.criticality ?? "—"}/5 · ${machine?.location ?? machineProfile?.productionLine ?? "Location not recorded"}`
                  : "Choose an order to see the machine, the issue and the checklist."}
                actions={currentOrder ? <Badge tone={currentOrder.tone}>{currentOrder.badge}</Badge> : null}
              >
                {currentCase ? (
                  <>
                    <MechTabs
                      label="Work order sections"
                      value={tab}
                      onChange={setTab}
                      items={[
                        { key: "overview", label: "Overview & machine" },
                        { key: "checklist", label: `Checklist (${checked.length}/${INSPECTION_CHECKS.length})` },
                        { key: "record", label: "Record & complete" },
                      ]}
                    />

                    {tab === "overview" ? (
                      <div className="stack">
                        <p>{currentCase.description ?? "No issue description was recorded on this order."}</p>
                        {latestDiagnostic ? (
                          <p className="mech-note mech-note--accent">
                            Machine {machine?.name ?? ""} reported <strong>{prettyFault(latestDiagnostic.faultClass)}</strong> at {confidenceLabel(latestDiagnostic.confidence)} model confidence.
                            <br />
                            Latest model class: {prettyFault(latestDiagnostic.faultClass)} (classifier score, not a confirmed fault).
                          </p>
                        ) : (
                          <p className="workspace-muted">No completed diagnostic is on record for this machine. Use diagnostics before you decide on a repair.</p>
                        )}
                        <MechTiles
                          items={[
                            { label: "Plant ID", value: machine?.externalId ?? "Not recorded" },
                            { label: "Model", value: machine?.model ?? "Not recorded" },
                            { label: "Type", value: machine?.category.replaceAll("_", " ").toLowerCase() ?? "—" },
                            { label: "Last diagnosed", value: dateOnly(latestDiagnostic?.createdAt, "Never") },
                            { label: "Manufacturer", value: machine?.manufacturer ?? "Not recorded" },
                            { label: "Installed", value: dateOnly(machineProfile?.installedAt) },
                          ]}
                        />
                        <div className="mech-row-actions">
                          <Link className="btn btn--secondary" to={`/diagnostics?machine=${currentCase.machineId}`}>Run diagnostics</Link>
                          <Link className="btn btn--secondary" to={`/machines/${currentCase.machineId}`}>Open machine</Link>
                        </div>
                      </div>
                    ) : null}

                    {tab === "checklist" ? (
                      <div className="stack">
                        <ul className="eng-checklist">
                          {INSPECTION_CHECKS.map((step, index) => (
                            <li key={step} className={checked.includes(index) ? "is-checked" : undefined}>
                              <input type="checkbox" id={`check-${index}`} checked={checked.includes(index)} onChange={() => toggleCheck(index)} />
                              <label htmlFor={`check-${index}`}>
                                <span>Step {index + 1}</span>
                                <p>{step}</p>
                              </label>
                            </li>
                          ))}
                        </ul>
                        <p className="workspace-footnote">{checked.length} of {INSPECTION_CHECKS.length} steps recorded. The checklist is saved with the completion record.</p>
                      </div>
                    ) : null}

                    {tab === "record" ? (
                      <form className="stack" onSubmit={(event) => void submitCompletion(event)}>
                        <label className="field">
                          <span className="field__label">Observations from the inspection</span>
                          <textarea className="control workspace-textarea" value={draft.observations} onChange={(event) => setDraft((value) => ({ ...value, observations: event.target.value }))} rows={3} maxLength={8000} placeholder="What you saw, heard or measured, and how it compares with the model class." />
                        </label>
                        <div className="workspace-form-grid">
                          <Input label="Spare parts used" value={draft.parts} onChange={(event) => setDraft((value) => ({ ...value, parts: event.target.value }))} placeholder="e.g. Bearing 6205, 2 seals" />
                          <Input label="Labour" value={draft.labor} onChange={(event) => setDraft((value) => ({ ...value, labor: event.target.value }))} placeholder="e.g. 2 fitters, 3.5 hours" />
                        </div>
                        <label className="field">
                          <span className="field__label">Repair work performed</span>
                          <textarea className="control workspace-textarea" value={draft.repair} onChange={(event) => setDraft((value) => ({ ...value, repair: event.target.value }))} rows={3} maxLength={8000} placeholder="Describe the work that was done." />
                        </label>
                        <label className="field">
                          <span className="field__label">Supporting files</span>
                          <input className="control workspace-file-input" type="file" multiple onChange={selectFiles} />
                          <span className="field__hint">File names are written into the completion record. Binary upload is not enabled for work orders.</span>
                        </label>
                        {draft.attachments.length ? (
                          <p className="workspace-file-summary"><Paperclip size={15} aria-hidden="true" />{draft.attachments.join(", ")}</p>
                        ) : null}
                        <Select label="Outcome" value={draft.outcome} options={OUTCOMES.map((value) => ({ value, label: value }))} onChange={(event) => setDraft((value) => ({ ...value, outcome: event.target.value }))} hint="Resolved, monitoring, or unresolved work." />
                        <div className="row">
                          <Button type="submit" loading={saving} disabled={!canWrite} leadingIcon={<FileCheck2 size={16} aria-hidden="true" />}>Submit completion</Button>
                          {canWrite ? null : <span className="workspace-muted">Your role cannot complete work orders.</span>}
                        </div>
                        <p className="workspace-footnote">{OUTCOME_HINT}</p>
                      </form>
                    ) : null}
                  </>
                ) : (
                  <EmptyState title="Nothing selected" description="Choose a work order to see the machine, the issue and the checklist." />
                )}
              </MechPanel>
            </div>

            <MechPanel
              title="Recently completed"
              subtitle="Repairs recorded from this workspace."
              actions={<Link className="workspace-text-link" to="/maintenance">Maintenance history</Link>}
            >
              {completed.length ? (
                <div className="mech-cards mech-cards--three">
                  {completed.map((item) => (
                    <article className="mech-card" key={item.id}>
                      <div className="mech-card__head">
                        <strong className="mech-card__title">{item.title}</strong>
                        <Badge tone="success">Resolved</Badge>
                      </div>
                      <span className="mech-card__meta">{scope.machines.find((entry) => entry.id === item.machineId)?.name ?? "Machine"} · {item.resolvedAt ? new Date(item.resolvedAt).toLocaleDateString() : "Date not recorded"}</span>
                      <p className="mech-card__box">{item.resolution ?? "No completion record saved"}</p>
                    </article>
                  ))}
                </div>
              ) : <p className="workspace-muted">Completed orders appear here with the repair you recorded.</p>}
            </MechPanel>
          </>
        )}
      </div>
    </ResponsiveContainer>
  );
}

function dateOnly(iso: string | null | undefined, fallback = "Not recorded"): string {
  if (!iso) return fallback;
  const value = new Date(iso);
  return Number.isFinite(value.getTime()) ? value.toLocaleDateString() : fallback;
}
