import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, ClipboardList, Eye, FileSpreadsheet, FileText, FileUp, ListChecks, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { z } from "zod";
import { useAuth } from "../auth/AuthProvider";
import { Badge, Button, Card, EmptyState, ErrorState, HoldButton, Input, LoadingIndicator, PageHeader, ResponsiveContainer, Select } from "../components/ui";
import { ApiClientError, apiMutate } from "../lib/api";
import { DocumentSchema, MachineSchema, getData, uploadData, type KnowledgeDocument } from "../lib/workspace";

const DocumentListSchema = z.object({ items: z.array(DocumentSchema), total: z.number() });
const MachineListSchema = z.object({ items: z.array(MachineSchema) });
const DocumentDetailSchema = DocumentSchema.extend({
  chunks: z.array(z.object({ id: z.string(), chunkIndex: z.number(), content: z.string() }).passthrough()).default([]),
});
const UploadSchema = z.object({
  ...DocumentSchema.shape,
  ingestion: z.object({ documentId: z.string(), status: z.string(), checksum: z.string().nullable().optional(), chunks: z.number().optional(), error: z.string().nullable().optional() }),
}).passthrough();
const SearchResultSchema = z.object({
  results: z.array(z.object({
    content: z.string(),
    score: z.number(),
    citation: z.object({
      documentId: z.string(),
      documentTitle: z.string(),
      pageNumber: z.number().nullable().optional(),
      section: z.string().nullable().optional(),
      revision: z.string().nullable().optional(),
      chunkId: z.string(),
    }).passthrough(),
  }).passthrough()),
  insufficientEvidence: z.boolean(),
  trustBoundary: z.string(),
});
const SearchResponseSchema = z.object({ success: z.literal(true), data: SearchResultSchema }).passthrough();
const DeleteResponseSchema = z.object({ success: z.literal(true) }).passthrough();

const MIME_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  csv: "text/csv",
  html: "text/html",
  htm: "text/html",
};

const DOCUMENT_TYPES = [
  "Technical manual",
  "Standard operating procedure",
  "Maintenance procedure",
  "Troubleshooting guide",
  "Inspection checklist",
  "Datasheet",
];

const CATEGORY_LABELS: Record<string, string> = {
  ELECTRIC_MOTOR: "Electric motor",
  ROLLING_BEARING: "Rolling bearing",
  OTHER: "Other equipment",
};

type Chunk = { key: string; label: string; text: string };
type Scope = { kind: "general" | "category" | "machine"; machineId?: string; machineName?: string; category?: string };

function documentMime(file: File): string {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_TYPES[extension] ?? file.type;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function scopeOf(doc: KnowledgeDocument): Scope {
  const meta = recordOf(doc.metadata);
  const kind = meta["scopeKind"];
  const text = (key: string) => (typeof meta[key] === "string" ? (meta[key] as string) : undefined);
  if (kind === "machine") return { kind, machineId: text("machineId"), machineName: text("machineName"), category: text("machineCategory") };
  if (kind === "category") return { kind, category: text("machineCategory") };
  return { kind: "general" };
}

function scopeLabel(scope: Scope): string {
  if (scope.kind === "machine") return scope.machineName ?? "Specific machine";
  if (scope.kind === "category") return `All ${(CATEGORY_LABELS[scope.category ?? ""] ?? "equipment").toLowerCase()}s`;
  return "All machines";
}

function typeIcon(type: string): ReactNode {
  const t = type.toLowerCase();
  if (t.includes("procedure") || t.includes("sop") || t.includes("checklist")) return <ListChecks size={18} aria-hidden="true" />;
  if (t.includes("datasheet") || t.includes("spec")) return <FileSpreadsheet size={18} aria-hidden="true" />;
  if (t.includes("troubleshoot")) return <ClipboardList size={18} aria-hidden="true" />;
  return <BookOpen size={18} aria-hidden="true" />;
}

export function KnowledgeExplorerPage() {
  const { activeOrganization, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = hasPermission("documents:write");
  const canDelete = hasPermission("documents:delete");
  const orgId = activeOrganization?.organizationId;

  const query = useQuery({
    queryKey: ["workspace", "documents", orgId],
    queryFn: ({ signal }) => getData("/documents?page=1&pageSize=100", DocumentListSchema, signal),
  });
  const machinesQuery = useQuery({
    queryKey: ["workspace", "machines", orgId],
    queryFn: ({ signal }) => getData("/machines?page=1&pageSize=100", MachineListSchema, signal),
  });
  const machines = useMemo(() => machinesQuery.data?.items.filter((machine) => !machine.archivedAt) ?? [], [machinesQuery.data?.items]);

  const [showUpload, setShowUpload] = useState(false);
  const [title, setTitle] = useState("");
  const [documentType, setDocumentType] = useState(DOCUMENT_TYPES[0] ?? "Technical manual");
  const [appliesTo, setAppliesTo] = useState("general");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  const [searchText, setSearchText] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<z.infer<typeof SearchResultSchema> | null>(null);

  const [textFilter, setTextFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const machineParam = searchParams.get("machine") ?? "";
  const [machineFilter, setMachineFilter] = useState(machineParam);

  const [review, setReview] = useState<{ doc: KnowledgeDocument; chunks: Chunk[]; loading: boolean; error?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setMachineFilter(machineParam);
    setResults(null);
  }, [machineParam]);

  const machineParamName = machinesQuery.data?.items.find((item) => item.id === machineParam)?.name;

  /** The machine filter is kept in the URL, so a link from a machine profile can scope the library. */
  function applyMachineFilter(value: string) {
    setMachineFilter(value);
    const next = new URLSearchParams(searchParams);
    if (value) next.set("machine", value);
    else next.delete("machine");
    setSearchParams(next, { replace: true });
  }

  const appliesOptions = useMemo(() => [
    { value: "general", label: "All machines (general)" },
    ...Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value: `category:${value}`, label: `All ${label.toLowerCase()}s` })),
    ...machines.map((machine) => ({ value: `machine:${machine.id}`, label: `Machine: ${machine.name}` })),
  ], [machines]);

  const typeOptions = useMemo(() => {
    const types = [...new Set((query.data?.items ?? []).map((doc) => doc.documentType))].sort();
    return [{ value: "", label: "All types" }, ...types.map((type) => ({ value: type, label: type }))];
  }, [query.data?.items]);

  const filteredDocs = useMemo(() => {
    const needle = textFilter.trim().toLowerCase();
    return (query.data?.items ?? []).filter((doc) => {
      const scope = scopeOf(doc);
      if (typeFilter && doc.documentType !== typeFilter) return false;
      if (categoryFilter && scope.category !== categoryFilter) return false;
      if (machineFilter && scope.machineId !== machineFilter) return false;
      if (needle && !`${doc.title} ${doc.documentType} ${scopeLabel(scope)}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [query.data?.items, textFilter, typeFilter, categoryFilter, machineFilter]);

  function scopeMetadata(): Record<string, unknown> {
    if (appliesTo.startsWith("category:")) return { scopeKind: "category", machineCategory: appliesTo.slice(9) };
    if (appliesTo.startsWith("machine:")) {
      const machine = machines.find((item) => item.id === appliesTo.slice(8));
      if (machine) return { scopeKind: "machine", machineId: machine.id, machineName: machine.name, machineCategory: machine.category };
    }
    return { scopeKind: "general" };
  }

  async function uploadDocument(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!file || !title.trim()) {
      setError("Enter a document title and choose a file.");
      return;
    }
    const mime = documentMime(file);
    if (!Object.values(MIME_TYPES).includes(mime)) {
      setError("Supported document formats are PDF, DOCX, CSV, and HTML.");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError("The selected document is larger than 20 MB.");
      return;
    }
    const uploadFile = new File([file], file.name, { type: mime });
    setUploading(true);
    setUploadProgress(0);
    try {
      const response = await uploadData("/documents/ingest", uploadFile, {
        schema: UploadSchema,
        extraHeaders: {
          "x-document-title": encodeURIComponent(title.trim()),
          "x-document-type": encodeURIComponent(documentType),
          "x-file-name": encodeURIComponent(file.name),
          "x-file-content-type": mime,
          "x-document-metadata": encodeURIComponent(JSON.stringify({ originalFileName: file.name, ...scopeMetadata() })),
        },
        onUploadProgress: setUploadProgress,
        timeoutMs: 120_000,
      });
      setNotice(`Document ingested as revision ${response.version} with ${response.ingestion.chunks ?? 0} searchable chunks.`);
      setTitle("");
      setFile(null);
      setShowUpload(false);
      await queryClient.invalidateQueries({ queryKey: ["workspace", "documents"] });
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "The document could not be uploaded.");
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  }

  async function searchDocuments(event: FormEvent) {
    event.preventDefault();
    if (searchText.trim().length < 3) {
      setError("Enter at least three characters to search.");
      return;
    }
    setSearching(true);
    setError(null);
    setResults(null);
    try {
      const response = await apiMutate("POST", "/documents/search", {
        schema: SearchResponseSchema,
        body: { query: searchText.trim(), ...(machineFilter ? { machineId: machineFilter } : {}) },
        timeoutMs: 30_000,
      });
      setResults(response.data);
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "Knowledge search could not be completed.");
    } finally {
      setSearching(false);
    }
  }

  async function openReview(doc: KnowledgeDocument) {
    setError(null);
    setReview({ doc, chunks: [], loading: true });
    try {
      const detail = await getData(`/documents/${doc.id}`, DocumentDetailSchema);
      let chunks: Chunk[] = detail.chunks.map((chunk) => ({ key: chunk.id, label: `Chunk ${chunk.chunkIndex + 1}`, text: chunk.content }));
      if (!chunks.length && doc.storageKey?.startsWith("rag:")) {
        const response = await apiMutate("POST", "/documents/search", {
          schema: SearchResponseSchema,
          body: { query: doc.title, metadataFilters: { document_id: doc.storageKey.slice(4) } },
          timeoutMs: 30_000,
        });
        chunks = response.data.results.map((item, index) => ({
          key: item.citation.chunkId,
          label: `Chunk ${index + 1}${item.citation.pageNumber ? ` · page ${item.citation.pageNumber}` : ""}${item.citation.section ? ` · ${item.citation.section}` : ""}`,
          text: item.content,
        }));
      }
      setReview({ doc, chunks, loading: false });
    } catch (reason) {
      setReview({ doc, chunks: [], loading: false, error: reason instanceof ApiClientError ? reason.message : "Document content could not be loaded." });
    }
  }

  async function deleteDocument(doc: KnowledgeDocument) {
    setError(null);
    try {
      await apiMutate("DELETE", `/documents/${doc.id}`, { schema: DeleteResponseSchema });
      setNotice(`Deleted "${doc.title}".`);
      if (review?.doc.id === doc.id) setReview(null);
      await queryClient.invalidateQueries({ queryKey: ["workspace", "documents"] });
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "Document could not be deleted.");
    }
  }

  const reviewScope = review ? scopeOf(review.doc) : null;

  return (
    <ResponsiveContainer size="wide" className="admin-board">
      <PageHeader
        eyebrow={`Organization knowledge · ${query.data?.items.length ?? 0} documents indexed`}
        title="Knowledge explorer"
        description="Search indexed manuals, maintenance procedures, and datasheets by equipment or bearing specification."
        actions={canWrite ? <Button leadingIcon={<FileUp size={16} aria-hidden="true" />} onClick={() => setShowUpload((open) => !open)}>{showUpload ? "Close upload" : "Upload document"}</Button> : undefined}
      />

      <div className="stack">
        {notice ? <p className="workspace-success" role="status">{notice}</p> : null}
        {error ? <p className="workspace-error" role="alert">{error}</p> : null}
        {machineParam ? (
          <div className="workspace-callout row" role="status" style={{ justifyContent: "space-between", gap: "var(--space-3)" }}>
            <span>Showing only documents linked to <strong>{machineParamName ?? "this machine"}</strong>.</span>
            <Button size="sm" variant="secondary" onClick={() => applyMachineFilter("")}>Show all documents</Button>
          </div>
        ) : null}

        {showUpload && canWrite ? (
          <Card title="Upload a knowledge document">
            <form className="stack" onSubmit={(event) => void uploadDocument(event)}>
              <div className="workspace-form-grid">
                <Input label="Document title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={240} required />
                <Select label="Document type" value={documentType} options={DOCUMENT_TYPES.map((type) => ({ value: type, label: type }))} onChange={(event) => setDocumentType(event.target.value)} />
                <Select label="Applies to" value={appliesTo} options={appliesOptions} onChange={(event) => setAppliesTo(event.target.value)} hint="Choose a machine, a machine type, or all machines." />
              </div>
              <label className="field">
                <span className="field__label">File</span>
                <input className="control workspace-file-input" type="file" accept=".pdf,.docx,.csv,.html,.htm,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/csv,text/html" onChange={(event) => setFile(event.target.files?.[0] ?? null)} disabled={uploading} />
                <span className="field__hint">PDF, DOCX, CSV, or HTML, up to 20 MB. Content is sent to the organization-scoped intelligence service for indexing.</span>
              </label>
              {file ? <p className="workspace-file-summary"><FileUp size={15} aria-hidden="true" />{file.name} · {(file.size / 1024).toFixed(0)} KB</p> : null}
              {uploading && uploadProgress !== null ? <div className="workspace-upload-progress" role="status"><progress max={100} value={uploadProgress} aria-label="Document upload progress" /><span>{uploadProgress === 100 ? "Upload complete · indexing document…" : `Uploading document · ${uploadProgress}%`}</span></div> : null}
              <div className="row">
                <Button type="submit" loading={uploading} disabled={!file || !title.trim()}>{uploading ? "Uploading and indexing…" : "Upload and index"}</Button>
                <Button variant="ghost" onClick={() => setShowUpload(false)}>Cancel</Button>
              </div>
            </form>
          </Card>
        ) : null}

        <Card title="Search indexed content">
          <form className="search-inline" onSubmit={(event) => void searchDocuments(event)}>
            <Input label="Question or phrase" value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Search indexed content (e.g. bearing lubrication inspection interval)…" />
            <Button type="submit" loading={searching} disabled={searchText.trim().length < 3} leadingIcon={<Search size={16} aria-hidden="true" />}>Search</Button>
          </form>
          {machineFilter ? (
            <p className="workspace-muted row" style={{ justifyContent: "space-between", gap: "var(--space-3)", marginTop: "var(--space-2)" }}>
              <span>Search is limited to documents linked to <strong>{machines.find((item) => item.id === machineFilter)?.name ?? "this machine"}</strong>.</span>
              <button type="button" className="pub-footer__link" onClick={() => applyMachineFilter("")}>Search all documents</button>
            </p>
          ) : null}
          <div className="admin-toolbar" style={{ marginTop: "var(--space-3)" }}>
            <Select label="Document type" value={typeFilter} options={typeOptions} onChange={(event) => setTypeFilter(event.target.value)} />
            <Select label="Machine type" value={categoryFilter} options={[{ value: "", label: "All machine types" }, ...Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label }))]} onChange={(event) => setCategoryFilter(event.target.value)} />
            <Select label="Machine" value={machineFilter} options={[{ value: "", label: "All machines" }, ...machines.map((machine) => ({ value: machine.id, label: machine.name }))]} onChange={(event) => applyMachineFilter(event.target.value)} />
          </div>
          {results ? (
            <div className="stack workspace-search-results" aria-live="polite" style={{ marginTop: "var(--space-3)" }}>
              {results.insufficientEvidence ? <p className="workspace-callout">No sufficiently relevant source was retrieved. Do not treat the absence of a match as proof.</p> : null}
              {results.results.map((result) => (
                <article className="workspace-evidence-card" key={result.citation.chunkId}>
                  <div className="workspace-card-heading"><FileText size={16} aria-hidden="true" /><strong>{result.citation.documentTitle}</strong><Badge tone="info">score {result.score.toFixed(2)}</Badge></div>
                  <p>{result.content}</p>
                  <small>{result.citation.pageNumber ? `Page ${result.citation.pageNumber} · ` : ""}{result.citation.section ?? "Document section"} · rev {result.citation.revision ?? "—"}</small>
                </article>
              ))}
              <p className="workspace-footnote">{results.trustBoundary}</p>
            </div>
          ) : null}
        </Card>

        <div className={review ? "kx-layout kx-layout--open" : "kx-layout"}>
          <Card title={`Document library (${filteredDocs.length})`} headerAction={<BookOpen size={18} aria-hidden="true" />}>
            <label className="workspace-search">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Search documents</span>
              <input className="control" value={textFilter} onChange={(event) => setTextFilter(event.target.value)} placeholder="Search documents, types or machines" />
            </label>
            {query.isPending ? <LoadingIndicator label="Loading organization documents" /> : query.isError ? (
              <ErrorState title="Documents unavailable" description="Try again to load the document library." action={<Button variant="secondary" onClick={() => void query.refetch()}>Retry</Button>} />
            ) : filteredDocs.length ? (
              <div className="kx-grid" style={{ marginTop: "var(--space-3)" }}>
                {filteredDocs.map((doc) => {
                  const scope = scopeOf(doc);
                  return (
                    <article className={`kx-card${review?.doc.id === doc.id ? " is-selected" : ""}`} key={doc.id}>
                      <div className="kx-card__head">
                        <span className="kx-card__icon">{typeIcon(doc.documentType)}</span>
                        <div>
                          <h3 className="kx-card__title">{doc.title}</h3>
                          <p className="kx-card__meta">{scopeLabel(scope)} · Rev {doc.version} · {doc.createdAt ? new Date(doc.createdAt).toLocaleDateString() : "Date unavailable"}</p>
                        </div>
                      </div>
                      <div className="kx-card__tags">
                        <span className="admin-tag">{doc.documentType}</span>
                        <Badge tone={doc.ingestionStatus === "READY" ? "success" : doc.ingestionStatus === "FAILED" ? "danger" : "warning"}>{doc.ingestionStatus}</Badge>
                      </div>
                      <div className="kx-card__actions" style={{ flexWrap: "nowrap" }}>
                        <Button size="sm" variant="secondary" leadingIcon={<Eye size={14} aria-hidden="true" />} onClick={() => void openReview(doc)}>Review</Button>
                        {canDelete ? (
                          <HoldButton
                            size="sm"
                            radius={8}
                            holdTime={1200}
                            resetAfter={600}
                            backgroundColor="var(--color-danger-bg)"
                            textColor="var(--color-danger)"
                            fillColor="var(--color-danger)"
                            fillTextColor="#ffffff"
                            icon={<Trash2 size={14} aria-hidden="true" />}
                            doneIcon={<Check size={14} aria-hidden="true" />}
                            doneLabel="Deleted"
                            onTap={() => setNotice("Press and hold the button to delete a document.")}
                            onHold={() => void deleteDocument(doc)}
                          >
                            Hold to delete
                          </HoldButton>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <EmptyState title={typeFilter || categoryFilter || machineFilter ? "No matching documents" : "No documents indexed"} description="Upload manuals, procedures and datasheets, and tag them to a machine or machine type." />
            )}
          </Card>

          {review ? (
            <div className="kx-review">
              <Card title="Document review" headerAction={<Button size="sm" variant="ghost" onClick={() => setReview(null)}><X size={16} aria-hidden="true" /></Button>}>
                <div className="stack">
                  <div className="row">
                    <Badge tone="neutral">{review.doc.documentType}</Badge>
                    {reviewScope ? <Badge tone={reviewScope.kind === "machine" ? "info" : "neutral"}>{scopeLabel(reviewScope)}</Badge> : null}
                    <Badge tone="neutral">Revision {review.doc.version}</Badge>
                  </div>
                  {review.loading ? <LoadingIndicator label="Loading document content" /> : review.error ? (
                    <p className="workspace-error" role="alert">{review.error}</p>
                  ) : review.chunks.length ? (
                    <div className="kx-chunks">
                      {review.chunks.map((chunk) => (
                        <div className="kx-chunk" key={chunk.key}><small>{chunk.label}</small><p>{chunk.text}</p></div>
                      ))}
                    </div>
                  ) : (
                    <EmptyState title="No indexed content" description="No indexed passages are available for this document revision." />
                  )}
                </div>
              </Card>
            </div>
          ) : null}
        </div>
      </div>
    </ResponsiveContainer>
  );
}