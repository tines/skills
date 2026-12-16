import type { Block } from "../chat/blocks";
import { appendFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import type { AgentEvent } from "./events";
import { dirname } from "node:path";
import type { LanguageModelUsage, ModelMessage } from "ai";

export type UsageTotals = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
};

export type Start = {
  kind: "start";
  at: number;
  requestId: string;
  runId?: string;
  message: string | null;
  context?: unknown;
};

export type TranscriptRecord =
  | Start
  | { kind: "title"; title: string }
  | { kind: "block"; block: Block; requestId: string; at: number }
  | { kind: "append"; text: string }
  | {
      kind: "end";
      requestId: string;
      at: number;
      status: "running" | "completed" | "failed" | "interrupted";
      error?: string;
      result?: Extract<AgentEvent, { type: "done" }>;
    }
  | { kind: "message"; at: number; message: ModelMessage }
  | {
      kind: "request";
      at: number;
      turn: number;
      messages: ModelMessage[];
      usage: UsageTotals;
    };

export function* lines(data: Buffer, offset = 0) {
  for (let i = 0; i < data.length;) {
    const end = data.indexOf(10, i);
    // A killed writer can leave the last JSON line incomplete.
    if (end === -1) break;
    const record: TranscriptRecord = JSON.parse(data.toString("utf8", i, end));
    yield { record, from: offset + i, to: offset + end + 1 };
    i = end + 1;
  }
}

export function recordsIn(data: Buffer) {
  return Array.from(lines(data), ({ record }) => record);
}

export function appendRecord(path: string, record: TranscriptRecord) {
  appendFileSync(path, JSON.stringify(record) + "\n");
}

export function emptyUsage(): UsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
  };
}

// Capture the whole usage object — cache-read, cache-write, and reasoning
// tokens are each priced differently and easy to undercount.
export function normaliseUsage(usage: LanguageModelUsage): UsageTotals {
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    totalTokens: usage.totalTokens ?? 0,
    cacheReadTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
  };
}

export function addUsage(totals: UsageTotals, turn: UsageTotals): void {
  totals.inputTokens += turn.inputTokens;
  totals.outputTokens += turn.outputTokens;
  totals.totalTokens += turn.totalTokens;
  totals.cacheReadTokens += turn.cacheReadTokens;
  totals.cacheWriteTokens += turn.cacheWriteTokens;
  totals.reasoningTokens += turn.reasoningTokens;
}

export async function readHistory(path: string) {
  const records = existsSync(path) ? recordsIn(readFileSync(path)) : [];
  const messages: ModelMessage[] = [];
  let steps = 0;
  for (const record of records) {
    if (record.kind === "message") messages.push(record.message);
    if (record.kind === "request") {
      messages.push(...record.messages);
      steps = record.turn;
    }
  }
  return { messages, steps };
}

export type TranscriptWriter = ReturnType<typeof transcriptWriter>;

// Records each model request as it finishes, so a step reading the transcript
// on the live `conversations` volume sees the turn so far. The caller’s message
// goes in with the first request that produced messages, because a request
// rejected for context length must leave it out.
export function transcriptWriter({
  path,
  userMessage,
  startedAt,
  startTurn,
}: {
  path: string;
  userMessage: ModelMessage | null;
  startedAt: number;
  startTurn: number;
}) {
  let pendingUserMessage = userMessage;
  let turn = startTurn;
  let written: Promise<void> = Promise.resolve();
  return {
    step(messages: ModelMessage[], usage: LanguageModelUsage): Promise<void> {
      written = written.then(() => {
        mkdirSync(dirname(path), { recursive: true });
        const user = messages.length > 0 ? pendingUserMessage : null;
        appendRecord(path, {
          kind: "request",
          at: Date.now(),
          turn: ++turn,
          messages: user ? [user, ...messages] : messages,
          usage: normaliseUsage(usage),
        });
        if (user) pendingUserMessage = null;
      });
      return written;
    },
    async finish({ keepUserMessage }: { keepUserMessage: boolean }) {
      await written;
      if (keepUserMessage && pendingUserMessage) {
        mkdirSync(dirname(path), { recursive: true });
        appendRecord(path, {
          kind: "message",
          at: startedAt,
          message: pendingUserMessage,
        });
        pendingUserMessage = null;
      }
    },
  };
}
