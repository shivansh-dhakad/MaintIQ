import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { ApiClientError } from "../../lib/api";
import { reportMachineProblem } from "../../lib/qr";
import type { Machine } from "../../lib/workspace";
import { Button, Input, Modal, Select } from "../ui";

const SEVERITY_OPTIONS = [
  { value: "LOW", label: "Low · monitor at next inspection" },
  { value: "MEDIUM", label: "Medium · plan maintenance" },
  { value: "HIGH", label: "High · attend within this shift" },
  { value: "CRITICAL", label: "Critical · stop and isolate" },
];

function localDateTimeValue(date: Date): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

/**
 * Reports a problem from the machine profile. The report is stored as a maintenance case
 * for the selected machine, so it appears in the machine history and work orders and can
 * start an investigation without a second workflow. The field-actions card owns the button
 * that opens this form in a modal with a blurred backdrop.
 */
export function ProblemReportForm({
  machine,
  open,
  onClose,
  onSaved,
}: {
  machine: Machine;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [symptoms, setSymptoms] = useState("");
  const [severity, setSeverity] = useState("MEDIUM");
  const [observedAt, setObservedAt] = useState(() => localDateTimeValue(new Date()));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await reportMachineProblem(machine.id, {
        title: title.trim(),
        description: description.trim(),
        severity: severity as "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
        symptoms: symptoms.trim() || null,
        observedAt: observedAt ? new Date(observedAt).toISOString() : null,
      });
      setTitle("");
      setDescription("");
      setSymptoms("");
      setSeverity("MEDIUM");
      setObservedAt(localDateTimeValue(new Date()));
      onClose();
      setNotice("Problem reported and added to this machine's maintenance history.");
      await queryClient.invalidateQueries({ queryKey: ["workspace", "machine-history", machine.id] });
      onSaved();
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "The problem report could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return notice ? <p className="workspace-success" role="status">{notice}</p> : null;
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Report a problem"
      overlayClassName="overlay--blur"
    >
      <form className="stack" onSubmit={(event) => void submit(event)}>
        <p className="workspace-muted">
          Record an issue at <strong>{machine.name}</strong>. The report is linked to Machine ID {machine.externalId ?? machine.name} and is available to the maintenance team.
        </p>
        {error ? <p className="workspace-error" role="alert">{error}</p> : null}
        <div className="workspace-form-grid">
        <Input label="Machine ID" value={machine.externalId ?? machine.name} readOnly />
          <Input label="Problem title" value={title} onChange={(event) => setTitle(event.target.value)} required minLength={3} maxLength={240} />
          <Select label="Severity" value={severity} options={SEVERITY_OPTIONS} onChange={(event) => setSeverity(event.target.value)} />
          <Input label="Observed at" type="datetime-local" value={observedAt} onChange={(event) => setObservedAt(event.target.value)} />
        </div>
        <label className="field">
          <span className="field__label">Problem description</span>
          <textarea
            className="control workspace-textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            required
            minLength={3}
            maxLength={20_000}
            rows={4}
          />
        </label>
        <label className="field">
          <span className="field__label">Observed symptoms</span>
          <textarea
            className="control workspace-textarea"
            value={symptoms}
            onChange={(event) => setSymptoms(event.target.value)}
            maxLength={4_000}
            rows={3}
            placeholder="Noise, heat, vibration change, leak, alarm code…"
          />
        </label>
        <p className="workspace-muted">Image attachments are not stored by this deployment; add the evidence reference in the description instead.</p>
        <div className="row">
          <Button type="submit" loading={saving}>Submit report</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
