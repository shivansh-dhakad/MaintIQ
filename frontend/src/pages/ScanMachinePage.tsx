import { ScanLine, Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { QrScanner } from "../components/machines/QrScanner";
import { Button, Card, EmptyState, LoadingIndicator, ResponsiveContainer } from "../components/ui";
import { MechHeader, MechPanel } from "../components/engineer/Mech";
import { ApiClientError } from "../lib/api";
import { parseQrPayload, resolveMachineQr } from "../lib/qr";
import { MachineSchema, getData, listSchema } from "../lib/workspace";

const MachineSearchSchema = listSchema(MachineSchema);

/**
 * Scan machine QR. The camera decodes the label, the API validates the token against the
 * signed-in organization, then the browser opens the machine's digital profile. A manual
 * machine ID search covers damaged labels and devices without a camera.
 */
export function ScanMachinePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const linkToken = searchParams.get("t") ?? searchParams.get("token");
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [matches, setMatches] = useState<{ id: string; name: string; externalId?: string | null; location?: string | null }[]>([]);
  const handledRef = useRef(false);

  const identify = useCallback(async (token: string) => {
    if (handledRef.current) return;
    handledRef.current = true;
    setResolving(true);
    setError(null);
    try {
      const machine = await resolveMachineQr(token);
      navigate(`/machines/${machine.machineId}`, { replace: true });
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "The machine could not be identified.");
      setResolving(false);
      handledRef.current = false;
    }
  }, [navigate]);

  useEffect(() => {
    if (!linkToken) return;
    const token = parseQrPayload(linkToken);
    if (!token) {
      setError("This QR code is not a FERON machine label.");
      return;
    }
    void identify(token);
  }, [linkToken, identify]);

  const onDecode = useCallback((text: string) => {
    const token = parseQrPayload(text);
    if (!token) {
      setError("That code is not a FERON machine label. Scan the QR label attached to the machine.");
      return;
    }
    setError(null);
    void identify(token);
  }, [identify]);

  async function searchMachine(event: FormEvent) {
    event.preventDefault();
    const term = manual.trim();
    if (!term) return;
    setSearching(true);
    setSearched(false);
    setError(null);
    setMatches([]);
    try {
      const result = await getData(`/machines?page=1&pageSize=10&search=${encodeURIComponent(term)}`, MachineSearchSchema);
      setMatches(result.items);
      setSearched(true);
    } catch (reason) {
      setError(reason instanceof ApiClientError ? reason.message : "The machine search failed.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <ResponsiveContainer size="wide">
      <MechHeader
        eyebrow="Machine identification"
        meta="Camera scan · organization scoped"
        title="Scan machine QR"
        description="Scan the label on the machine to open its digital profile: specification, diagnostics, maintenance history and investigations."
        actions={<Link className="btn btn--secondary" to="/machines">Machine registry</Link>}
      />
      <div className="mech-board">
        <div className="mech-split">
          <MechPanel title="Scanner" subtitle="The camera stops when you leave this page. Codes are matched against your organization only.">
            {resolving ? (
              <div className="qr-scan__resolving" role="status">
                <LoadingIndicator label="Identifying machine" />
              </div>
            ) : linkToken ? (
              <div className="qr-scan__resolving" role="status">
                <ScanLine size={28} aria-hidden="true" />
                <p className="workspace-muted">
                  {error ?? "Reading the machine label…"}
                </p>
                {error ? <Link className="btn btn--secondary" to="/scan">Open the scanner</Link> : null}
              </div>
            ) : (
              <QrScanner onDecode={onDecode} paused={resolving} />
            )}
            {error && !linkToken ? <p className="workspace-error" role="alert">{error}</p> : null}
          </MechPanel>

          <div className="mech-rail">
            <MechPanel title="Manual machine ID" subtitle="Use the plant ID or the machine name printed on the label.">
              <form className="stack" onSubmit={(event) => void searchMachine(event)}>
                <label className="field">
                  <span className="field__label">Machine ID or name</span>
                  <span className="workspace-search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      className="control"
                      value={manual}
                      onChange={(event) => setManual(event.target.value)}
                      placeholder="FER-MOT-001"
                      autoComplete="off"
                    />
                  </span>
                </label>
                <Button type="submit" loading={searching} disabled={!manual.trim()}>Find machine</Button>
              </form>

              {matches.length ? (
                <ul className="workspace-record-list">
                  {matches.map((machine) => (
                    <li key={machine.id}>
                      <div>
                        <strong>{machine.name}</strong>
                        <small>{machine.externalId ?? "No plant ID"} · {machine.location ?? "Location not set"}</small>
                      </div>
                      <Link className="btn btn--secondary btn--sm" to={`/machines/${machine.id}`}>Open</Link>
                    </li>
                  ))}
                </ul>
              ) : searched ? (
                <EmptyState title="No machine matched" description="Check the plant ID, or ask an administrator whether this machine is registered." />
              ) : null}
            </MechPanel>

            <Card>
              <h2 className="mech-panel__title">Where to find the label</h2>
              <p className="workspace-muted">
                The FERON label is attached to the machine housing. Each label carries the machine name, its plant ID and a QR code.
                If the label is damaged, use the manual search or contact the plant administrator.
              </p>
            </Card>
          </div>
        </div>
      </div>
    </ResponsiveContainer>
  );
}
