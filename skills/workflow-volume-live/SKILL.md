---
name: workflow-volume-live
description: Choose and explain publish=live, which lets other steps see a running step’s volume changes before it finishes. Use when another running step must read a step’s files before it finishes, such as an AI agent’s notes, or when an existing mount uses it.
license: Apache-2.0
compatibility: Tines 3B
---

# Publish volume writes live

Use `workflow-volume-design` for the general volume model.

By default a mount publishes when its step succeeds, and a failed step’s remaining changes are dropped. Set `publish=live` on a writable mount to let other running steps see its changes before the step ends. Use it when that matters more than all or nothing, for example:

- An interactive AI agent step whose notes another running step reads while it works. Keep those notes off the `conversations` volume.
- A step that runs for minutes, such as a crawl, whose finished pages other steps can use before the whole step ends.
- A progress file another step reads to show how far along the work is.

Keep the default when a failed step’s changes should be dropped, when several files must change together, or when the goal is only speed or handling concurrent requests. Put the files to share early on their own volume, under a new name that no workflow you can see in the space declares yet, and add it only to the mounts that need it, because other steps on a live volume can wait while it publishes and a SQLite database on it needs the rules below permanently. Tell the user in a sentence that other steps see those changes early and that they stay saved even if the step later fails.

## How live visibility works

Declare live publishing per mount in the step’s Dockerfile, for example `VOLUME ["reports:publish=live"]` for a live writer or `VOLUME ["reports:ro,publish=live"]` for a read-only reader that refreshes each time it opens a path. Live publishing is separate from pushing a workflow to the Live branch, and it doesn’t change which workflows share the volume (every Live workflow in the space declaring the same name shares it, drafts stay isolated, and `scope=run` is per run).

- **Writers don’t need a sync call to make writes visible.** Changes publish when another step opens the volume, takes a cross-step lock, or looks up a path on a live mount, never on a timer. Those operations can wait for the writer even in other workflows, so don’t promise update intervals, and under sustained load another step can fail to start, or a live lookup or file lock can fail (`EIO`, `EAGAIN`, or `ENOLCK`), rather than read stale data.
- **Running readers refresh by path.** On a `publish=live` or `ro,publish=live` mount, opening a path sees the latest published writes. Already-open file handles may keep reading what they opened, and watches like `tail -f` don’t see other steps’ writes, so reopen files by name.
- **Share finished files with rename.** Locks on a read-only mount don’t reach other steps, so readers can see an in-progress write. Write a file to a temporary name on the same volume and rename it into place when readers should only see complete files.
- **If a writer crashes or stops responding**, unpublished writes can be lost and readers continue from the last committed snapshot.

## Failures and limits

Writes already published stay saved even if the step later fails, conflicts, or times out, and a writable live mount usually still publishes its remaining changes when the command exits nonzero. Make steps safe to retry on top of earlier output rather than assuming a clean rollback.

A live publish can happen between writes to separate files. Changes to several files that must land together, such as multi-key claims or a batch and its applied-ID record, belong on mounts without `publish=live`. A step that creates a shared memory mapping from a file opened for writing on a writable `publish=live` mount fails, so use ordinary reads and writes there.

A SQLite database on a volume that a writable `publish=live` mount uses or has used, or on a copy of one, must be opened from writable `publish=live` mounts only, with `PRAGMA journal_mode=TRUNCATE` on every open (never write-ahead logging) and a busy timeout of at least 5 seconds. A read-only mount fails with `SQLITE_READONLY_ROLLBACK` on a hot journal, and a regular writable mount can hand off the database without its journal. Use such mounts in every step you change that opens it, and tell the user about any other workflow that opens it another way. To avoid this, offer to move the database to a volume that has never had a writable `publish=live` mount and wasn’t copied from one that did.
