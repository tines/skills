---
name: workflow-volume-live
description: Choose publish=live, which lets other steps see a running step’s volume changes before it finishes. Use when another step should read a step’s files while it runs, such as an AI agent’s transcript, a long crawl’s results, or a progress file, or when an existing mount uses it.
license: Apache-2.0
compatibility: Tines 3B
---

# Publish volume writes live

Use `workflow-volume-design` for the general volume model.

By default a mount publishes when its step succeeds, and a failed step’s remaining changes are dropped. Add `publish=live` to a mount, as in `VOLUME ["reports:publish=live"]`, to let other steps see its changes while the step runs. A live mount behaves like a local disk that other steps share, so write files the ordinary way, without sync calls. Use it when other steps should see work as it happens, for example:

- An AI agent’s conversation transcript, which a chat page reads to show a turn in progress after a refresh. The agent template already mounts `conversations` this way.
- A crawl or batch job that runs for minutes, whose finished results other steps can use before it ends.
- A progress file that another step reads to show how far along the work is.

Keep the default when a failed step’s changes should be dropped or several files must change together. Live publishing is opt in per mount, and it’s separate from pushing a workflow to the Live branch. Every Live workflow in the space that declares the same volume name shares it, drafts stay isolated, and `scope=run` is per run.

## Reading live files

A mount without `publish=live` sees the volume as it was when the step started, including everything a live writer wrote before then, so a short read route, such as one that returns a transcript, can mount it read-only, except for a SQLite database (below). A step that should follow a running writer mounts the volume with `publish=live` too, and sees the latest writes each time it opens a file by path. Each such open makes the writer publish, so reopen at the pace a person needs, not in a tight loop. An open file may keep what it opened, and `tail -f` doesn’t follow other steps’ writes, so reopen files by name.

## What to expect

A live mount behaves like a local disk that can crash at any moment:

- A reader can see a file while it’s being written. Write to a temporary name on the same volume and rename it into place when readers should see only complete files.
- Published writes stay saved if the step later fails, conflicts, or times out, and a live mount usually still publishes its remaining changes when the command exits nonzero. Make steps safe to retry on top of earlier output.
- A publish can land between writes to two files, so files that must change together belong on a mount without `publish=live`.
- Two steps that change the same file at the same time still conflict, as on any mount, and the one that publishes second fails. Give each run its own files, or hold a file lock while changing a shared one.
- A shared memory mapping of a file opened for writing on a live mount, including SQLite’s write-ahead log or `mmap_size`, fails the step. Its later writes return `EIO` and nothing more publishes, so use ordinary reads and writes there.
- A step that opens the volume, takes a file lock, or opens a path on a live mount waits for the writer’s latest changes instead of reading stale data. Under heavy load it can fail to start, or the operation can fail with `EIO`, `EAGAIN`, or `ENOLCK`, so don’t promise update intervals.
- A live mount publishes when another step opens the volume, locks a file, or opens a path on a live mount, and when the step ends, never on a timer. If the writer’s sandbox or worker dies or stops responding, writes it hasn’t published yet are lost, so a run nobody read keeps nothing, and readers continue from its last publish.

Open a SQLite database on a volume that a `publish=live` mount uses or has used, or on a copy of one, from `publish=live` mounts only, with `PRAGMA journal_mode=TRUNCATE` on every open and a busy timeout of at least 5 seconds. This includes `conversations`, which the agent template mounts live.
