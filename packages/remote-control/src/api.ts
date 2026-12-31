/**
 * Payload contracts carried inside protocol v2 requests, responses and events.
 *
 * The desktop is the producer and the phone the consumer of almost all of
 * these. Session ids are opaque keys the desktop derives from the session
 * file; they never expose a filesystem path and stay stable across runtime
 * restarts, unlike the runtime's live session ids.
 */

export type RemoteSessionStatus = "idle" | "running" | "thinking" | "waiting_input" | "completed" | "error" | "aborted";

/** Only these two icon kinds cross the wire; the desktop drops anything else. */
export interface RemoteSpaceIcon {
	readonly kind: "solar" | "emoji";
	readonly value: string;
}

/** A custom desktop workspace. The main workspace (id `"main"`) is never listed. */
export interface RemoteSpace {
	readonly id: string;
	readonly name: string;
	readonly icon: RemoteSpaceIcon;
}

export interface RemoteProjectSummary {
	readonly cwd: string;
	readonly name: string;
	readonly kind: "conversation" | "project";
	readonly sessionCount: number;
	/** Workspace of a project row. Missing means the main workspace, or a desktop without workspaces. */
	readonly spaceId?: string;
}

export interface RemoteSessionSummary {
	readonly id: string;
	readonly projectCwd: string;
	readonly projectName: string;
	readonly title: string;
	readonly preview?: string;
	readonly updatedAt: number;
	readonly status: RemoteSessionStatus;
	/** True when the desktop currently holds a live runtime instance for it. */
	readonly live: boolean;
	/** Set while the session is pinned (the desktop sidebar's pin); newer pins sort first. */
	readonly pinnedAt?: number;
	/**
	 * Workspace the session belongs to: a conversation's own membership, or its project's.
	 * Missing means the main workspace, or a desktop without workspaces.
	 */
	readonly spaceId?: string;
	/** Set when the session runs in a Git worktree of its project instead of the project directory (ADR-0172). */
	readonly worktree?: RemoteSessionWorktree;
}

export interface RemoteSessionWorktree {
	/** Branch checked out there; missing when HEAD is detached or the worktree is gone. */
	readonly branch?: string;
	/** The worktree directory was deleted, so the session can no longer be opened; only deleting it is left. */
	readonly removed?: boolean;
}

export interface RemoteSessionState {
	readonly status: RemoteSessionStatus;
	/** Human-readable detail such as "compacting" or a retry counter. */
	readonly detail?: string;
	/** Display name of the session's model. */
	readonly model?: string;
	/** `provider/modelId`, as `session.configure` takes it. */
	readonly modelKey?: string;
	/** The session's current thinking level, e.g. "off" or "high". */
	readonly thinkingLevel?: string;
	readonly contextPercent?: number;
	readonly error?: { readonly code: string; readonly message: string };
	/** Present while the desktop waits for an answer that the phone may give. */
	readonly pendingQuestion?: RemoteQuestionRequest;
}

export interface RemoteQuestionOption {
	readonly label: string;
	readonly description: string;
}

export interface RemoteQuestionItem {
	readonly question: string;
	readonly header: string;
	readonly options: readonly RemoteQuestionOption[];
	readonly multiSelect?: boolean;
}

export interface RemoteQuestionRequest {
	readonly requestId: string;
	readonly questions: readonly RemoteQuestionItem[];
}

export interface RemoteQuestionAnswer {
	readonly question: string;
	readonly answers: readonly string[];
}

export type RemoteToolPhase = "generating" | "started" | "updated" | "phase" | "completed" | "failed";

export interface RemoteToolEvent {
	readonly toolCallId: string;
	readonly toolName: string;
	readonly phase: RemoteToolPhase;
	readonly args?: string;
	readonly result?: string;
	readonly label?: string;
	readonly durationMs?: number;
}

export type RemoteMessageEvent =
	| { readonly kind: "user"; readonly text: string; readonly at: number }
	| { readonly kind: "assistant_delta"; readonly text: string }
	| { readonly kind: "thinking_delta"; readonly text: string }
	| { readonly kind: "turn_end"; readonly at: number };

export interface RemoteToolCallSummary {
	readonly toolCallId: string;
	readonly toolName: string;
	readonly args?: string;
	readonly result?: string;
	readonly isError?: boolean;
	readonly durationMs?: number;
}

/**
 * Most characters `tool.result` returns. A sealed frame carries at most ~1 MB of JSON;
 * a longer result answers `too_large` and the phone keeps the preview.
 */
export const REMOTE_MAX_TOOL_RESULT_CHARS = 512 * 1024;

/** Most characters of serialized JSON one `action.run` returns, for the same reason. */
export const REMOTE_MAX_ACTION_RESULT_CHARS = 512 * 1024;

/** `tool.call`: a tool call's whole arguments and result, for a view that renders them (ADR-0173). */
export interface RemoteToolCall {
	readonly toolCallId: string;
	readonly toolName: string;
	/** The complete arguments as JSON text; events and history carry only a preview. */
	readonly args: string;
	readonly result?: string;
	readonly isError?: boolean;
}

/** `tool.result`: a tool call's whole result, where events and history carry a preview. */
export interface RemoteToolResult {
	readonly toolCallId: string;
	readonly toolName: string;
	/** The result's text content, as the model saw it. */
	readonly result: string;
	readonly isError: boolean;
}

/**
 * One installed plugin's Module Federation bundle, as a phone's plugin view host needs it to
 * load and activate the plugin (ADR-0173).
 */
export interface RemotePluginBundle {
	readonly id: string;
	readonly version: string;
	/** Opaque cache key: an installed plugin's `version`; a dev-linked plugin's adds its reload token. */
	readonly revision: string;
	readonly remoteName: string;
	readonly expose: string;
	/** Path inside the plugin directory, e.g. `dist/mf-manifest.json`. */
	readonly entry: string;
	readonly styles: readonly string[];
	/** Language code to a path inside the plugin directory, e.g. `{ en: "locales/en.json" }`. */
	readonly locales: Readonly<Record<string, string>>;
	readonly defaultLocale: string;
	readonly permissions: readonly string[];
}

/** A tool whose call row a plugin replaces with its own component. */
export interface RemotePluginView {
	readonly toolName: string;
	readonly plugin: RemotePluginBundle;
}

/** `plugin.views` response and event payload. */
export interface RemotePluginViews {
	/** Fingerprint of the host page build (hash of its `index.html`); a phone caches the host files by it. */
	readonly hostVersion: string;
	readonly views: readonly RemotePluginView[];
}

/**
 * A swarm as a phone shows it (docs/swarm/core-model.md「适用场景」): its members, their state and
 * spend. A phone that asked for `detail` also gets what its swarm panel draws (ADR-0191); one that did
 * not only learns that a decision is waiting on the desktop.
 */
export interface RemoteSwarmView {
	/**
	 * `ending`: someone has to say what happens to changes that have not landed. `ended` is only sent
	 * with `detail`; without it a finished swarm is `null`.
	 */
	readonly phase: "running" | "paused" | "ending" | "ended";
	/** Present while paused. `app-restart` waits for a decision. */
	readonly pauseReason?: "user-stop" | "app-restart";
	/** US dollars, the whole swarm. */
	readonly costTotal: number;
	/** A worker ran a background command (possibly an external agent), so `costTotal` may leave its spend out. */
	readonly mayExcludeExternalCost: boolean;
	/** Files waiting to land across the workers still in the swarm; landing happens on the desktop. */
	readonly unlandedFileCount: number;
	/** Every member dispatched, retired ones included, in dispatch order. */
	readonly members: readonly RemoteSwarmMember[];
	/** Only for a phone that asked for it. */
	readonly detail?: RemoteSwarmDetail;
}

export interface RemoteSwarmDetail {
	readonly swarmId: string;
	readonly startedAt: number;
	/** What the swarm is for; null when it was recorded before goals were kept. */
	readonly goal: string | null;
	/** The queen's plan, in her order. */
	readonly tasks: readonly RemoteSwarmTask[];
	readonly queen: "thinking" | "standby";
	/** The newest post on the board; a phone showing it reads on from the last one it has. */
	readonly lastPostSeq: number;
	/** Oldest first. */
	readonly landings: readonly RemoteSwarmLanding[];
	/** Swarms this session ran before this one, oldest first. */
	readonly earlier: readonly RemoteEarlierSwarm[];
}

export interface RemoteSwarmTask {
	readonly id: number;
	readonly title: string;
	readonly worker: string | null;
	readonly status: "pending" | "in_progress" | "done" | "cancelled";
}

export interface RemoteEarlierSwarm {
	readonly swarmId: string;
	readonly startedAt: number;
	readonly endedAt: number;
}

/** What a verifier said about landed changes: nothing, that they hold, or something about an older version of them. */
export type RemoteSwarmVerdict = "none" | "verified" | "outdated";

export interface RemoteSwarmLanding {
	readonly id: string;
	readonly worker: string;
	readonly at: number;
	readonly kind: "landed" | "discarded";
	/** The landing was undone, or the discarded changes were restored. */
	readonly reverted: boolean;
	readonly verdict: RemoteSwarmVerdict;
	/** Relative to the session's directory, so `file.read` opens them; may be fewer than `fileCount`. */
	readonly files: readonly string[];
	readonly fileCount: number;
}

export interface RemoteSwarmMemberDetail {
	readonly kind: "general" | "readonly" | "verifier";
	/** One line on what it is here for. */
	readonly title: string | null;
	readonly todos: readonly { readonly content: string; readonly status: "pending" | "in_progress" | "done" }[];
	readonly unlandedFiles: number;
	/** It writes the project directory itself, only these paths; absent for one with its own copy or none. */
	readonly sharedPaths?: readonly string[];
	/** It has started, so `swarm.record` has something to read. */
	readonly hasRecord: boolean;
	/** The pause or a restart cut its last turn short. */
	readonly unfinished: boolean;
}

export interface RemoteSwarmMember {
	/** Board name without the `@`. */
	readonly name: string;
	/** Dispatch order, from 0; picks the member's colour from the shared palette and never changes. */
	readonly colorIndex: number;
	readonly state: RemoteSwarmMemberState;
	/** Absent while the member has no todo list. */
	readonly todo?: { readonly done: number; readonly total: number };
	readonly costTotal: number;
	/** Only for a phone that asked for it. */
	readonly detail?: RemoteSwarmMemberDetail;
}

/** Docs/swarm/ui.md「状态」; `since` is the desktop's clock in epoch milliseconds. */
export type RemoteSwarmMemberState =
	| { readonly kind: "working"; readonly retry?: { readonly used: number; readonly max: number } }
	| { readonly kind: "waiting"; readonly on: "command"; readonly label: string; readonly since: number }
	| { readonly kind: "waiting"; readonly on: "browser"; readonly since: number }
	| { readonly kind: "idle" }
	| { readonly kind: "queued" }
	| { readonly kind: "blocked"; readonly reason: "sync-conflict"; readonly files: number }
	| { readonly kind: "blocked"; readonly reason: "request-failed" }
	| { readonly kind: "retired" }
	/** The whole swarm is paused; every member that has not retired shows this. */
	| { readonly kind: "paused" };

/** `session.swarm` response and event payload; `null` when the session runs no swarm. */
export interface RemoteSwarmUpdate {
	readonly swarm: RemoteSwarmView | null;
}

/** One post on the board. Members are named without the `@`; the queen is `coordinator`. */
export type RemoteSwarmPost =
	| {
			readonly kind: "message";
			readonly seq: number;
			readonly at: number;
			readonly from: string;
			/** Members, `all` or `user`. */
			readonly to: readonly string[];
			readonly intent: "question" | "inform" | "reply";
			readonly text: string;
	  }
	| {
			readonly kind: "event";
			readonly seq: number;
			readonly at: number;
			/** `directive`: the user messaged the worker directly; only its start is on the board. */
			readonly event: "landed" | "discarded" | "retired" | "conflict" | "directive";
			readonly worker: string;
			readonly files?: number;
			readonly verdict?: RemoteSwarmVerdict;
			readonly excerpt?: string;
	  };

/** `swarm.board`: the newest posts, those before `beforeSeq`, or those after `afterSeq`. */
export interface RemoteSwarmBoardRequest {
	/** An earlier swarm of the session; the latest one when absent. */
	readonly swarmId?: string;
	readonly afterSeq?: number;
	readonly beforeSeq?: number;
	readonly limit?: number;
}

export interface RemoteSwarmBoardPage {
	/** In seq order. */
	readonly posts: readonly RemoteSwarmPost[];
	/**
	 * The run of the board this page covers, null when it is empty. Posts meant only for the queen are
	 * inside the run but not in `posts`, so a phone pages by these and never by the posts it got.
	 */
	readonly range: { readonly first: number; readonly last: number } | null;
	/** More posts lie beyond this page in the direction it was read. */
	readonly hasMore: boolean;
}

/** `swarm.record`: a worker's own session, named by worker so no path leaves the desktop. */
export interface RemoteSwarmRecordRequest {
	readonly swarmId?: string;
	readonly worker: string;
	/** Pages like `session.history`. */
	readonly limit?: number;
	readonly before?: string;
}

export interface RemoteSwarmRecord {
	/** The queen's first message to it; null when there is none. */
	readonly brief: string | null;
	readonly entries: readonly RemoteTranscriptEntry[];
	readonly hasMore: boolean;
}

/** What the user can do to the session's current swarm from the phone. Pausing it is `session.abort`. */
export type RemoteSwarmAction =
	/** Lifts a pause; workers cut short carry on. */
	| { readonly kind: "continue" }
	/** Without `unlanded`, answers `needs_choice` when changes have not landed. */
	| { readonly kind: "end"; readonly unlanded?: "land" | "discard" }
	| { readonly kind: "undo_landing"; readonly landingId: string }
	| { readonly kind: "restore_discard"; readonly landingId: string };

export interface RemoteSwarmActionResult {
	/** `refused`: the swarm is no longer in a state that allows it. */
	readonly outcome: "done" | "needs_choice" | "refused";
}

/**
 * `plugin.asset`: without `pluginId` it reads a host page file and `revision` is the `hostVersion`;
 * with `pluginId` it reads a file of that plugin and `revision` is the bundle's `revision`.
 * A stale `revision` answers `file_changed` and the phone asks `plugin.views` again.
 */
export interface RemotePluginAssetRequest {
	readonly pluginId?: string;
	readonly revision: string;
	readonly path: string;
	readonly offset?: number;
	/** Defaults to and is capped at `REMOTE_FILE_CHUNK_BYTES`; phones pass a smaller one over P2P. */
	readonly length?: number;
}

export interface RemotePluginAssetChunk {
	/** Base64, at most `REMOTE_FILE_CHUNK_BYTES` bytes before encoding. */
	readonly data: string;
	readonly offset: number;
	/** Whole file size in bytes. */
	readonly size: number;
	readonly mimeType: string;
}

/** `plugin.call`: the only plugin `ctx` methods a phone's view host may reach (ADR-0173). */
export interface RemotePluginCallRequest {
	readonly pluginId: string;
	readonly method: "storage.list" | "storage.readFile" | "storage.writeFile";
	readonly args: readonly unknown[];
}

export type RemoteTranscriptEntry =
	| { readonly kind: "user"; readonly id: string; readonly text: string; readonly at?: number }
	| {
			readonly kind: "assistant";
			readonly id: string;
			readonly text: string;
			readonly thinking?: string;
			readonly toolCalls: readonly RemoteToolCallSummary[];
			readonly at?: number;
			readonly error?: string;
	  }
	| { readonly kind: "marker"; readonly id: string; readonly text: string; readonly at?: number };

/** A model the session can switch to, with the thinking levels it accepts. */
export interface RemoteModelOption {
	/** `provider/modelId`. */
	readonly key: string;
	readonly name: string;
	readonly provider: string;
	/** Empty when the model has no thinking control; otherwise includes "off" or "none". */
	readonly thinkingLevels: readonly string[];
	readonly defaultThinkingLevel?: string;
	readonly supportsImage: boolean;
}

/**
 * A skill the phone may reference by writing `@skill:<name>` into a prompt. Already filtered and ordered as the desktop
 * composer's picker shows them.
 */
export interface RemoteSkillOption {
	/** What the token carries; the agent looks the skill up by it. */
	readonly name: string;
	/** Display name; omitted when it equals `name`. */
	readonly alias?: string;
	readonly description: string;
	readonly type: "skill";
	/** Where it was installed: `builtin`, `plugin`, `user`, `project`, `market`, `agents-user`… */
	readonly source: string;
}

export type RemoteUploadKind = "image" | "file";

/**
 * Largest attachment the phone may upload in one `session.upload`, before
 * base64. One sealed frame carries at most ~1 MB of JSON, so each attachment
 * travels in its own request and prompts refer to it by `uploadId`.
 */
export const REMOTE_MAX_UPLOAD_BYTES = 700 * 1024;

/**
 * A file or folder the phone may look at, as `file.list` and `file.stat` describe it.
 *
 * `path` is the desktop's canonical form and what the phone passes back to
 * `file.stat`, `file.read` and `file.list`: relative to the session's working
 * directory inside it (the directory itself is ""), `~/…` under the home
 * directory, absolute anywhere else. The phone never builds paths itself
 * (ADR-0139).
 */
export interface RemoteFileEntry {
	readonly name: string;
	readonly path: string;
	readonly isDirectory: boolean;
	readonly size: number;
	/** Milliseconds since the epoch. */
	readonly modifiedAt: number;
}

export interface RemoteFileInfo extends RemoteFileEntry {
	/** Guessed from the extension; a chunk's `mimeType` says what was actually sent (scaled images arrive as JPEG). */
	readonly mimeType: string;
	/** The home directory abbreviated to `~`, for showing where the file lives. */
	readonly displayPath: string;
}

/** One chunk of `file.read`. */
export interface RemoteFileChunk {
	/** base64 of at most `REMOTE_FILE_CHUNK_BYTES`. */
	readonly data: string;
	readonly offset: number;
	/** Size of the whole content being read, which for images is the scaled-down copy. */
	readonly totalSize: number;
	readonly modifiedAt: number;
	readonly mimeType: string;
}

/** Most bytes one `file.read` returns; a chunk has to fit a sealed frame, like an upload. */
export const REMOTE_FILE_CHUNK_BYTES = 700 * 1024;

/** Largest file the phone may preview, the desktop's own preview limit. */
export const REMOTE_MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * The desktop's screen as the phone may see it (ADR-0140). `stopped` while no phone
 * subscribes; `permission_denied` when macOS withholds Screen Recording, so the phone
 * explains it instead of showing black; `unavailable` when capture failed otherwise.
 */
export type RemoteScreenState = "stopped" | "streaming" | "permission_denied" | "unavailable";

/**
 * Whether taps and keys reach the desktop: `permission_denied` when macOS withholds
 * Accessibility, `unsupported` on a system without input injection.
 */
export type RemoteInputState = "ready" | "permission_denied" | "unsupported";

export interface RemoteScreenStatus {
	readonly screen: RemoteScreenState;
	readonly input: RemoteInputState;
}

/**
 * The pointer as the desktop shows it now (arrow, I-beam, hand…), for a phone that draws
 * the pointer itself where its finger put it instead of waiting for the video. Sizes are
 * in the desktop's points; `screenWidth` is the display's, so the phone can scale it.
 */
export interface RemoteScreenCursor {
	/** base64 PNG. */
	readonly image: string;
	readonly width: number;
	readonly height: number;
	/** The point of the image that is the pointer's position, from its top-left. */
	readonly hotspotX: number;
	readonly hotspotY: number;
	readonly screenWidth: number;
}

export interface RemoteDeviceStatus {
	readonly deviceName: string;
	readonly osLabel?: string;
	readonly lanEndpoints: readonly string[];
	readonly relayEnabled: boolean;
	readonly runningSessionCount: number;
	/**
	 * Whether the phone this status goes to may view and operate the desktop's screen.
	 * Desktops before it leave it out; they let every phone view.
	 */
	readonly desktopControl?: boolean;
	/**
	 * The relay this desktop uses now, when access away from its network is on. A phone
	 * that paired with another relay switches to this one. Older desktops leave it out.
	 */
	readonly relayBaseUrl?: string;
	/**
	 * Whether the desktop answers `file.list`, `file.stat` and `file.read` (ADR-0139).
	 * The phone learns it here rather than from the handshake, whose `hello_ack` does not
	 * carry the desktop's capabilities. Older desktops leave it out and drop the link on
	 * those methods, so the phone must not send them.
	 */
	readonly fileRead?: boolean;
	/**
	 * Whether the desktop answers `screen.subscribe` and captures only while a phone
	 * subscribes (ADR-0140). Older desktops leave it out and stream whenever a P2P link
	 * is up; the iPhone does not open one to them.
	 */
	readonly screen?: boolean;
	/**
	 * Whether the desktop answers `tool.result` with a tool call's full result. Tool results
	 * in events and history are cut to a preview; a phone that renders a tool's output asks
	 * for the whole text. Older desktops leave it out and drop the link on that method.
	 */
	readonly toolResult?: boolean;
	/**
	 * Whether the desktop answers `action.run` for the plugin actions it offers to phones
	 * (read-only ones a plugin registered with `remote: true`). Older desktops leave it out
	 * and drop the link on that method.
	 */
	readonly actions?: boolean;
	/**
	 * Whether the desktop answers `plugin.views`, `plugin.asset`, `tool.call` and `plugin.call`
	 * so a phone can render plugin tool-call views in a WebView (ADR-0173). Older desktops leave
	 * it out and drop the link on those methods.
	 */
	readonly pluginViews?: boolean;
	/**
	 * Whether the desktop answers `session.swarm` and then pushes that phone `session.swarm`
	 * events. Older desktops leave it out and drop the link on that method.
	 */
	readonly swarm?: boolean;
	/**
	 * Whether `session.swarm` honours `detail`, and the desktop answers `swarm.board`, `swarm.earlier`,
	 * `swarm.record` and `swarm.action` (ADR-0191). Older desktops leave it out and drop the link on
	 * those methods.
	 */
	readonly swarmDetail?: boolean;
	/**
	 * Whether the desktop answers `project.create` (ADR-0227). Older desktops leave it out and
	 * drop the link on that method.
	 */
	readonly projectCreate?: boolean;
}

/**
 * How `project.create` ended. A folder of that name is never taken over: the phone cannot see
 * what is in it, so the person picks another name.
 */
export type RemoteProjectCreateResult =
	| { readonly status: "created"; readonly project: RemoteProjectSummary }
	| { readonly status: "exists" | "invalid_name" };

/** Sealed follow-up to a manual pairing approval; carries the long-lived credential. */
export interface RemoteDevicePaired {
	readonly pairingId: string;
	readonly mobileSecret: string;
	readonly desktopName: string;
	readonly lanEndpoints: readonly string[];
	readonly relayBaseUrl?: string;
}

export interface RemoteDiagnosticsSnapshot extends RemoteDeviceStatus {
	readonly liveSessionCount: number;
	readonly cpu?: string;
	readonly ram?: string;
}

export interface RemoteRequestPayloads {
	readonly "project.list": undefined;
	/** Makes a folder called `name` in the desktop's workspace directory; `spaceId` as in `session.create`. */
	readonly "project.create": { readonly name: string; readonly spaceId?: string };
	readonly "session.list": { readonly projectCwd?: string; readonly limit?: number } | undefined;
	readonly "session.create":
		| {
				readonly projectCwd?: string;
				/** Workspace for a new conversation; ignored for projects, `"main"` and unknown ids. */
				readonly spaceId?: string;
		  }
		| undefined;
	readonly "session.open": undefined;
	/**
	 * Without `limit`, the newest 240 entries, as phones before paging expect. With it, a page
	 * of at most `limit` entries ending just before the entry `before` names (the newest when
	 * absent); pages are also cut to fit one frame.
	 */
	readonly "session.history": { readonly limit?: number; readonly before?: string } | undefined;
	/** `attachments` are `uploadId`s returned by `session.upload` for the same session. */
	readonly "session.prompt": { readonly text: string; readonly attachments?: readonly string[] };
	readonly "session.upload": {
		readonly kind: RemoteUploadKind;
		readonly name: string;
		readonly mimeType: string;
		/** base64, at most `REMOTE_MAX_UPLOAD_BYTES` once decoded. */
		readonly data: string;
	};
	readonly "model.list": undefined;
	/** `cwd` must be one of `project.list`'s projects; anything else lists global skills only. */
	readonly "skill.list": { readonly cwd?: string } | undefined;
	readonly "session.configure": { readonly modelKey?: string; readonly thinkingLevel?: string };
	readonly "session.rename": { readonly title: string };
	readonly "session.pin": { readonly pinned: boolean };
	readonly "session.delete": undefined;
	readonly "session.respond": {
		readonly requestId: string;
		readonly cancelled: boolean;
		readonly answers: readonly RemoteQuestionAnswer[];
	};
	readonly "session.abort": undefined;
	readonly "session.resume": { readonly lastEventSequence: number };
	readonly "diagnostics.snapshot": undefined;
	/** Lists a folder inside the session's working directory; `path` omitted or "" is the directory itself. */
	readonly "file.list": { readonly path?: string } | undefined;
	/** `path` may be a link exactly as the assistant wrote it: relative, absolute, `~/…` or `file://`. */
	readonly "file.stat": { readonly path: string };
	readonly "file.read": {
		readonly path: string;
		readonly offset: number;
		/** Defaults to, and is capped at, `REMOTE_FILE_CHUNK_BYTES`. */
		readonly length?: number;
		/** From the first chunk, so a file rewritten mid-read answers `file_changed` instead of mixing versions. */
		readonly modifiedAt?: number;
	};
	/**
	 * `true` when the remote desktop screen opens, `false` when it closes or the app
	 * leaves the foreground. The desktop captures only between the two.
	 */
	readonly "screen.subscribe": {
		readonly active: boolean;
		/** The phone draws the pointer itself and wants `screen.cursor` whenever its shape changes. */
		readonly cursor?: boolean;
	};
	/** One tool call of the session, by the `toolCallId` its events and history carry. */
	readonly "tool.result": { readonly toolCallId: string };
	/** A plugin action offered to phones, by its global id, e.g. `plugin.jsk-map.scene-geometry`. */
	readonly "action.run": { readonly actionId: string; readonly input?: unknown };
	readonly "plugin.views": undefined;
	readonly "plugin.asset": RemotePluginAssetRequest;
	/** One tool call of the session, with its full arguments and result. */
	readonly "tool.call": { readonly toolCallId: string };
	readonly "plugin.call": RemotePluginCallRequest;
	/** The session's swarm now; the phone gets `session.swarm` events from then on. */
	readonly "session.swarm": { readonly detail?: boolean } | undefined;
	readonly "swarm.board": RemoteSwarmBoardRequest | undefined;
	/** A swarm the session ran before the current one, in its final state. */
	readonly "swarm.earlier": { readonly swarmId: string };
	readonly "swarm.record": RemoteSwarmRecordRequest;
	readonly "swarm.action": RemoteSwarmAction;
}

export interface RemoteResponsePayloads {
	readonly "project.list": {
		readonly projects: readonly RemoteProjectSummary[];
		/** Custom workspaces in desktop order, main excluded. Missing on an older desktop. */
		readonly spaces?: readonly RemoteSpace[];
	};
	readonly "project.create": RemoteProjectCreateResult;
	readonly "session.list": { readonly sessions: readonly RemoteSessionSummary[] };
	readonly "session.create": { readonly session: RemoteSessionSummary };
	readonly "session.open": { readonly session: RemoteSessionSummary; readonly state: RemoteSessionState };
	readonly "session.history": {
		readonly entries: readonly RemoteTranscriptEntry[];
		/** Older entries exist; ask with `before` set to the first entry's id. Older desktops leave it out. */
		readonly hasMore?: boolean;
		readonly state: RemoteSessionState;
	};
	readonly "session.prompt": { readonly accepted: true };
	readonly "session.upload": { readonly uploadId: string };
	readonly "model.list": { readonly models: readonly RemoteModelOption[] };
	readonly "skill.list": { readonly skills: readonly RemoteSkillOption[] };
	readonly "session.configure": { readonly state: RemoteSessionState };
	readonly "session.rename": { readonly session: RemoteSessionSummary };
	readonly "session.pin": { readonly session: RemoteSessionSummary };
	readonly "session.delete": { readonly deleted: true };
	readonly "session.respond": { readonly responded: true };
	readonly "session.abort": { readonly aborted: true };
	readonly "session.resume": { readonly resumed: true };
	readonly "diagnostics.snapshot": RemoteDiagnosticsSnapshot;
	readonly "file.list": { readonly path: string; readonly entries: readonly RemoteFileEntry[] };
	readonly "file.stat": { readonly file: RemoteFileInfo };
	readonly "file.read": RemoteFileChunk;
	readonly "screen.subscribe": RemoteScreenStatus;
	readonly "tool.result": RemoteToolResult;
	readonly "action.run": { readonly result: unknown };
	readonly "plugin.views": RemotePluginViews;
	readonly "plugin.asset": RemotePluginAssetChunk;
	readonly "tool.call": RemoteToolCall;
	readonly "plugin.call": { readonly result: unknown };
	readonly "session.swarm": RemoteSwarmUpdate;
	readonly "swarm.board": RemoteSwarmBoardPage;
	readonly "swarm.earlier": RemoteSwarmUpdate;
	readonly "swarm.record": RemoteSwarmRecord;
	readonly "swarm.action": RemoteSwarmActionResult;
}

export interface RemoteEventPayloads {
	readonly "device.status": RemoteDeviceStatus;
	readonly "device.paired": RemoteDevicePaired;
	readonly "session.list": { readonly sessions: readonly RemoteSessionSummary[] };
	readonly "session.state": RemoteSessionState;
	readonly "session.message": RemoteMessageEvent;
	readonly "session.tool": RemoteToolEvent;
	readonly "session.input":
		| { readonly kind: "question"; readonly request: RemoteQuestionRequest }
		| {
				readonly kind: "resolved";
				readonly requestId: string;
		  };
	readonly "session.resync": undefined;
	readonly "diagnostics.updated": RemoteDiagnosticsSnapshot;
	/** The screen or input state changed while subscribed, e.g. a permission was granted. */
	readonly "screen.status": RemoteScreenStatus;
	readonly "screen.cursor": RemoteScreenCursor;
	/** The desktop's plugin view list changed (a plugin enabled, disabled or upgraded). */
	readonly "plugin.views": RemotePluginViews;
	/** The session's swarm changed. */
	readonly "session.swarm": RemoteSwarmUpdate;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function num(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const sessionStatuses = new Set<RemoteSessionStatus>([
	"idle",
	"running",
	"thinking",
	"waiting_input",
	"completed",
	"error",
	"aborted",
]);

export function readSessionStatus(value: unknown): RemoteSessionStatus {
	return typeof value === "string" && sessionStatuses.has(value as RemoteSessionStatus)
		? (value as RemoteSessionStatus)
		: "idle";
}

/** Tolerant decoder for the phone: unknown fields are dropped, malformed entries are skipped. */
export function readSessionSummary(value: unknown): RemoteSessionSummary | undefined {
	if (!isRecord(value)) return undefined;
	const id = str(value.id);
	const projectCwd = str(value.projectCwd);
	if (!id || !projectCwd) return undefined;
	return {
		id,
		projectCwd,
		projectName: str(value.projectName) ?? projectCwd,
		title: str(value.title) ?? "",
		preview: str(value.preview),
		updatedAt: num(value.updatedAt) ?? 0,
		status: readSessionStatus(value.status),
		live: value.live === true,
		pinnedAt: num(value.pinnedAt),
		spaceId: str(value.spaceId),
		worktree: isRecord(value.worktree)
			? { branch: str(value.worktree.branch), removed: value.worktree.removed === true }
			: undefined,
	};
}

export function readSessionSummaries(value: unknown): RemoteSessionSummary[] {
	const list = isRecord(value) && Array.isArray(value.sessions) ? value.sessions : [];
	return list.map(readSessionSummary).filter((entry): entry is RemoteSessionSummary => entry !== undefined);
}

export function readQuestionRequest(value: unknown): RemoteQuestionRequest | undefined {
	if (!isRecord(value)) return undefined;
	const requestId = str(value.requestId);
	if (!requestId || !Array.isArray(value.questions)) return undefined;
	const questions = value.questions.filter(isRecord).flatMap((item): RemoteQuestionItem[] => {
		const question = str(item.question);
		if (!question) return [];
		const options = Array.isArray(item.options)
			? item.options.filter(isRecord).flatMap((option): RemoteQuestionOption[] => {
					const label = str(option.label);
					return label ? [{ label, description: str(option.description) ?? "" }] : [];
				})
			: [];
		return [{ question, header: str(item.header) ?? "", options, multiSelect: item.multiSelect === true }];
	});
	return { requestId, questions };
}

export function readSessionState(value: unknown): RemoteSessionState {
	if (!isRecord(value)) return { status: "idle" };
	const errorRecord = isRecord(value.error) ? value.error : undefined;
	return {
		status: readSessionStatus(value.status),
		detail: str(value.detail),
		model: str(value.model),
		modelKey: str(value.modelKey),
		thinkingLevel: str(value.thinkingLevel),
		contextPercent: num(value.contextPercent),
		error: errorRecord
			? { code: str(errorRecord.code) ?? "internal_error", message: str(errorRecord.message) ?? "" }
			: undefined,
		pendingQuestion: readQuestionRequest(value.pendingQuestion),
	};
}

export function readToolEvent(value: unknown): RemoteToolEvent | undefined {
	if (!isRecord(value)) return undefined;
	const toolCallId = str(value.toolCallId);
	const toolName = str(value.toolName);
	const phase = str(value.phase) as RemoteToolPhase | undefined;
	if (!toolCallId || !toolName || !phase) return undefined;
	return {
		toolCallId,
		toolName,
		phase,
		args: str(value.args),
		result: str(value.result),
		label: str(value.label),
		durationMs: num(value.durationMs),
	};
}

export function readMessageEvent(value: unknown): RemoteMessageEvent | undefined {
	if (!isRecord(value)) return undefined;
	switch (value.kind) {
		case "user": {
			const text = str(value.text);
			return text === undefined ? undefined : { kind: "user", text, at: num(value.at) ?? Date.now() };
		}
		case "assistant_delta":
		case "thinking_delta": {
			const text = str(value.text);
			return text === undefined ? undefined : { kind: value.kind, text };
		}
		case "turn_end":
			return { kind: "turn_end", at: num(value.at) ?? Date.now() };
		default:
			return undefined;
	}
}

export function readTranscriptEntries(value: unknown): RemoteTranscriptEntry[] {
	const list = isRecord(value) && Array.isArray(value.entries) ? value.entries : [];
	return list.flatMap((entry): RemoteTranscriptEntry[] => {
		if (!isRecord(entry)) return [];
		const id = str(entry.id);
		if (!id) return [];
		switch (entry.kind) {
			case "user":
				return [{ kind: "user", id, text: str(entry.text) ?? "", at: num(entry.at) }];
			case "assistant":
				return [
					{
						kind: "assistant",
						id,
						text: str(entry.text) ?? "",
						thinking: str(entry.thinking),
						toolCalls: Array.isArray(entry.toolCalls)
							? entry.toolCalls.filter(isRecord).flatMap((call): RemoteToolCallSummary[] => {
									const toolCallId = str(call.toolCallId);
									const toolName = str(call.toolName);
									if (!toolCallId || !toolName) return [];
									return [
										{
											toolCallId,
											toolName,
											args: str(call.args),
											result: str(call.result),
											isError: call.isError === true,
											durationMs: num(call.durationMs),
										},
									];
								})
							: [],
						at: num(entry.at),
						error: str(entry.error),
					},
				];
			case "marker":
				return [{ kind: "marker", id, text: str(entry.text) ?? "", at: num(entry.at) }];
			default:
				return [];
		}
	});
}

export function readDeviceStatus(value: unknown): RemoteDeviceStatus | undefined {
	if (!isRecord(value)) return undefined;
	const deviceName = str(value.deviceName);
	if (!deviceName) return undefined;
	return {
		deviceName,
		osLabel: str(value.osLabel),
		lanEndpoints: Array.isArray(value.lanEndpoints)
			? value.lanEndpoints.filter((entry): entry is string => typeof entry === "string")
			: [],
		relayEnabled: value.relayEnabled === true,
		runningSessionCount: num(value.runningSessionCount) ?? 0,
		desktopControl: typeof value.desktopControl === "boolean" ? value.desktopControl : undefined,
		relayBaseUrl: str(value.relayBaseUrl),
		fileRead: value.fileRead === true,
		screen: value.screen === true,
		toolResult: value.toolResult === true,
		actions: value.actions === true,
		pluginViews: value.pluginViews === true,
		swarm: value.swarm === true,
		swarmDetail: value.swarmDetail === true,
		projectCreate: value.projectCreate === true,
	};
}

export function readDevicePaired(value: unknown): RemoteDevicePaired | undefined {
	if (!isRecord(value)) return undefined;
	const pairingId = str(value.pairingId);
	const mobileSecret = str(value.mobileSecret);
	const desktopName = str(value.desktopName);
	if (!pairingId || !mobileSecret || !desktopName) return undefined;
	return {
		pairingId,
		mobileSecret,
		desktopName,
		lanEndpoints: Array.isArray(value.lanEndpoints)
			? value.lanEndpoints.filter((entry): entry is string => typeof entry === "string")
			: [],
		relayBaseUrl: str(value.relayBaseUrl),
	};
}

export function readProjectSummaries(value: unknown): RemoteProjectSummary[] {
	const list = isRecord(value) && Array.isArray(value.projects) ? value.projects : [];
	return list.flatMap((entry): RemoteProjectSummary[] => {
		if (!isRecord(entry)) return [];
		const cwd = str(entry.cwd);
		if (!cwd) return [];
		return [
			{
				cwd,
				name: str(entry.name) ?? cwd,
				kind: entry.kind === "conversation" ? "conversation" : "project",
				sessionCount: num(entry.sessionCount) ?? 0,
				spaceId: str(entry.spaceId),
			},
		];
	});
}

/** Custom workspaces from a `project.list` result; absent or malformed means none. */
export function readSpaces(value: unknown): RemoteSpace[] {
	const list = isRecord(value) && Array.isArray(value.spaces) ? value.spaces : [];
	return list.flatMap((entry): RemoteSpace[] => {
		if (!isRecord(entry) || !isRecord(entry.icon)) return [];
		const id = str(entry.id);
		const name = str(entry.name);
		const iconValue = str(entry.icon.value);
		if (!id || !name || !iconValue) return [];
		if (entry.icon.kind !== "solar" && entry.icon.kind !== "emoji") return [];
		return [{ id, name, icon: { kind: entry.icon.kind, value: iconValue } }];
	});
}

export function readModelOptions(value: unknown): RemoteModelOption[] {
	const list = isRecord(value) && Array.isArray(value.models) ? value.models : [];
	return list.flatMap((entry): RemoteModelOption[] => {
		if (!isRecord(entry)) return [];
		const key = str(entry.key);
		if (!key) return [];
		const levels = Array.isArray(entry.thinkingLevels)
			? entry.thinkingLevels.filter((level): level is string => typeof level === "string" && level.length > 0)
			: [];
		return [
			{
				key,
				name: str(entry.name) ?? key,
				provider: str(entry.provider) ?? key.split("/")[0] ?? "",
				thinkingLevels: levels,
				defaultThinkingLevel: str(entry.defaultThinkingLevel),
				supportsImage: entry.supportsImage === true,
			},
		];
	});
}

function readFileEntry(value: unknown): RemoteFileEntry | undefined {
	if (!isRecord(value)) return undefined;
	const name = str(value.name);
	const path = str(value.path);
	if (!name || path === undefined) return undefined;
	return {
		name,
		path,
		isDirectory: value.isDirectory === true,
		size: num(value.size) ?? 0,
		modifiedAt: num(value.modifiedAt) ?? 0,
	};
}

export function readFileEntries(value: unknown): RemoteFileEntry[] {
	const list = isRecord(value) && Array.isArray(value.entries) ? value.entries : [];
	return list.map(readFileEntry).filter((entry): entry is RemoteFileEntry => entry !== undefined);
}

export function readFileInfo(value: unknown): RemoteFileInfo | undefined {
	const file = isRecord(value) ? value.file : undefined;
	const entry = readFileEntry(file);
	if (!entry || !isRecord(file)) return undefined;
	return {
		...entry,
		mimeType: str(file.mimeType) ?? "application/octet-stream",
		displayPath: str(file.displayPath) ?? entry.path,
	};
}

export function readFileChunk(value: unknown): RemoteFileChunk | undefined {
	if (!isRecord(value)) return undefined;
	const data = str(value.data);
	const offset = num(value.offset);
	const totalSize = num(value.totalSize);
	if (data === undefined || offset === undefined || totalSize === undefined) return undefined;
	return {
		data,
		offset,
		totalSize,
		modifiedAt: num(value.modifiedAt) ?? 0,
		mimeType: str(value.mimeType) ?? "application/octet-stream",
	};
}

const screenStates = new Set<RemoteScreenState>(["stopped", "streaming", "permission_denied", "unavailable"]);
const inputStates = new Set<RemoteInputState>(["ready", "permission_denied", "unsupported"]);

/** An unknown state from a newer desktop reads as `unavailable` / `unsupported`. */
export function readScreenStatus(value: unknown): RemoteScreenStatus | undefined {
	if (!isRecord(value)) return undefined;
	const screen = str(value.screen);
	const input = str(value.input);
	if (screen === undefined || input === undefined) return undefined;
	return {
		screen: screenStates.has(screen as RemoteScreenState) ? (screen as RemoteScreenState) : "unavailable",
		input: inputStates.has(input as RemoteInputState) ? (input as RemoteInputState) : "unsupported",
	};
}

export function readScreenCursor(value: unknown): RemoteScreenCursor | undefined {
	if (!isRecord(value)) return undefined;
	const image = str(value.image);
	const width = num(value.width);
	const height = num(value.height);
	const screenWidth = num(value.screenWidth);
	if (!image || !width || !height || !screenWidth || width <= 0 || height <= 0 || screenWidth <= 0) return undefined;
	return {
		image,
		width,
		height,
		hotspotX: Math.min(Math.max(num(value.hotspotX) ?? 0, 0), width),
		hotspotY: Math.min(Math.max(num(value.hotspotY) ?? 0, 0), height),
		screenWidth,
	};
}
