export type TextBlock = {
  id: string;
  type: "text" | "reasoning";
  text: string;
  status: "streaming" | "completed" | "interrupted";
};

export type ToolBlock = {
  id: string;
  type: "tool";
  toolCallId: string;
  toolName: string;
  input: unknown;
} & (
  | { status: "running" | "interrupted" }
  | { status: "completed"; output: unknown }
  | { status: "failed"; error: string }
);

export type Block =
  | { id: string; type: "user-message"; text: string }
  | TextBlock
  | ToolBlock
  | { id: string; type: "error"; error: string };

export type Page = {
  blocks: Block[];
  requestId: string | null;
  cursor: string;
  status: "empty" | "running" | "completed" | "failed" | "interrupted";
};

export type Update =
  | { type: "block"; block: Block }
  | { type: "append"; id: string; text: string };
