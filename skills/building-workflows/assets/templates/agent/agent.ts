import { z } from "zod";
import {
  claim,
  digest,
  directory,
  history,
  listThreads,
  recordProgress,
  transcriptPath,
  validId,
} from "./runtime/conversations";
import { runAgent } from "./runtime/loop";
import {
  authenticatedPrincipal,
  isHttpRequest,
  requestBodyOrRaw,
} from "./runtime/request";
import { startResponse } from "./runtime/response";
import { parsePriorRun } from "./runtime/selfLoop";
import { emptyUsage } from "./runtime/transcript";

const id = z.custom<string>(validId);
const chat = z.object({
  message: z.string().trim().min(1),
  conversation_id: id.optional(),
  request_id: id.optional(),
  previous_request_id: id.nullable().optional(),
});

type Input = {
  message: string;
  context?: unknown;
  conversationId?: string;
  requestId?: string;
  previousId?: string | null;
};

// Customize both trigger shapes here. Keep headless context JSON-safe and free of secrets.
function buildInput(body: string, principal: string | null): Input {
  if (!principal) return { message: body };
  const data = chat.parse(JSON.parse(body));
  return {
    message: data.message,
    conversationId: data.conversation_id,
    requestId: data.request_id,
    previousId: data.previous_request_id,
    context: { email: principal },
  };
}

function headers(status: string, type: string) {
  process.stdout.write(
    `HTTP/1.1 ${status}\r\nContent-Type: ${type}\r\nCache-Control: no-store\r\n\r\n`
  );
}

function reply(body: unknown, status = "200 OK") {
  headers(status, "application/json");
  process.stdout.write(JSON.stringify(body));
}

export async function main(
  raw: string,
  env: { root: string; workflow: string; step: string; runId: string },
  execute: typeof runAgent
) {
  const interactive = isHttpRequest(raw);
  const owner = authenticatedPrincipal(raw);
  if (interactive && !owner)
    return reply({ error: "Sign in required" }, "401 Unauthorized");
  const dir = directory(env.root, env.workflow, env.step, owner);
  if (interactive && raw.startsWith("GET ")) {
    const params = new URL(raw.split(" ")[1]!, "http://localhost").searchParams;
    const conversation = params.get("conversation_id");
    if (conversation === null) return reply(await listThreads(dir));
    const after = params.get("after") ?? "0";
    if (!validId(conversation) || !/^(0|\d{1,15}:\d{1,15})$/.test(after))
      return reply({ error: "Invalid history request" }, "400 Bad Request");
    return reply(await history(transcriptPath(dir, conversation), after));
  }
  if (interactive && !raw.startsWith("POST "))
    return reply({ error: "Use GET or POST" }, "405 Method Not Allowed");

  const prior = interactive ? null : parsePriorRun(raw);
  if (prior && prior.status !== "running") return;
  if (prior && (!Number.isSafeInteger(prior.turn) || prior.turn < 1))
    throw Error("Invalid continuation turn");
  const body = requestBodyOrRaw(raw);
  let input: Input | null;
  try {
    input = prior ? null : buildInput(body, owner);
  } catch (error) {
    if (!interactive) throw error;
    return reply({ error: "Invalid chat message" }, "400 Bad Request");
  }
  if (!interactive && !env.runId) throw Error("Missing run ID");
  // A retry gets a new execution ID, while several inputs can share a run ID.
  const requestId = interactive
    ? (input?.requestId ?? crypto.randomUUID())
    : prior
      ? `${env.runId}:${prior.turn}`
      : digest([env.runId, input?.requestId ?? body]);
  const conversationId =
    prior?.conversationId ??
    input?.conversationId ??
    (interactive ? crypto.randomUUID() : requestId);
  const path = transcriptPath(
    dir,
    interactive ? conversationId : digest(conversationId)
  );
  const start = claim(
    path,
    {
      requestId,
      message: input?.message ?? null,
      runId: interactive ? undefined : env.runId,
      context: interactive ? undefined : input?.context,
    },
    input?.previousId,
    prior?.turn
  );

  if (interactive && start.kind === "rejected")
    return reply({ error: start.error }, "409 Conflict");
  if (interactive) headers("200 OK", "application/x-ndjson");
  const response = startResponse(interactive);
  response.event({ type: "conversation", conversationId });
  const failed = {
    type: "done" as const,
    totals: emptyUsage(),
    text: "",
    turn: prior?.turn ?? 0,
  };
  if (start.kind === "rejected") {
    response.event({ type: "error", error: start.error });
    response.event(failed);
    return;
  }
  if (start.kind === "end") {
    if (start.error) response.event({ type: "error", error: start.error });
    response.event(start.result!);
    return;
  }
  const out = recordProgress(path, start, response.event);
  try {
    await execute({
      message: start.message,
      context: interactive ? input?.context : start.context,
      transcriptFile: path,
      out,
      interactive,
    });
  } catch (error) {
    out.event({
      type: "error",
      error: error instanceof Error ? error.message : String(error),
    });
    out.event(failed);
  }
}

if (import.meta.main) {
  await main(
    await Bun.stdin.text(),
    {
      root: "/storage/conversations",
      workflow: process.env._3B_WORKFLOW_ID!,
      step: process.env._3B_STEP_DIR!,
      runId: process.env._3B_RUN_ID!,
    },
    runAgent
  );
  // A tool ignoring cancellation can outlive the result and turn it into a platform timeout.
  process.stdout.write("", () => process.exit(0));
}
