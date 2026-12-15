import type { Update } from "../chat/blocks";
import type { UsageTotals } from "./transcript";

export type AgentEvent =
  | { type: "text-delta"; text: string }
  | { type: "reasoning-delta"; text: string }
  | { type: "tool-call"; toolCallId: string; toolName: string; input: unknown }
  | {
      type: "tool-result";
      toolCallId: string;
      toolName: string;
      output: unknown;
    }
  | { type: "tool-error"; toolCallId: string; toolName: string; error: string }
  | { type: "usage"; turn: number; usage: UsageTotals; totals: UsageTotals }
  // `text` is the final answer, so a caller can read the result off this one
  // line instead of reassembling deltas; empty if the run ended on a tool call
  // or error. `finishReason` is the model's stop reason for the run's last
  // request — "tool-calls" means the task is still in flight.
  | {
      type: "done";
      totals: UsageTotals;
      text: string;
      finishReason?: string;
      turn: number;
    }
  | { type: "error"; error: string; contextLimit?: true };

export type ResponseEvent =
  | Update
  | { type: "conversation"; conversationId: string }
  | { type: "heartbeat" }
  | Extract<AgentEvent, { type: "usage" | "error" }>
  | (Extract<AgentEvent, { type: "done" }> & {
      status?: "completed" | "failed";
    });

// A headless run's entire stdout: one structured object instead of the event
// stream, which downstream steps don't need — the full trail is in the
// transcript. `status` is the loop state: "running" — the run ended on tool
// calls and the self-loop should trigger another run; "done" — the answer is in
// `text`; "error" — the run failed, was cut off, or spent its maxSteps budget
// (details on `error`). `turn` counts model requests across the whole
// conversation — for a self-looped agent, the iteration number.
export type AgentRunResult = {
  type: "agent-run";
  status: "running" | "done" | "error";
  conversationId: string;
  turn: number;
  text: string;
  error?: string;
  totals: UsageTotals;
};
