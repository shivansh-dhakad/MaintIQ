import { z } from "zod";
import { apiMutate } from "./api";
import { getData } from "./workspace";

/** Saved machine conversations. The server keeps them per organization, machine, user and thread. */

export const CHAT_THREADS = ["INVESTIGATION", "ASSISTANT"] as const;
export type ChatThread = (typeof CHAT_THREADS)[number];

export const ChatMessageSchema = z.object({
  id: z.string(),
  thread: z.enum(CHAT_THREADS),
  role: z.string(),
  content: z.string(),
  metadata: z.unknown().nullable().optional(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

const ChatHistorySchema = z.object({ messages: z.array(ChatMessageSchema) });
const SaveChatSchema = z.object({ messages: z.array(ChatMessageSchema), investigationId: z.string().nullable() });
const SaveChatResponseSchema = z.object({ success: z.literal(true), data: SaveChatSchema }).passthrough();

export const ChatCitationSchema = z.object({
  documentTitle: z.string().nullable(),
  page: z.number().nullable(),
  section: z.string().nullable(),
  sourceType: z.string(),
});
export type ChatCitation = z.infer<typeof ChatCitationSchema>;

/** Reads the citations stored with an assistant answer. */
export function citationsFrom(metadata: unknown): ChatCitation[] {
  if (metadata === null || typeof metadata !== "object") return [];
  const raw = (metadata as Record<string, unknown>)["citations"];
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const parsed = ChatCitationSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** True when the saved answer abstained because the library had too little evidence. */
export function abstainedFrom(metadata: unknown): boolean {
  return metadata !== null && typeof metadata === "object" && (metadata as Record<string, unknown>)["abstained"] === true;
}

export async function loadMachineChat(machineId: string, thread: ChatThread, signal?: AbortSignal): Promise<ChatMessage[]> {
  const data = await getData(`/machines/${machineId}/chat?thread=${thread}`, ChatHistorySchema, signal);
  return data.messages;
}

export async function saveMachineChat(
  machineId: string,
  body: { thread: ChatThread; message: string; role?: "USER" | "ASSISTANT"; investigationId?: string },
): Promise<{ messages: ChatMessage[]; investigationId: string | null }> {
  const response = await apiMutate("POST", `/machines/${machineId}/chat`, { schema: SaveChatResponseSchema, body });
  return response.data;
}
