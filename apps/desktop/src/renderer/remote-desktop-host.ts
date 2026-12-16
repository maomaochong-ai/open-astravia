import type { RemoteDesktopSignal } from "@astravia/remote-desktop";
import {
	REMOTE_DESKTOP_ICE_SERVERS,
	RemoteDesktopHost,
	SCREEN_TARGET_FPS,
	WebSocketRemoteDesktopSignaling,
	watchScreenStream,
} from "@astravia/remote-desktop";

declare global {
	interface Window {
		astraviaRemoteDesktop?: {
			onInput(message: unknown): void;
			onControlOpen(): void;
			onControlMessage(message: string): void;
			onControlClose(reason?: string): void;
			onControlSend(callback: (message: string) => void): () => void;
			onScreen(callback: (request: { id: number; active: boolean }) => void): () => void;
			screenReady(): void;
			screenResult(id: number, streaming: boolean): void;
		};
	}
}

const params = new URLSearchParams(window.location.search);
const target = params.get("target");
const sessionId = params.get("sessionId");
if (!target || !sessionId) throw new Error("remote desktop host target is missing");
// "demand": capture only while a phone subscribes; otherwise for the whole session.
const onDemand = params.get("screen") === "demand";
// Sharp enough to read zoomed-in text, small enough for the hardware encoder to keep up at
// full frame rate, so dragging stays smooth.
const SCREEN_CAPTURE: DisplayMediaStreamOptions = {
	video: { width: { max: 2560 }, height: { max: 1600 }, frameRate: { max: SCREEN_TARGET_FPS } },
	audio: false,
};

// While the screen is shared, how it is being sent: codec, encoder, frame rate, size, what
// holds it back, how long each frame takes to encode and what the phone asked to be resent.
// Counts and timing only (packages/remote-desktop/AGENTS.md).
let stopStats: (() => void) | undefined;
const watchStats = (streaming: boolean): void => {
	stopStats?.();
	stopStats = streaming
		? watchScreenStream(
				() => host?.sampleScreen() ?? Promise.resolve(undefined),
				(sample) => console.info(line("remote desktop stream", { ...sample, framesPerSecond: sample.encodedFps })),
				(error) =>
					console.warn(
						line("remote desktop stats failed", { error: error instanceof Error ? error.name : "unknown" }),
					),
			)
		: undefined;
};

const signaling = new WebSocketRemoteDesktopSignaling(target);
let host: RemoteDesktopHost | undefined;
const pending: RemoteDesktopSignal[] = [];

// Starting over drops the peer connection and the page's state; the new page reconnects
// signaling and offers again once the phone is there.
let controlOpened = false;
const closeOpenedControl = (reason?: string): void => {
	if (!controlOpened) return;
	controlOpened = false;
	window.astraviaRemoteDesktop?.onControlClose(reason);
};
let restarting = false;
const restart = (reason: string, delayMs = 1_000): void => {
	if (restarting) return;
	restarting = true;
	closeOpenedControl(reason);
	console.warn(line("remote desktop host restarting", { reason }));
	setTimeout(() => window.location.reload(), delayMs);
};

// Once the phone is connected directly, signaling is only needed to negotiate again: the
// relay can restart or drop the socket and the screen, input and control keep flowing.
// Signaling comes back in the background; before that point a drop starts over as before.
const SIGNALING_RETRY_MAX_MS = 30_000;
let signalingRetryMs = 1_000;
let signalingRetry: ReturnType<typeof setTimeout> | undefined;
const signalingHandlers = {
	onSignal(signal: RemoteDesktopSignal) {
		// Types only: never SDP or candidates (packages/remote-desktop/AGENTS.md).
		console.info(line("remote desktop signal received", { type: signal.type }));
		if (host) void host.acceptSignal(signal);
		else pending.push(signal);
	},
	onClose(reason?: string) {
		const state = host?.connectionState;
		console.warn(line("remote desktop signaling closed", { reason, peer: state }));
		if (state === "connected") reconnectSignaling();
		else restart("signaling closed");
	},
};
const reconnectSignaling = (): void => {
	if (signalingRetry || restarting) return;
	const delay = signalingRetryMs;
	signalingRetryMs = Math.min(signalingRetryMs * 2, SIGNALING_RETRY_MAX_MS);
	signalingRetry = setTimeout(() => {
		signalingRetry = undefined;
		signaling.connect(signalingHandlers).then(
			() => {
				signalingRetryMs = 1_000;
				console.info(line("remote desktop signaling reconnected", { peer: host?.connectionState }));
			},
			() => reconnectSignaling(),
		);
	}, delay);
};
const sendSignal = async (signal: RemoteDesktopSignal): Promise<void> => {
	// While signaling is away, late candidates have nowhere to go; the direct link does not need them.
	if (!signaling.connected) return;
	try {
		await signaling.send(signal);
	} catch (error) {
		console.warn(line("remote desktop signal not sent", { type: signal.type, error: String(error) }));
	}
};

try {
	await signaling.connect(signalingHandlers);
} catch (error) {
	// The relay may be down: try again with a fresh page, as when signaling drops.
	restart(`signaling unavailable: ${String(error)}`);
	throw error;
}

const stream = onDemand ? undefined : await navigator.mediaDevices.getDisplayMedia(SCREEN_CAPTURE);
host = new RemoteDesktopHost(
	{
		sessionId,
		// Without STUN this machine offered only its local addresses, so a phone on
		// another network had to find it from its own checks alone.
		rtcConfiguration: { iceServers: [...REMOTE_DESKTOP_ICE_SERVERS] },
		logger: {
			debug: (message, fields) => console.debug(line(message, fields)),
			info: (message, fields) => console.info(line(message, fields)),
			warn: (message, fields) => console.warn(line(message, fields)),
		},
	},
	sendSignal,
	(message) => window.astraviaRemoteDesktop?.onInput(message),
	{
		onOpen: () => {
			controlOpened = true;
			window.astraviaRemoteDesktop?.onControlOpen();
		},
		onMessage: (message) => window.astraviaRemoteDesktop?.onControlMessage(message),
		onClose: (reason) => closeOpenedControl(reason),
	},
);
const removeControlListener = window.astraviaRemoteDesktop?.onControlSend((message) => {
	try {
		host?.sendControl(message);
	} catch (error) {
		console.warn("remote desktop control send failed", error);
		// Main only sends control frames while its transport believes the channel is open.
		// Report the mismatch immediately so main detaches the zombie link instead of flooding logs.
		controlOpened = false;
		window.astraviaRemoteDesktop?.onControlClose(
			error instanceof Error ? error.message : "remote control send failed",
		);
	}
});
await host.start(stream, {
	waitForPeerReady: true,
	// A new viewer is a new peer connection: start over with a fresh page, as when signaling drops.
	onViewerReplaced: () => restart("viewer replaced", 0),
	// With signaling away no phone can tell this page the session ended, so a connection
	// that is gone for good starts over here.
	onConnectionStateChange: (state) => {
		if ((state === "failed" || state === "closed") && !signaling.connected) restart(`peer ${state}`);
	},
});
// A screen shared for the whole session streams from the start.
if (!onDemand) watchStats(true);
for (const signal of pending.splice(0)) await host.acceptSignal(signal);

// Requests run one after another so a quick close-and-reopen cannot leave two captures.
let screenTrack: MediaStreamTrack | undefined;
let screenQueue = Promise.resolve();
const setScreen = async (active: boolean): Promise<boolean> => {
	const current = host;
	if (!current) return false;
	if (!active) {
		screenTrack = undefined;
		watchStats(false);
		await current.replaceScreen(null);
		return false;
	}
	if (screenTrack?.readyState === "live") return true;
	const track = (await navigator.mediaDevices.getDisplayMedia(SCREEN_CAPTURE)).getVideoTracks()[0];
	if (!track) return false;
	await current.replaceScreen(track);
	screenTrack = track;
	watchStats(true);
	return true;
};
const removeScreenListener = onDemand
	? window.astraviaRemoteDesktop?.onScreen(({ id, active }) => {
			screenQueue = screenQueue.then(async () => {
				let streaming = false;
				try {
					streaming = await setScreen(active);
				} catch (error) {
					console.warn("remote desktop screen capture failed", error);
				}
				window.astraviaRemoteDesktop?.screenResult(id, streaming);
			});
		})
	: undefined;
window.addEventListener(
	"beforeunload",
	() => {
		closeOpenedControl("remote desktop host unloading");
		stopStats?.();
		removeControlListener?.();
		removeScreenListener?.();
	},
	{ once: true },
);
if (onDemand) window.astraviaRemoteDesktop?.screenReady();

/** The main process only sees console text, so fields go in as JSON. */
function line(message: string, fields?: unknown): string {
	return fields === undefined ? message : `${message} ${JSON.stringify(fields)}`;
}
