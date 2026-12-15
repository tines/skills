---
name: building-agents
description: Build the AI parts of a 3B workflow — any step that calls a language model. Use whenever a task calls a model (Anthropic, OpenAI, Gemini, …) or is model-shaped — summarize, extract, classify, generate, rewrite, answer, converse, or a tool-using agent — even if “AI” or “agent” is never said. Covers choosing the shape, the agent step, the mandatory self-loop for async agents, tools, model choice, conversations, chat UIs, and single-request calls. Pair with the claude-api skill for Anthropic-native features (Batches, the Files API).
license: Apache-2.0
compatibility: Tines 3B
---

# Building AI into a 3B workflow

An “AI step” is any step that calls a model. Pick the simplest shape that does the work, wire it the 3B way, and don’t hand-roll what the agent template already gives you.

## Choose the shape

Simpler shapes mean less latency, cost, and breakage — but under-powering is just as real a failure: a task that has to gather context or act, crammed into one call, gives a worse answer, not a simpler one. The deciding question isn’t how much fits in the prompt; it’s whether you can name every input up front.

1. **Single request** — one call in, one result out, no tools. Use it when you can assemble the complete input ahead of time and the job is to transform it: classify, extract, summarize, generate, rewrite, answer a self-contained question. If a regex or lookup would do, don’t call a model at all.
2. **Agent** — one model with tools, looping until it’s done. Use it the moment a good answer depends on context the model has to _choose to pull_, or on _doing_ something and reacting to the result: reading the files a diff touches, following a lead, searching, calling an API, then deciding what’s next. The tell: you can’t list the inputs up front, because they depend on what the model finds. Pre-fetching that context in code and pasting it into one call is the trap — it looks like it “puts everything in the prompt”, but it freezes what the model can consider to whatever you guessed and caps the quality of the answer. When the user asks for an “agent”, this is the shape they mean — and one pass is not an agent.

## The agent step

The `agent` template provides the model loop, tools, and a live `conversations` volume. Connect the model provider to the agent step. The loop reserves time before the step timeout to save progress. Completed requests usually survive a failure, but a crash can lose unpublished writes. Keep secrets out of transcripts and tool context. See `workflow-volume-live` when extending storage.

Use the latest model generation — check the `claude-api` skill for current ids; most capable by default, a cheaper tier only for routing or classification.

Always put `(AI Agent)` in the step name (e.g. `Answer support ticket (AI Agent)`) so the loop is obvious at a glance — the counterpart to the `(AI)` tag on single-request steps.

## Chat UIs

Copy the agent template’s `chat/` files into a separate `react` step. Design `App.tsx` around the user’s task (see `frontend-design`). Keep `useChat` for history, sending, streaming, and recovery across reloads and tabs. Render `blocks` keyed by `block.id` and use `status` and `busy` for progress and send controls. The hook updates each block in place as text arrives or a tool finishes and follows interrupted connections without resending the message.

The starter calls the agent API at the page’s path plus `/agent`. Both routes need `output = true` and the same authenticated `route_auth`. The agent isolates history by workflow, step directory, and verified email. Only the agent needs the transcript volume. Each history read runs a step, so a single execution slot can delay recovery until the writer finishes.

## Async agents

A headless agent makes one model request per execution. Keep the trigger on a separate step, leave `route` and `output` unset on the agent, and **link the agent back to itself** so it can continue from the transcript.

`buildInput` in `agent.ts` maps the trigger to a message, optional conversation ID, and tool context. If distinct events can have identical bodies in one workflow run, supply a stable `requestId` per event. Otherwise the template treats them as retries.

Every link receives each round’s `AgentRunResult` (see `runtime/events.ts`). The self-loop continues on `running` and stops on `done` or `error`. Downstream steps that need the final answer should exit without output on `running`, use `text` on `done`, and report the failure on `error`. Retries can deliver the same result again, so make side effects idempotent.

## Tools

- One tool per file under `tools/`, default-exporting `tool({ … })`; the loop discovers each by filename.
- Return structured JSON, not prose; give each a clear name, a typed input schema, and a one-line description.
- Log to stderr — stdout is the event stream.
- Keep output small — it’s resent every turn.

Tools live inside the agent step by default — the file under `tools/` is the implementation, which means the agent step itself connects every connector its tools use. When that stops scaling — different tools need different connectors, the logic outgrows one file, or you want to test a tool on its own — promote the tool to its own step with a `route` and keep the `tools/` file as a thin `fetch` to it. Connector access stays isolated to the step that needs it, at the cost of an HTTP hop per call.

Load the `workflow-volume-design` skill when an agent reads or writes a named volume. The agent loop and all of its tool calls are one step execution, so apply the volume guidance to the whole loop rather than treating each tool call as a separate execution.

## Single-request steps (no agent)

One call in, one result out, no tools — when you can assemble the whole input up front. The agent loop does all of this for you; these apply to a plain step:

- Use the vercel AI SDK (`ai` + `@ai-sdk/<provider>`) so you can swap models.
- Latest, most capable model (see `claude-api`); a cheaper tier only for routing or classification.
- Credentials from a connector — pass the placeholder `"set-by-connector"`, never hardcode.
- Stream the call — a silent one trips request and idle timeouts.
- Reasoning and prompt caching on by default; off only for trivial routing or extraction.
- Name the step so the model call is obvious, e.g. `Classify email (AI)`.
