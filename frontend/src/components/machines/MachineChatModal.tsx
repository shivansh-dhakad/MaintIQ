import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/AuthProvider";
import { ApiClientError } from "../../lib/api";
import { abstainedFrom, citationsFrom, loadMachineChat, saveMachineChat, type ChatMessage, type ChatThread } from "../../lib/chat";
import { createInvestigation, runInvestigationQuery } from "../../lib/investigation-client";
import type { Machine } from "../../lib/workspace";
import { Badge, Button, LoadingIndicator, Modal } from "../ui";

const SUGGESTIONS = [
  "What should I inspect first?",
  "Summarise the latest diagnostic for this machine.",
  "Which manual covers this machine?",
];

const COPY: Record<ChatThread, { title: string; greeting: (name: string, machine: string) => string }> = {
  INVESTIGATION: {
    title: "Investigation workspace",
    greeting: (_name, machine) => `Investigation workspace for ${machine}. Describe the problem or ask a question. Every answer comes from the linked manuals and maintenance records, with its sources.`,
  },
  ASSISTANT: {
    title: "FERON assistant",
    greeting: (name, machine) => `Hello ${name}. I am the FERON assistant for ${machine}. Ask me about manuals, symptoms or service history. Every answer cites the source it uses.`,
  },
};

/**
 * Machine chat for one engineer. An investigation and an assistant answer both use the
 * existing investigation workflow; this window keeps the conversation, which the server
 * saves per machine, user and thread.
 */
export function MachineChatModal({
  machine,
  thread,
  open,
  onClose,
}: {
  machine: Machine;
  thread: ChatThread;
  open: boolean;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<ChatMessage[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const historyQuery = useQuery({
    queryKey: ["machine-chat", machine.id, thread],
    queryFn: ({ signal }) => loadMachineChat(machine.id, thread, signal),
    enabled: open,
  });

  const messages = [...(historyQuery.data ?? []), ...pending];
  const firstName = (user?.fullName ?? "").split(/\s+/)[0] || "engineer";
  const copy = COPY[thread];

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDraft("");
    setPending([]);
  }, [open]);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages.length, running, open]);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || running) return;
    setError(null);
    setDraft("");
    setRunning(true);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      thread,
      role: "USER",
      content: text,
      metadata: null,
      createdAt: new Date().toISOString(),
    };
    setPending([optimistic]);
    try {
      // Persist the question as soon as it is sent, so history survives a failed run.
      const userSaved = await saveMachineChat(machine.id, { thread, message: text, role: "USER" });
      setPending([]);
      queryClient.setQueryData<ChatMessage[]>(["machine-chat", machine.id, thread], (old) => [...(old ?? []), ...userSaved.messages]);

      const created = await createInvestigation(machine.id, text.slice(0, 240));
      await runInvestigationQuery(created.id, text);
      const saved = await saveMachineChat(machine.id, { thread, message: text, role: "ASSISTANT", investigationId: created.id });
      queryClient.setQueryData<ChatMessage[]>(["machine-chat", machine.id, thread], (old) => [...(old ?? []), ...saved.messages]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace", "machine-history", machine.id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace", "investigations"] }),
      ]);
    } catch (reason) {
      setPending([]);
      setDraft(text);
      setError(reason instanceof ApiClientError ? reason.message : "The question could not be completed. Try again.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={copy.title}
      overlayClassName="overlay--blur"
      dialogClassName="dialog--chat"
    >
      <div className="mp-chat">
        <div className="mp-chat__meta">
          <span><Sparkles size={14} aria-hidden="true" /> {machine.name}</span>
          <span className="workspace-muted">History is saved for your account and this machine.</span>
        </div>

        <div className="mp-chat__log" ref={logRef} role="log" aria-live="polite">
          {historyQuery.isPending ? <LoadingIndicator label="Loading conversation" /> : null}
          {historyQuery.isError ? (
            <p className="workspace-error" role="alert">The saved conversation could not be loaded.</p>
          ) : null}
          {!historyQuery.isPending && messages.length === 0 ? (
            <div className="mp-chat__bubble mp-chat__bubble--assistant">
              <p>{copy.greeting(firstName, machine.name)}</p>
            </div>
          ) : null}
          {messages.map((message) => {
            const cites = message.role === "ASSISTANT" ? citationsFrom(message.metadata) : [];
            const abstained = message.role === "ASSISTANT" && abstainedFrom(message.metadata);
            return (
              <div
                key={message.id}
                className={message.role === "USER" ? "mp-chat__bubble mp-chat__bubble--user" : "mp-chat__bubble mp-chat__bubble--assistant"}
              >
                {message.role === "ASSISTANT" && abstained ? <Badge tone="warning">Insufficient evidence</Badge> : null}
                <p className="mp-chat__text">{message.content}</p>
                {cites.length ? (
                  <ul className="mp-chat__cites">
                    {cites.map((cite, index) => (
                      <li key={`${message.id}-${index}`}>
                        <FileText size={12} aria-hidden="true" />
                        <span>
                          {cite.documentTitle ?? "Technical document"}
                          {cite.page ? ` · page ${cite.page}` : ""}
                          {cite.section ? ` · ${cite.section}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
          {running ? (
            <div className="mp-chat__bubble mp-chat__bubble--assistant">
              <p className="workspace-muted">Searching manuals, procedures and maintenance history…</p>
            </div>
          ) : null}
        </div>

        {error ? <p className="workspace-error" role="alert">{error}</p> : null}

        <div className="mp-chat__suggestions" role="group" aria-label="Suggested questions">
          {SUGGESTIONS.map((suggestion) => (
            <button key={suggestion} type="button" className="mp-chat__suggestion" onClick={() => setDraft(suggestion)}>
              {suggestion}
            </button>
          ))}
        </div>

        <form className="mp-chat__composer" onSubmit={(event) => void send(event)}>
          <label className="field">
            <span className="sr-only">Message</span>
            <textarea
              className="control workspace-textarea"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={2}
              maxLength={4000}
              placeholder={`Ask about ${machine.name}…`}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
          </label>
          <Button type="submit" loading={running} disabled={!draft.trim()} leadingIcon={<Send size={15} aria-hidden="true" />}>
            Send
          </Button>
        </form>
        <p className="workspace-footnote">Answers provide guidance only. A qualified engineer confirms the fault after inspection.</p>
      </div>
    </Modal>
  );
}
