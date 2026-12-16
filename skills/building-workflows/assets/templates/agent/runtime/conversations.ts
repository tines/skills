import type { Block, Page, TextBlock, ToolBlock } from "../chat/blocks";
import { dlopen } from "bun:ffi";
import {
  closeSync,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { dirname } from "node:path";
import type { AgentEvent, ResponseEvent } from "./events";
import {
  appendRecord,
  lines,
  recordsIn,
  type Start,
  type TranscriptRecord,
} from "./transcript";

const {
  symbols: { flock },
} = dlopen(
  process.platform === "darwin" ? "/usr/lib/libSystem.B.dylib" : "libc.so.6",
  {
    flock: { args: ["i32", "i32"], returns: "i32" },
  }
);
const LOCK_EX = 2;
const LOCK_NB = 4;
const STEP_TIMEOUT_MS = 300_000;

export function digest(value: unknown) {
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(value))
    .digest("hex");
}

export function directory(
  root: string,
  workflow: string,
  step: string,
  principal: string | null
) {
  if (!workflow || !step) throw Error("Missing agent identity");
  return `${root}/${digest([workflow, step, principal])}`;
}

export function validId(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

export function transcriptPath(dir: string, id: string) {
  if (!validId(id)) throw Error("Invalid conversation ID");
  return `${dir}/${id}.jsonl`;
}

function activeStatus(since: number) {
  return Date.now() - since >= STEP_TIMEOUT_MS ? "interrupted" : "running";
}

function state(records: TranscriptRecord[]) {
  const start = records.findLast((r) => r.kind === "start");
  const last = records.at(-1);
  if (!start) return { start, status: "empty" };
  if (last?.kind === "end" && last.status !== "running")
    return { start, status: last.status };
  const since = last?.kind === "end" ? last.at : start.at;
  return { start, status: activeStatus(since) };
}

function reject(error: string) {
  return { kind: "rejected" as const, error };
}

export function claim(
  path: string,
  input: Omit<Start, "kind" | "at">,
  previousId?: string | null,
  priorTurn?: number
) {
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, "a+");
  try {
    if (flock(fd, LOCK_EX | LOCK_NB) !== 0)
      return reject("Could not lock the conversation");
    const data = readFileSync(fd);
    const records = recordsIn(data);
    const { start, status } = state(records);
    const last = records.at(-1);
    if (
      start?.requestId === input.requestId &&
      last?.kind === "end" &&
      last.result
    )
      return last;
    if (
      records.some((r) => r.kind === "start" && r.requestId === input.requestId)
    )
      return reject("Request already started without a replayable result");
    if (previousId !== undefined && previousId !== (start?.requestId ?? null))
      return reject("Conversation changed. Review the latest messages.");
    if (priorTurn !== undefined) {
      if (
        start?.runId !== input.runId ||
        last?.kind !== "end" ||
        last.status !== "running" ||
        records.findLast((r) => r.kind === "request")?.turn !== priorTurn
      )
        return reject("Stale continuation");
    } else if (status === "running")
      return reject("Conversation already running");
    const length = data.lastIndexOf(10) + 1;
    if (length !== data.length) ftruncateSync(fd, length);
    if (!length && !input.runId && input.message)
      appendRecord(path, { kind: "title", title: input.message.slice(0, 80) });
    if (status === "interrupted" && priorTurn === undefined)
      appendRecord(path, {
        kind: "end",
        at: Date.now(),
        requestId: start!.requestId,
        status: "interrupted",
        error: "This turn was interrupted.",
      });
    // The start record excludes competing writers until the step timeout, so the lock never spans a model call.
    const next: Start = { kind: "start", at: Date.now(), ...input };
    appendRecord(path, next);
    if (priorTurn !== undefined)
      next.context = records.findLast(
        (r): r is Start => r.kind === "start" && r.message !== null
      )?.context;
    return next;
  } finally {
    closeSync(fd);
  }
}

export async function listThreads(dir: string) {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => ({
      id: name.slice(0, -6),
      updated: statSync(`${dir}/${name}`).mtimeMs,
    }))
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 50);
  return Promise.all(
    files.map(async (file) => {
      const path = transcriptPath(dir, file.id);
      const prefix = await Bun.file(path).slice(0, 1024).text();
      const title = prefix.includes("\n")
        ? JSON.parse(prefix.split("\n")[0]!).title
        : undefined;
      return { ...file, title: title || "Conversation" };
    })
  );
}

function userBlock(start: Start): Block {
  return { type: "user-message", id: start.requestId, text: start.message! };
}

function errorBlock(requestId: string, error: string): Block {
  return { type: "error", id: requestId + ":error", error };
}

// The cursor remembers the last block’s start and the end of the last complete
// line. A reader can reconstruct an active block without replaying older turns.
export async function history(path: string, after = "0"): Promise<Page> {
  const [offset = 0, seen = 0] = after.split(":").map(Number);
  const file = Bun.file(path);
  if (!(await file.exists()))
    return { blocks: [], status: "empty", requestId: null, cursor: "0" };
  const data = Buffer.from(
    await file.slice(Math.max(0, offset - 1)).arrayBuffer()
  );
  if (offset && data[0] !== 10) return history(path);
  const blocks = new Map<string, Block>();
  let requestId: string | null = null;
  let status: Page["status"] = "empty";
  let at = 0;
  let anchor = offset;
  let pos = offset;
  let active: TextBlock | undefined;
  const tail = offset ? data.subarray(1) : data;
  for (const { record, from, to } of lines(tail, offset)) {
    pos = to;
    if (record.kind === "append") {
      if (active) {
        active.text += record.text;
        if (pos > seen) blocks.set(active.id, active);
      }
      continue;
    }
    if (
      record.kind !== "start" &&
      record.kind !== "block" &&
      record.kind !== "end"
    )
      continue;
    if (offset && record.kind === "end" && record.status === "interrupted")
      return history(path);
    requestId = record.requestId;
    at = record.at;
    anchor = from;
    status = record.kind === "end" ? record.status : "running";
    active = undefined;
    let block: Block | undefined;
    if (record.kind === "start" && record.message !== null)
      block = userBlock(record);
    if (record.kind === "block") {
      block = record.block;
      if (block.type === "text" || block.type === "reasoning") active = block;
    }
    if (record.kind === "end" && record.error)
      block = errorBlock(requestId, record.error);
    if (block && pos > seen) blocks.set(block.id, block);
  }
  if (status === "running") status = activeStatus(at);
  if (status === "interrupted" && offset) return history(path);
  for (const block of blocks.values()) {
    if (block.type === "user-message" || block.type === "error") continue;
    if (
      (block.status === "streaming" || block.status === "running") &&
      (status !== "running" || !block.id.startsWith(requestId + ":"))
    )
      block.status = "interrupted";
  }
  return {
    blocks: [...blocks.values()],
    status,
    requestId,
    cursor: anchor + ":" + pos,
  };
}

export function recordProgress(
  path: string,
  start: Start,
  emit: (e: ResponseEvent) => void
) {
  const { requestId, at } = start;
  const tools = new Map<string, ToolBlock>();
  let active: TextBlock | undefined;
  let persisted = 0;
  let flushed = 0;
  let index = 0;
  let failure: string | undefined;
  function nextId() {
    return requestId + ":" + ++index;
  }
  function save(block: Block) {
    appendRecord(path, { kind: "block", requestId, at, block });
    emit({ type: "block", block });
  }
  function finishText(status: TextBlock["status"]) {
    if (!active) return;
    save({ ...active, status });
    active = undefined;
  }
  if (start.message !== null) emit({ type: "block", block: userBlock(start) });
  function event(e: AgentEvent) {
    if (e.type === "text-delta" || e.type === "reasoning-delta") {
      const type = e.type === "text-delta" ? "text" : "reasoning";
      if (active?.type !== type) {
        finishText("completed");
        active = { type, id: nextId(), text: e.text, status: "streaming" };
        save({ ...active });
        persisted = active.text.length;
        flushed = Date.now();
      } else {
        active.text += e.text;
        if (Date.now() - flushed >= 500) {
          appendRecord(path, {
            kind: "append",
            text: active.text.slice(persisted),
          });
          persisted = active.text.length;
          flushed = Date.now();
        }
        emit({ type: "append", id: active.id, text: e.text });
      }
      return;
    }
    if (e.type === "error") {
      failure = e.error;
      return;
    }
    if (e.type === "done") {
      const continuing = !!start.runId && e.finishReason === "tool-calls";
      if (!failure && !continuing && e.finishReason !== "stop")
        failure = `Run stopped before answering (${e.finishReason ?? "interrupted"})`;
      finishText(failure ? "interrupted" : "completed");
      for (const tool of tools.values())
        save({ ...tool, status: "interrupted" });
      if (failure)
        emit(
          start.runId
            ? { type: "error", error: failure }
            : { type: "block", block: errorBlock(requestId, failure) }
        );
      appendRecord(path, {
        kind: "end",
        requestId,
        at: Date.now(),
        status: failure ? "failed" : continuing ? "running" : "completed",
        error: failure,
        result: start.runId ? e : undefined,
      });
      emit(
        start.runId ? e : { ...e, status: failure ? "failed" : "completed" }
      );
      return;
    }
    if (e.type === "usage") return emit(e);
    finishText("completed");
    if (e.type === "tool-call") {
      const tool: ToolBlock = {
        ...e,
        type: "tool",
        id: nextId(),
        status: "running",
      };
      tools.set(e.toolCallId, tool);
      save(tool);
    } else if (e.type === "tool-result" || e.type === "tool-error") {
      const tool = tools.get(e.toolCallId) ?? {
        id: nextId(),
        type: "tool" as const,
        toolName: e.toolName,
        toolCallId: e.toolCallId,
        input: undefined,
      };
      tools.delete(e.toolCallId);
      save(
        e.type === "tool-result"
          ? { ...tool, status: "completed", output: e.output }
          : { ...tool, status: "failed", error: e.error }
      );
    }
  }
  return { event };
}
