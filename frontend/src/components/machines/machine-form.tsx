import type { ChangeEvent } from "react";
import { Input, Select } from "../ui";

/** Machine registration and edit fields, shared by the registry and the digital profile. */

export type MachineForm = {
  name: string;
  externalId: string;
  category: string;
  manufacturer: string;
  model: string;
  serialNumber: string;
  location: string;
  criticality: string;
  department: string;
  factory: string;
  unit: string;
  floor: string;
  installedAt: string;
  description: string;
};

export const emptyMachine: MachineForm = {
  name: "",
  externalId: "",
  category: "ELECTRIC_MOTOR",
  manufacturer: "",
  model: "",
  serialNumber: "",
  location: "",
  criticality: "3",
  department: "",
  factory: "",
  unit: "",
  floor: "",
  installedAt: "",
  description: "",
};

export const categoryOptions = [
  { value: "ELECTRIC_MOTOR", label: "Electric motor" },
  { value: "ROLLING_BEARING", label: "Rolling bearing" },
  { value: "OTHER", label: "Other" },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export const LOCATION_KEYS = ["factory", "unit", "floor", "department", "installedAt", "description"] as const;

/** Location and operating details live in the existing machine metadata field. */
export function machineMeta(machine: { metadata?: unknown }): Record<string, string> {
  const meta = isRecord(machine.metadata) ? machine.metadata : {};
  const out: Record<string, string> = {};
  for (const key of LOCATION_KEYS) {
    const value = meta[key];
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
  }
  return out;
}

export function machineFormFrom(machine: {
  name: string;
  externalId?: string | null;
  category: string;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  location?: string | null;
  criticality?: number;
  metadata?: unknown;
}): MachineForm {
  const meta = machineMeta(machine);
  return {
    name: machine.name,
    externalId: machine.externalId ?? "",
    category: machine.category,
    manufacturer: machine.manufacturer ?? "",
    model: machine.model ?? "",
    serialNumber: machine.serialNumber ?? "",
    location: machine.location ?? "",
    criticality: String(machine.criticality ?? 3),
    department: meta["department"] ?? "",
    factory: meta["factory"] ?? "",
    unit: meta["unit"] ?? "",
    floor: meta["floor"] ?? "",
    installedAt: meta["installedAt"] ?? "",
    description: meta["description"] ?? "",
  };
}

/** Request body for create and patch. Unknown metadata keys are preserved. */
export function machineBody(form: MachineForm, metadata?: unknown) {
  const nextMetadata: Record<string, unknown> = isRecord(metadata) ? { ...metadata } : {};
  for (const key of LOCATION_KEYS) {
    const value = form[key].trim();
    if (value) nextMetadata[key] = value;
    else delete nextMetadata[key];
  }
  return {
    name: form.name.trim(),
    externalId: form.externalId.trim() || null,
    category: form.category,
    manufacturer: form.manufacturer.trim() || null,
    model: form.model.trim() || null,
    serialNumber: form.serialNumber.trim() || null,
    location: form.location.trim() || null,
    criticality: Number(form.criticality),
    metadata: nextMetadata,
  };
}

export function MachineFormFields({ value, onChange }: { value: MachineForm; onChange: (value: MachineForm) => void }) {
  const field = (key: keyof MachineForm) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    onChange({ ...value, [key]: event.target.value });
  return (
    <div className="workspace-form-grid">
      <Input label="Machine name" value={value.name} onChange={field("name")} required maxLength={160} />
      <Input label="Machine ID (plant ID)" value={value.externalId} onChange={field("externalId")} maxLength={100} />
      <Select label="Category" value={value.category} options={categoryOptions} onChange={field("category")} />
      <Input label="Manufacturer" value={value.manufacturer} onChange={field("manufacturer")} maxLength={120} />
      <Input label="Model number" value={value.model} onChange={field("model")} maxLength={120} />
      <Input label="Serial number" value={value.serialNumber} onChange={field("serialNumber")} maxLength={120} />
      <Input label="Factory" value={value.factory} onChange={field("factory")} maxLength={120} />
      <Input label="Unit / area" value={value.unit} onChange={field("unit")} maxLength={120} />
      <Input label="Floor" value={value.floor} onChange={field("floor")} maxLength={80} />
      <Input label="Department" value={value.department} onChange={field("department")} maxLength={120} />
      <Input label="Location" value={value.location} onChange={field("location")} maxLength={240} />
      <Input label="Installation date" type="date" value={value.installedAt} onChange={field("installedAt")} />
      <Input label="Criticality (1–5)" type="number" min={1} max={5} value={value.criticality} onChange={field("criticality")} />
      <Input label="Machine description" value={value.description} onChange={field("description")} maxLength={400} />
    </div>
  );
}
