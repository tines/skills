import { useEffect, useState } from "react";
import { follow, send, watchThreads, type Thread } from "./client";
import type { Block, Page, Update } from "./blocks";
export type { Block } from "./blocks";

function merge(previous: Block[], incoming: Block[]) {
  const blocks = new Map(previous.map((block) => [block.id, block]));
  for (const block of incoming) {
    const prior = blocks.get(block.id);
    // A reconnect can read a checkpoint behind the last streamed token.
    if (
      (block.type === "text" || block.type === "reasoning") &&
      block.status === "streaming" &&
      prior?.type === block.type &&
      prior.text.length > block.text.length
    )
      continue;
    blocks.set(block.id, block);
  }
  return [...blocks.values()];
}

function apply(blocks: Block[], event: Update) {
  if (event.type === "block") return merge(blocks, [event.block]);
  return blocks.map((block) =>
    block.id === event.id &&
    (block.type === "text" || block.type === "reasoning")
      ? { ...block, text: block.text + event.text }
      : block
  );
}

function currentId() {
  const id = new URL(location.href).searchParams.get("c");
  return id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : crypto.randomUUID();
}

type Session = { id: string; mode: "follow" | "send" | "idle" };

function conversation(id: string) {
  return {
    session: { id, mode: "follow" } as Session,
    blocks: [] as Block[],
    status: "loading" as Page["status"] | "loading" | "reconnecting",
    requestId: null as string | null,
    draft: "",
    notice: "",
  };
}

export function useChat() {
  const [chat, setChat] = useState(() => conversation(currentId()));
  const { session, blocks, status, draft, notice } = chat;
  const { id } = session;
  const [threads, setThreads] = useState<Thread[]>([]);
  const [historyFailed, setHistoryFailed] = useState(false);

  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get("c") === id) return;
    url.searchParams.set("c", id);
    history.replaceState(null, "", url);
  }, [id]);

  useEffect(() => {
    function back() {
      setChat(conversation(currentId()));
    }
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  useEffect(
    () =>
      watchThreads(
        (list) => {
          setThreads(list);
          setHistoryFailed(false);
        },
        () => setHistoryFailed(true)
      ),
    []
  );

  function select(next: string) {
    if (next === id) return;
    const url = new URL(location.href);
    url.searchParams.set("c", next);
    history.pushState(null, "", url);
    setChat(conversation(next));
  }

  // A stream may finish after the user switches away and reopens the same thread.
  function update(
    source: Session,
    change: (current: typeof chat) => Partial<typeof chat>
  ) {
    setChat((current) =>
      current.session === source ? { ...current, ...change(current) } : current
    );
  }

  useEffect(() => {
    if (session.mode === "send") return;
    return follow(
      session.id,
      (page, replace) => {
        update(session, (current) => ({
          requestId: page.requestId,
          blocks:
            replace &&
            !(page.requestId === current.requestId && page.status === "running")
              ? page.blocks
              : merge(current.blocks, page.blocks),
          notice: page.requestId === current.requestId ? "" : current.notice,
          status: page.status,
        }));
      },
      () => update(session, () => ({ status: "reconnecting" })),
      session.mode === "idle"
    );
  }, [session]);

  const busy = ["loading", "running", "reconnecting"].includes(status);
  function setDraft(value: string) {
    update(session, () => ({ draft: value }));
  }

  async function submit(input = draft) {
    const message = input.trim();
    if (!message || busy) return;
    const stream: Session = { id, mode: "send" };
    const requestId = crypto.randomUUID();
    update(session, (current) => ({
      session: stream,
      requestId,
      draft: "",
      notice: "",
      status: "running",
      blocks: [
        ...current.blocks,
        { id: requestId, type: "user-message", text: message },
      ],
    }));
    try {
      const result = await send(
        id,
        message,
        chat.requestId,
        requestId,
        (event) => {
          update(stream, (current) => ({
            blocks: apply(current.blocks, event),
          }));
        }
      );
      if (result === "conflict") {
        update(stream, () => ({
          session: { id, mode: "follow" },
          status: "reconnecting",
          draft: message,
          notice: "This conversation changed. Review it before sending again.",
        }));
      } else {
        update(stream, () => ({
          session: { id, mode: "idle" },
          requestId,
          status: result,
        }));
      }
    } catch {
      update(stream, () => ({
        session: { id, mode: "follow" },
        status: "reconnecting",
        notice:
          "The connection dropped. Check the saved messages before resending.",
      }));
    }
  }

  return {
    id,
    threads,
    historyFailed,
    select,
    newChat: () => select(crypto.randomUUID()),
    blocks,
    status,
    busy,
    notice,
    draft,
    setDraft,
    submit,
  };
}
