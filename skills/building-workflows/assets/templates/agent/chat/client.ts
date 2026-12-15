import type { Page, Update } from "./blocks";

type Event =
  | Update
  | { type: "conversation" | "heartbeat" | "usage" }
  | { type: "done"; status: "completed" | "failed" };

export type Thread = { id: string; title: string };

declare global {
  interface Window {
    __ROUTE_PATH__: string;
  }
}

function agentEndpoint() {
  return window.__ROUTE_PATH__ + "/agent";
}

async function read<T>(query: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(agentEndpoint() + query, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    cache: "no-store",
  });
  if (!response.ok) throw Error("Unable to read conversation");
  return response.json();
}

export function watchThreads(
  update: (threads: Thread[]) => void,
  offline: () => void
) {
  let active: AbortController | undefined;
  let dirty = true;
  function load() {
    if (document.hidden || !dirty) return;
    dirty = false;
    active?.abort();
    active = new AbortController();
    const { signal } = active;
    read<Thread[]>("", signal)
      .then((list) => {
        if (!signal.aborted) update(list);
      })
      .catch(() => {
        if (signal.aborted) return;
        dirty = true;
        offline();
      });
  }
  const channel = new BroadcastChannel(agentEndpoint());
  channel.onmessage = () => {
    dirty = true;
    load();
  };
  document.addEventListener("visibilitychange", load);
  window.addEventListener("online", load);
  load();
  return () => {
    active?.abort();
    channel.close();
    document.removeEventListener("visibilitychange", load);
    window.removeEventListener("online", load);
  };
}

// Each recovery read runs a step and forces the live volume to publish.
const RECOVERY_POLL_MS = 5_000;

export function follow(
  id: string,
  update: (page: Page, replace: boolean) => void,
  offline: () => void,
  idle: boolean
) {
  const endpoint = agentEndpoint();
  const key = endpoint + ":" + id;
  let timer: ReturnType<typeof setTimeout>;
  let cursor = "0";
  let delay = RECOVERY_POLL_MS;
  let active: AbortController | undefined;
  let following = !idle;
  async function refresh() {
    clearTimeout(timer);
    active?.abort();
    if (document.hidden || !following) return;
    active = new AbortController();
    const { signal } = active;
    try {
      const page = await read<Page>(
        `?conversation_id=${id}&after=${cursor}`,
        signal
      );
      if (signal.aborted) return;
      const pending = sessionStorage.getItem(key);
      if (pending) {
        const { previousId, until } = JSON.parse(pending);
        if (page.requestId === previousId && Date.now() < until) {
          offline();
          timer = setTimeout(refresh, RECOVERY_POLL_MS);
          return;
        }
        sessionStorage.removeItem(key);
      }
      update(page, cursor === "0");
      delay =
        page.cursor !== cursor ? RECOVERY_POLL_MS : Math.min(delay * 2, 30000);
      cursor = page.cursor;
      following = page.status === "running";
      if (!following) return;
    } catch {
      if (signal.aborted) return;
      offline();
      delay = Math.min(delay * 2, 30000);
    }
    timer = setTimeout(refresh, delay);
  }
  const channel = new BroadcastChannel(endpoint);
  channel.onmessage = (e) => {
    if (e.data !== id) return;
    following = true;
    void refresh();
  };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  void refresh();
  return () => {
    clearTimeout(timer);
    active?.abort();
    channel.close();
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("online", refresh);
  };
}

export async function send(
  id: string,
  message: string,
  previousId: string | null,
  requestId: string,
  event: (e: Update) => void
) {
  const endpoint = agentEndpoint();
  const channel = new BroadcastChannel(endpoint);
  const key = endpoint + ":" + id;
  sessionStorage.setItem(
    key,
    JSON.stringify({ previousId, until: Date.now() + 30000 })
  );
  try {
    const response = await fetch(endpoint, {
      signal: AbortSignal.timeout(310000),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        conversation_id: id,
        request_id: requestId,
        previous_request_id: previousId,
      }),
    });
    if (response.ok || response.status === 409) sessionStorage.removeItem(key);
    if (response.status === 409) return "conflict";
    if (!response.ok || !response.body) throw Error("Couldn’t send message");
    let buffer = "";
    for await (const chunk of response.body.pipeThrough(
      new TextDecoderStream()
    )) {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const e: Event = JSON.parse(line);
        if (e.type === "conversation") channel.postMessage(id);
        if (e.type === "done") return e.status;
        if (e.type === "block" || e.type === "append") event(e);
      }
    }
    throw Error("Stream ended early");
  } finally {
    channel.postMessage(id);
    channel.close();
  }
}
