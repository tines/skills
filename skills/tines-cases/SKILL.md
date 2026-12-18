---
name: tines-cases
description: Working with Tines Cases from a 3B workflow or chat — creating, updating, listing, and managing cases with their comments, subscribers, and activities, plus the Records store cases draw on. Use this whenever you’re asked to open, update, close, search, or manage a Tines case, to work with Tines records, or to call the Tines API for anything case- or record-related.
license: Apache-2.0
compatibility: Tines 3B
---

# Working with Tines Cases

## Choose the connector for the target tenant

Use the connector attached to the conversation or workflow when it supports the requested operation. Otherwise use `searchConnectors` to find an existing connector for the correct Tines tenant. Ask which tenant to use if the target is ambiguous. Only make changes the user requests.

- **OAuth** (`tinesApp` or `tinesCustomApp`). Follow the connector’s instructions for the Tines Workbench CLI. Inspect the relevant types with `schema describe <name>` and run queries or mutations with `gql`. In a chat, the connector acts as the sender. Unattended workflows use the installed 3B service account. If a personal connection is missing, follow the connector’s account-linking instructions. Never switch identities to bypass a permission error.
- **REST API** (`tines`). Use the Tines Stories API-key connector for operations that require REST. If the operation needs REST and no matching connector exists, use `connectStepToApp` to prompt for setup. The REST paths below apply only to this connector.

## Reply in the originating conversation

For a Tines sidebar thread, answer with `sendPrivateReply`. For a case comment mentioning @3B, use `sendPublicReply` for the shared answer. A private reply to a mention is a temporary notice to the sender. In a 3B web chat, answer in chat unless the user asks you to post a comment.

## Check the REST endpoint before calling it

Payloads have non-obvious fields, so fetch the specific endpoint doc and follow it rather than guessing. The API index the connector points you at links a per-endpoint markdown doc for every case operation and sub-resource (comments, records, subscribers, activities, and so on), and for every record operation. For a conceptual overview of how Cases works, see `https://www.tines.com/docs/cases/overview/`.

Flag ambiguity rather than guessing silently.

## Records

Records are structured, queryable tables: a record type defines typed fields, and each record is a row of field values. They stand on their own, and a record can additionally be linked to one or more cases, e.g., when it’s evidence in an investigation. Records live under `records`, their schemas under `record_types`, and a case’s linked records under `cases/<case_id>/records`.

For a conceptual overview, see `https://www.tines.com/docs/records/`. Before writing record calls, read `https://www.tines.com/llm/stories/docs/api/records/best-practices.md` — it covers aggregate queries, pagination, filters, rate limits, retention, and linking records to cases.

## REST base path

Cases and records live under `{TINES_URL}/api/…`. Prefer the newest API version an endpoint offers, and don’t fall back to an older version just because the connector’s connection test happens to hit one. Versions vary by endpoint — some case-related operations sit under the newer version while others are still on the older one — so check the endpoint doc for the current version of each call rather than assuming a single base path.
