import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, CircleDot, Plus, Search, Zap } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { useAuth } from "../auth/AuthProvider";
import { useIsMobile } from "../lib/useIsMobile";
import { MechHeader, MechPanel, MechTiles } from "../components/engineer/Mech";
import { MachineFormFields, categoryOptions, emptyMachine, machineBody, type MachineForm } from "../components/machines/machine-form";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingIndicator, Modal, ResponsiveContainer, Select } from "../components/ui";
import { ApiClientError, apiMutate } from "../lib/api";
import { DiagnosticSchema, MachineSchema, getData, listSchema } from "../lib/workspace";
import { healthIndex, healthOf } from "../lib/admin";

const MachineListSchema = listSchema(MachineSchema);
const DiagnosticListSchema = z.array(DiagnosticSchema);

const HEALTH_LABEL = { healthy: "Healthy", attention: "Defective", not_assessed: "Not assessed" } as const;
const HEALTH_TONE = { healthy: "success", attention: "warning", not_assessed: "neutral" } as const;

function categoryIcon(category: string, size = 20): ReactNode {
  if (category === "ELECTRIC_MOTOR") return <span className="machine-icon machine-icon--motor"><Zap size={size} aria-hidden="true" /></span>;
  if (category === "ROLLING_BEARING") return <span className="machine-icon machine-icon--bearing"><CircleDot size={size} aria-hidden="true" /></span>;
  return <span className="machine-icon machine-icon--other"><Box size={size} aria-hidden="true" /></span>;
}

export function MachinesPage() {
  const { hasPermission, activeOrganization } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission("machines:write");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [healthFilter, setHealthFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyMachine);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const isMobile = useIsMobile();
  const query = useQuery({
    queryKey: ["workspace", "machines", activeOrganization?.organizationId],
    queryFn: ({ signal }) => getData("/machines?page=1&pageSize=100", MachineListSchema, signal),
  });
  const diagnosticsQuery = useQuery({
    queryKey: ["workspace", "diagnostics", activeOrganization?.organizationId],
    queryFn: ({ signal }) => getData("/diagnostics", DiagnosticListSchema, signal),
  });
  const healthIdx = useMemo(() => healthIndex(diagnosticsQuery.data ?? []), [diagnosticsQuery.data]);
  const filtered = useMemo(() => (query.data?.items ?? []).filter((machine) => {
    const haystack = `${machine.name} ${machine.externalId ?? ""} ${machine.location ?? ""}`.toLowerCase();
    if (search.trim() && !haystack.includes(search.trim().toLowerCase())) return false;
    if (categoryFilter && machine.category !== categoryFilter) return false;
    if (healthFilter && healthFilter !== healthOf(machine.id, healthIdx)) return false;
    if (statusFilter === "active" && machine.archivedAt) return false;
    if (statusFilter === "archived" && !machine.archivedAt) return false;
    return true;
  }), [query.data?.items, search, categoryFilter, healthFilter, statusFilter, healthIdx]);

  const active = filtered.find((machine) => machine.id === selectedId) ?? filtered[0] ?? null;
  const activeHealth = active ? healthOf(active.id, healthIdx) : "not_assessed";

  async function createMachine(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFeedback(null);
    setSaving(true);
    try {
      await apiMutate("POST", "/machines", { schema: z.object({ success: z.literal(true), data: MachineSchema }).passthrough(), body: machineBody(form) });
      setForm(emptyMachine);
      setShowForm(false);
      setFeedback("Machine added.");
      await queryClient.invalidateQueries({ queryKey: ["workspace", "machines"] });
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "Machine could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  if (isMobile) {
    if (query.isPending) {
      return (
        <div className="mobile-machines">
          <LoadingIndicator label="Loading organization machines" />
        </div>
      );
    }
    if (query.isError) {
      return (
        <div className="mobile-machines">
          <ErrorState title="Machines could not be loaded" description="The machine list is unavailable. Retry the request." action={<Button variant="secondary" onClick={() => void query.refetch()}>Retry</Button>} />
        </div>
      );
    }
    return (
      <div className="mobile-machines">
        <header className="mobile-mach-header">
          <span className="mobile-mach-eyebrow">Assets · Plant registry · {filtered.length} of {query.data?.items.length ?? 0} machines</span>
          <h1 className="mobile-mach-title">Machine registry</h1>
          <p className="mobile-mach-desc">Search the asset register by name, plant ID, bay or model. Tap a machine to review its record.</p>
          {canWrite ? (
            <button type="button" className="mobile-mach-add" onClick={() => setShowForm((open) => !open)}>
              <Plus size={16} aria-hidden="true" />
              <span>{showForm ? "Close form" : "Add machine"}</span>
            </button>
          ) : null}
        </header>

        {showForm && canWrite ? (
          <div className="mobile-mach-card">
            <h2 className="mobile-mach-card-title">Register a machine</h2>
            <form className="stack" onSubmit={(event) => void createMachine(event)}>
              <MachineFormFields value={form} onChange={setForm} />
              <div className="row"><Button type="submit" loading={saving}>Save machine</Button><Button variant="ghost" onClick={() => setShowForm(false)}>Cancel</Button></div>
            </form>
          </div>
        ) : null}

        {feedback ? <p className="workspace-success" role="status">{feedback}</p> : null}
        {error ? <p className="workspace-error" role="alert">{error}</p> : null}

        <div className="mobile-mach-card">
          <div className="mobile-mach-field">
            <label className="mobile-mach-label">Search registry</label>
            <div className="workspace-search">
              <Search size={17} aria-hidden="true" />
              <input className="control" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Machine name, plant ID, bay or model" />
            </div>
          </div>
          <div className="mobile-mach-filters">
            <div className="mobile-mach-field">
              <Select label="Machine type" value={categoryFilter} options={[{ value: "", label: `All types (${query.data?.items.length ?? 0})` }, ...categoryOptions]} onChange={(event) => setCategoryFilter(event.target.value)} />
            </div>
            <div className="mobile-mach-field">
              <Select label="Condition" value={healthFilter} options={[{ value: "", label: "All conditions" }, { value: "healthy", label: "Healthy" }, { value: "attention", label: "Defective (flagged)" }, { value: "not_assessed", label: "Not assessed" }]} onChange={(event) => setHealthFilter(event.target.value)} />
            </div>
            <div className="mobile-mach-field mobile-mach-field--full">
              <Select label="Status" value={statusFilter} options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }, { value: "", label: "All" }]} onChange={(event) => setStatusFilter(event.target.value)} />
            </div>
          </div>
        </div>

        <div className="mobile-mach-scope">
          <div className="mobile-mach-scope-cell"><span>Total assets</span><span>{query.data?.items.length ?? 0}</span></div>
          <div className="mobile-mach-scope-cell"><span>Matching</span><span>{filtered.length}</span></div>
          <div className="mobile-mach-scope-cell"><span>Defective</span><span>{filtered.filter((m) => healthOf(m.id, healthIdx) === "attention").length}</span></div>
          <div className="mobile-mach-scope-cell"><span>Not assessed</span><span>{filtered.filter((m) => healthOf(m.id, healthIdx) === "not_assessed").length}</span></div>
        </div>

        {filtered.length ? (
          <>
            <div className="mobile-mach-section">
              <div className="mobile-mach-section-head">
                <h2 className="mobile-mach-section-title">Asset register</h2>
                <span className="mobile-mach-section-count">{filtered.length} matching</span>
              </div>
              <div className="mobile-mach-card-list mobile-mach-card-list--scroll">
                {filtered.map((machine) => {
                  const health = healthOf(machine.id, healthIdx);
                  return (
                    <button
                      key={machine.id}
                      type="button"
                      className={`mobile-mach-card-item${active?.id === machine.id ? " mobile-mach-card-item--active" : ""}`}
                      onClick={() => { setSelectedId(machine.id); setRecordOpen(true); }}
                    >
                      <div className="mobile-mach-card-item-head">
                        <h3 className="mobile-mach-card-item-title">{machine.name}</h3>
                        <Badge tone={machine.archivedAt ? "neutral" : HEALTH_TONE[health]}>{machine.archivedAt ? "Archived" : HEALTH_LABEL[health]}</Badge>
                      </div>
                      <p className="mobile-mach-card-item-id">{machine.externalId ?? "No plant ID"} · {machine.category.replaceAll("_", " ").toLowerCase()}</p>
                      <p className="mobile-mach-card-item-meta">{machine.location ?? "Location not set"} · {machine.model ?? "Model not recorded"} · Crit {machine.criticality ?? "—"}/5</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <Modal
              open={recordOpen && !!active}
              onClose={() => setRecordOpen(false)}
              title={active ? active.name : "Asset record"}
              overlayClassName="overlay--blur"
            >
              {active ? (
                <div className="mobile-mach-record">
                  <header className="mobile-mach-record-head">
                    <div>
                      <span className="mobile-mach-record-eyebrow">Asset record</span>
                      <p className="mobile-mach-record-sub">{active.location ?? "Location not set"}</p>
                    </div>
                    <Badge tone={active.archivedAt ? "neutral" : HEALTH_TONE[activeHealth]}>{active.archivedAt ? "Archived" : HEALTH_LABEL[activeHealth]}</Badge>
                  </header>
                  <div className="mobile-mach-record-grid">
                    <div className="mobile-mach-record-cell"><span>Plant ID</span><span>{active.externalId ?? "Not recorded"}</span></div>
                    <div className="mobile-mach-record-cell"><span>Criticality</span><span>{active.criticality ?? "—"}/5</span></div>
                    <div className="mobile-mach-record-cell"><span>Manufacturer &amp; model</span><span>{[active.manufacturer, active.model].filter(Boolean).join(" · ") || "Not recorded"}</span></div>
                    <div className="mobile-mach-record-cell"><span>Serial number</span><span>{active.serialNumber ?? "Not recorded"}</span></div>
                  </div>
                  {canWrite ? <p className="mobile-mach-record-note">Use the machine page to edit identity, location or criticality.</p> : null}
                  <div className="mobile-mach-record-actions">
                    <Link className="btn btn--primary btn--sm" to={`/machines/${active.id}`}>Open machine</Link>
                    <Link className="btn btn--secondary btn--sm" to={`/diagnostics?machine=${active.id}`}>Diagnose</Link>
                  </div>
                </div>
              ) : null}
            </Modal>
          </>
        ) : (
          <div className="mobile-mach-card">
            <EmptyState title={search ? "No matching machines" : "No machines found"} description={search ? "Try a different search term." : "Adjust the filters, or create a machine record to organize diagnostics and maintenance history."} action={!search && canWrite ? <Button onClick={() => setShowForm(true)}>Add machine</Button> : undefined} />
          </div>
        )}
      </div>
    );
  }

  return (
    <ResponsiveContainer size="wide">
      <MechHeader
        eyebrow="Assets"
        meta={`Plant registry · ${filtered.length} of ${query.data?.items.length ?? 0} machines`}
        title="Machine registry"
        description="Search the asset register by name, plant ID, bay or model. Select a row to review its record."
        actions={canWrite ? (
          <Button leadingIcon={<Plus size={16} aria-hidden="true" />} onClick={() => setShowForm((open) => !open)}>
            {showForm ? "Close form" : "Add machine"}
          </Button>
        ) : undefined}
      />
      <div className="mech-board">
        {feedback ? <p className="workspace-success" role="status">{feedback}</p> : null}
        {error ? <p className="workspace-error" role="alert">{error}</p> : null}

        {showForm && canWrite ? (
          <MechPanel title="Register a machine" subtitle="Identity, location and criticality are used to rank work and scope documents.">
            <form className="stack" onSubmit={(event) => void createMachine(event)}>
              <MachineFormFields value={form} onChange={setForm} />
              <div className="row"><Button type="submit" loading={saving}>Save machine</Button><Button variant="ghost" onClick={() => setShowForm(false)}>Cancel</Button></div>
            </form>
          </MechPanel>
        ) : null}

        <div className="mech-toolbar">
          <label className="mech-toolbar__search">
            <span className="field__label">Search registry</span>
            <span className="workspace-search">
              <Search size={17} aria-hidden="true" />
              <input className="control" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Machine name, plant ID, bay or model" />
            </span>
          </label>
          <Select label="Machine type" value={categoryFilter} options={[{ value: "", label: `All types (${query.data?.items.length ?? 0})` }, ...categoryOptions]} onChange={(event) => setCategoryFilter(event.target.value)} />
          <Select label="Condition" value={healthFilter} options={[{ value: "", label: "All conditions" }, { value: "healthy", label: "Healthy" }, { value: "attention", label: "Defective (flagged)" }, { value: "not_assessed", label: "Not assessed" }]} onChange={(event) => setHealthFilter(event.target.value)} />
          <Select label="Status" value={statusFilter} options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }, { value: "", label: "All" }]} onChange={(event) => setStatusFilter(event.target.value)} />
        </div>

        {query.isPending ? <LoadingIndicator label="Loading organization machines" /> : query.isError ? (
          <Card><ErrorState title="Machines could not be loaded" description="The machine list is unavailable. Retry the request." action={<Button variant="secondary" onClick={() => void query.refetch()}>Retry</Button>} /></Card>
        ) : filtered.length ? (
          <div className="mech-split">
            <MechPanel
              title="Asset register"
              subtitle={`${filtered.length} ${filtered.length === 1 ? "machine" : "machines"} match the current filters.`}
            >
              <div className="mech-table-wrap mech-asset-register workspace-table-desktop">
                <table className="mech-table">
                  <thead>
                    <tr>
                      <th scope="col">Asset &amp; ID</th>
                      <th scope="col">Location</th>
                      <th scope="col">Model / bearing</th>
                      <th scope="col">Criticality</th>
                      <th scope="col">Condition</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((machine) => {
                      const health = healthOf(machine.id, healthIdx);
                      return (
                        <tr
                          key={machine.id}
                          data-clickable="true"
                          className={active?.id === machine.id ? "is-active" : undefined}
                          onClick={() => setSelectedId(machine.id)}
                          tabIndex={0}
                          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedId(machine.id); } }}
                        >
                          <td>
                            <span className="mech-table__strong">{machine.name}</span>
                            <span className="mech-table__sub">{machine.externalId ?? "No plant ID"} · {machine.category.replaceAll("_", " ").toLowerCase()}</span>
                          </td>
                          <td>{machine.location ?? "Location not set"}</td>
                          <td>{machine.model ?? "Not recorded"}</td>
                          <td className="mech-table__num">{machine.criticality ?? "—"}/5</td>
                          <td>
                            <Badge tone={machine.archivedAt ? "neutral" : HEALTH_TONE[health]}>
                              {machine.archivedAt ? "Archived" : HEALTH_LABEL[health]}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="workspace-mobile-list">
                {filtered.map((machine) => {
                  const health = healthOf(machine.id, healthIdx);
                  return (
                    <button
                      key={machine.id}
                      type="button"
                      className={`mech-row${active?.id === machine.id ? " is-active" : ""}`}
                      onClick={() => setSelectedId(machine.id)}
                    >
                      <span>
                        <span className="mech-row__title">{machine.name}<span className="mech-row__id">{machine.externalId ?? ""}</span></span>
                        <span className="mech-row__meta">{machine.location ?? "Location not set"} · {machine.model ?? "Model not recorded"} · criticality {machine.criticality ?? "—"}/5</span>
                      </span>
                      <Badge tone={machine.archivedAt ? "neutral" : HEALTH_TONE[health]}>{machine.archivedAt ? "Archived" : HEALTH_LABEL[health]}</Badge>
                    </button>
                  );
                })}
              </div>
            </MechPanel>

            <div className="mech-rail">
              {active ? (
                <article className="mech-rail-card mech-asset-record">
                  <div className="mech-rail-card__head">
                    <div className="mech-subhead">
                      <span className="mech-rail-label">Asset record</span>
                      <h2 className="mech-rail-title">{active.name}</h2>
                      <p className="mech-rail-sub">{active.location ?? "Location not set"}</p>
                    </div>
                    <Badge tone={active.archivedAt ? "neutral" : HEALTH_TONE[activeHealth]}>
                      {active.archivedAt ? "Archived" : HEALTH_LABEL[activeHealth]}
                    </Badge>
                  </div>
                  <MechTiles
                    items={[
                      { label: "Plant ID", value: active.externalId ?? "Not recorded" },
                      { label: "Criticality", value: `${active.criticality ?? "—"}/5` },
                      { label: "Manufacturer & model", value: [active.manufacturer, active.model].filter(Boolean).join(" · ") || "Not recorded" },
                      { label: "Serial number", value: active.serialNumber ?? "Not recorded" },
                    ]}
                  />
                  {canWrite ? <p className="mech-card__note">Use the machine page to edit identity, location or criticality.</p> : null}
                  <div className="mech-rail-actions">
                    <Link className="btn btn--primary" to={`/machines/${active.id}`}>Open machine</Link>
                    <Link className="btn btn--secondary" to={`/diagnostics?machine=${active.id}`}>Diagnose</Link>
                  </div>
                </article>
              ) : (
                <article className="mech-rail-card mech-asset-record">
                  <span className="mech-rail-label">Asset record</span>
                  <p className="workspace-muted">Select a machine in the register to see its record.</p>
                </article>
              )}
              <MechPanel title="Registry scope" subtitle="Filters apply to this list only. Authorization stays server-side.">
                <dl className="workspace-details workspace-details--compact">
                  <div><dt>Total assets</dt><dd>{query.data?.items.length ?? 0}</dd></div>
                  <div><dt>Matching</dt><dd>{filtered.length}</dd></div>
                  <div><dt>Defective</dt><dd>{filtered.filter((machine) => healthOf(machine.id, healthIdx) === "attention").length}</dd></div>
                  <div><dt>Not assessed</dt><dd>{filtered.filter((machine) => healthOf(machine.id, healthIdx) === "not_assessed").length}</dd></div>
                </dl>
              </MechPanel>
            </div>
          </div>
        ) : (
          <Card>
            <EmptyState title={search ? "No matching machines" : "No machines found"} description={search ? "Try a different search term." : "Adjust the filters, or create a machine record to organize diagnostics and maintenance history."} action={!search && canWrite ? <Button onClick={() => setShowForm(true)}>Add machine</Button> : undefined} />
          </Card>
        )}
      </div>
    </ResponsiveContainer>
  );
}
