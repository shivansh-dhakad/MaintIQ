import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileDown, FileImage, Link2, Loader2, Printer, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiClientError } from "../../lib/api";
import {
  downloadMachineQr,
  downloadMachineQrLabel,
  fetchMachineQrPng,
  getMachineQrIdentity,
  printMachineQrLabel,
  rotateMachineQrIdentity,
} from "../../lib/qr";
import type { Machine } from "../../lib/workspace";
import { MechPanel } from "../engineer/Mech";
import { Badge, Button, ErrorState, LoadingIndicator } from "../ui";

type BusyAction = "png" | "pdf" | "print" | "rotate" | null;

/**
 * QR identity management for one machine. The identity already exists: this panel shows the
 * stored label and offers re-download, print and an explicit rotation. Downloads never change
 * the token.
 */
export function MachineQrPanel({ machine }: { machine: Machine }) {
  const queryClient = useQueryClient();
  const identityQuery = useQuery({
    queryKey: ["machine-qr", machine.id],
    queryFn: ({ signal }) => getMachineQrIdentity(machine.id, signal),
  });
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);

  useEffect(() => {
    if (!identityQuery.data) return;
    const controller = new AbortController();
    let url: string | null = null;
    setImageError(null);
    void fetchMachineQrPng(machine.id, false, controller.signal)
      .then((blob) => {
        url = URL.createObjectURL(blob);
        setImageUrl(url);
      })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setImageError(reason instanceof ApiClientError ? reason.message : "The QR image could not be loaded.");
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [identityQuery.data, machine.id]);

  async function run(action: Exclude<BusyAction, null>, task: () => Promise<void>, success: string) {
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      await task();
      setNotice(success);
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "The QR action could not be completed.");
    } finally {
      setBusy(null);
    }
  }

  function rotate() {
    setConfirmRotate(false);
    void run("rotate", async () => {
      await rotateMachineQrIdentity(machine.id);
      await queryClient.invalidateQueries({ queryKey: ["machine-qr", machine.id] });
    }, "A new QR identity was issued. Replace the printed label on the machine.");
  }

  async function copyScanLink() {
    const url = identityQuery.data?.qrUrl;
    if (!url) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Scan link copied.");
    } catch {
      setError("The scan link could not be copied. Copy it from the label download instead.");
    }
  }

  const identity = identityQuery.data;

  return (
    <MechPanel
      title="QR identification"
      subtitle="Opaque FERON identity tag. Always resolves to the live machine profile."
      actions={identity ? <Badge tone="success">Registered · v{identity.qrVersion}</Badge> : undefined}
    >
      {identityQuery.isPending ? <LoadingIndicator label="Loading QR identity" /> : identityQuery.isError ? (
        <ErrorState
          title="QR identity unavailable"
          description="The label for this machine could not be loaded."
          action={<Button variant="secondary" onClick={() => void identityQuery.refetch()}>Retry</Button>}
        />
      ) : (
        <>
          {notice ? <p className="workspace-success" role="status">{notice}</p> : null}
          {error ? <p className="workspace-error" role="alert">{error}</p> : null}
          <div className="qr-panel">
            <figure className="qr-panel__label">
              <div className="qr-panel__label-head">
                <span className="qr-panel__brand">FERON</span>
                <span className="qr-panel__brand-note">Machine identification</span>
              </div>
              <div className="qr-panel__code">
                {imageUrl ? (
                  <img src={imageUrl} alt={`QR label for ${machine.name}`} width={220} height={220} />
                ) : imageError ? (
                  <p className="workspace-muted">{imageError}</p>
                ) : (
                  <Loader2 size={26} className="spinner-icon" aria-hidden="true" />
                )}
              </div>
              <figcaption className="qr-panel__label-id">
                <strong>{machine.name}</strong>
                <span>{machine.externalId ?? "Plant ID not recorded"}</span>
                <span className="qr-panel__instruction">Scan to View Machine Details</span>
              </figcaption>
            </figure>

            <div className="qr-panel__actions">
              <div className="row">
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label="Download QR image as PNG"
                  leadingIcon={<FileImage size={15} aria-hidden="true" />}
                  loading={busy === "png"}
                  onClick={() => void run("png", () => downloadMachineQr(machine), "QR image downloaded.")}
                >
                  PNG
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label="Download printable PDF label"
                  leadingIcon={<FileDown size={15} aria-hidden="true" />}
                  loading={busy === "pdf"}
                  onClick={() => void run("pdf", () => downloadMachineQrLabel(machine), "Printable label downloaded.")}
                >
                  PDF
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label="Print label"
                  leadingIcon={<Printer size={15} aria-hidden="true" />}
                  loading={busy === "print"}
                  onClick={() => void run("print", () => printMachineQrLabel(machine), "Print dialog opened.")}
                >
                  Print
                </Button>
              </div>

              {confirmRotate ? (
                <div className="stack">
                  <p className="workspace-muted">Rotation is only for a lost, damaged or compromised label. The old label stops working immediately.</p>
                  <div className="row">
                    <Button
                      variant="danger"
                      size="sm"
                      leadingIcon={<RefreshCw size={14} aria-hidden="true" />}
                      loading={busy === "rotate"}
                      onClick={rotate}
                    >
                      Confirm new identity
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmRotate(false)}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <div className="mp-qr__footer">
                  <button type="button" className="mp-qr__link" onClick={() => void copyScanLink()}>
                    <Link2 size={13} aria-hidden="true" /> Copy scan link
                  </button>
                  <button type="button" className="mp-qr__link mp-qr__link--muted" onClick={() => setConfirmRotate(true)}>
                    <RefreshCw size={13} aria-hidden="true" /> Rotate QR
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </MechPanel>
  );
}
