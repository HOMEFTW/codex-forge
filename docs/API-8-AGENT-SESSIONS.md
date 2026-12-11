# Forge API 8: Agent Sessions

Forge API 8 keeps API 1-7 plugins and the API 7 Remote Chat protocol. Select `apiVersion: 8` in `plugin.json`; choose a Forge compatibility range as usual. Explicitly declare each API 8 capability with `version: 1`. API 8 capabilities are not inferred from permissions.

| API | Permission | Capability | Host surface |
| --- | --- | --- | --- |
| `llm.models` | `llm.models` | `model-catalog` | Desktop SDK or Node backend |
| `llm.sample` / `llm.stream` | `llm.call` | `llm` | Desktop SDK; `sample` also via Node backend |
| `collaboration.agents` | `collaboration.read` | `agent-catalog` | Desktop SDK or Node backend |
| `agentSessions.*` | `backend.node`, `agent-sessions.manage` | `agent-sessions` | Reviewed Node backend |
| `collaboration.room.*` | `backend.node`, `collaboration.read`, `collaboration.room` | `room-collaboration` | Reviewed Node backend |
| `forge.dataDir` | `backend.node`, `backend.data` | `backend-data` | Reviewed Node backend |

## Model and Agent Directories

`await forge.llm.models({cursor})` returns `{models, cursor}`. Pass the next cursor until it is `null`. Store the returned `model` for routing; an extra-Key model's `id` alone does not identify its source. Descriptors expose display metadata, reasoning efforts, service tiers, and the source's display name and ID. They do not include endpoints, credentials, or headers. Only enabled extra sources are listed; native picker visibility does not hide models on those sources.

`await forge.collaboration.agents({cwd})` returns `{agents}` with local CLI availability, cached model and reasoning metadata, and resume support. `enabled` reflects the bound ordinary chat's authorization, when there is one. A plugin room has its own authorization through `collaboration.room.authorize`.

## Read-Only Sampling

`llm.sample(args)` and `llm.stream(args)` take either `prompt: string` or `messages: [{role, name?, content}]`. An optional `system` instruction is separate from both. History preserves user/assistant roles; system history is sent as developer instructions. A final user entry is the active turn. If the last entry is an assistant or system entry, Forge supplies a short continuation prompt. `name` is prefixed to the text. The limits are 100 history entries, 200,000 history characters in total, and 16,000 characters for `system`.

The native path reuses up to four app-server processes. Every request still has a fresh ephemeral thread; tools and MCP are disabled, with a read-only sandbox, timeout and output limit. A reverse request, cancellation, failure, or process exit retires the affected worker. Idle workers are reaped after 30 seconds. Preserve the existing `llm` contract when using your own registered provider.

## Native Sessions

Node backends use `forge.request('agentSessions.<operation>', args)`. All operations take `roomId`. `create` takes an existing local absolute `cwd` and optional `model`, `effort`, `serviceTier`, `roleInstructions` (up to 16,000 characters), and `tools` (names from the manifest). These settings are fixed for the created session. Save the returned `sessionId`; it is the Forge lookup key. `threadId` is informational. Native history and tools are restored by `resume` once a turn has been persisted. A session that has never sent a turn may receive a new native thread ID after a restart.

The other operations take `{roomId, sessionId}` except `list({roomId, includeArchived?})` and `archive({roomId, sessionId?})`, which can archive a whole room after its active turns have stopped. `send` adds `text` and returns `turnId`. `steer` adds `turnId` and `text`; `interrupt` adds `turnId`. `read` accepts `cursor` and `limit` for history. `events` accepts `{after?, epoch?, waitMs?}` for incremental delivery; save the returned cursor and epoch, and refresh history on `reset`. The event buffer is bounded. Archive keeps history and removes the session from the default room list. Plugin sessions do not appear in Forge's normal desktop or Remote Chat thread lists.

Scoped tools are declared in `contributes.scopedTools` as `{name, method, description, inputSchema}`. Each `method` must also be listed in `backend.methods` and registered using `forge.handle`. A handler receives the owning room, session, thread and working directory as host-derived context. Only explicitly selected tools are sent to that session. The declaration does not register a global MCP tool.

On the pinned Windows client, the private app-server uses the full native Responses tool protocol for Code Mode/Lite models so the model sees the thread's dynamic tools. This overlay leaves the desktop catalog, model IDs, Key routing and native execution policy unchanged.

`approvals` returns the pending native requests. `reviewApproval` takes `approvalId` and opens a trusted desktop confirmation for that exact operation. Plugins cannot send a decision, request a session-wide grant, or change the sandbox or approval policy. Native command, file change, and permission requests support single-operation review. Requests requiring an unsupported interactive UI are rejected by the host without a grant.

## External Members and Data

`collaboration.room.authorize({roomId,cwd,agents})` prompts the real user in the desktop host. An empty `agents` list asks to revoke authorization. A grant is bound to the plugin fingerprint, room and resolved directory. `run({roomId,memberId,agent,task,cwd,model?,reasoningEffort?,resumeSessionId?,timeoutMs?})` uses that grant; an optional continuation ID must belong to the same member and CLI in the same directory. `list({roomId,memberId?})`, `read({roomId,jobId,afterSeq?})`, `cancel({roomId,jobId})`, and `approvals({roomId,jobId})` expose scoped state. Use `nextSeq` to read remaining output. Room jobs that ask for native approval always use the trusted human queue; the plugin can display the pending request and its result.

`forge.dataDir` is an absolute plugin-owned data path, also available via `request('backend.dataDir', {})`. Store room logs, databases and checkpoints there using Node's file APIs. The directory persists across backend restarts and plugin updates and does not have the JSON `storage` quotas. Forge provisions the path without following plugin-specific links or junctions. Reviewed Node backends still run with the user's OS permissions and are not a filesystem sandbox.
