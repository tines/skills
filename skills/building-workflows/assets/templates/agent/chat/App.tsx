import { useEffect, useRef } from "react";
import { useChat, type Block } from "./useChat";

function Message({ block }: { block: Block }) {
  switch (block.type) {
    case "user-message":
    case "text":
      return (
        <article>
          <strong>{block.type === "user-message" ? "You" : "Agent"}</strong>
          <p className="whitespace-pre-wrap">{block.text}</p>
        </article>
      );
    case "error":
      return <p role="alert">{block.error}</p>;
    case "reasoning":
      return (
        <details>
          <summary>Reasoning</summary>
          {block.text}
        </details>
      );
    case "tool":
      return (
        <details>
          <summary>
            {block.toolName} · {block.status}
          </summary>
          <pre className="max-h-64 overflow-auto text-sm">
            {JSON.stringify(block.input, null, 2)}
          </pre>
          {block.status === "completed" && (
            <pre className="max-h-64 overflow-auto text-sm">
              {JSON.stringify(block.output, null, 2)}
            </pre>
          )}
          {block.status === "failed" && <p role="alert">{block.error}</p>}
        </details>
      );
  }
}

const labels: Record<string, string> = {
  loading: "Loading…",
  running: "Working…",
  reconnecting: "Reconnecting…",
  interrupted: "The previous turn was interrupted. You can continue here.",
};

export default function App() {
  const chat = useChat();
  const bottom = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    stick.current = true;
  }, [chat.id]);
  useEffect(() => {
    if (stick.current) bottom.current?.scrollIntoView();
  }, [chat.blocks, chat.status]);

  return (
    <main className="mx-auto flex h-dvh max-w-3xl flex-col gap-4 p-4">
      <nav
        aria-label="Conversations"
        className="flex shrink-0 gap-4 overflow-x-auto whitespace-nowrap"
      >
        <button onClick={chat.newChat}>+ New chat</button>
        {chat.historyFailed && <p role="alert">History unavailable</p>}
        {chat.threads.map((thread) => (
          <button
            key={thread.id}
            aria-current={thread.id === chat.id}
            className="aria-current:underline"
            onClick={() => chat.select(thread.id)}
          >
            {thread.title}
          </button>
        ))}
      </nav>
      <section
        className="flex-1 space-y-4 overflow-y-auto wrap-anywhere"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {chat.status === "empty" && <h1>How can I help?</h1>}
        {chat.blocks.map((block) => (
          <Message key={block.id} block={block} />
        ))}
        <p role="status">{labels[chat.status]}</p>
        <div ref={bottom} />
      </section>
      {chat.notice && <p role="alert">{chat.notice}</p>}
      <form
        className="flex gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          stick.current = true;
          void chat.submit();
        }}
      >
        <textarea
          aria-label="Message"
          placeholder="Ask a question…"
          value={chat.draft}
          className="min-w-0 flex-1 border p-2"
          onChange={(e) => chat.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <button
          disabled={chat.busy || !chat.draft.trim()}
          className="disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </main>
  );
}
