import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.resetModules();
});

it("subscribes through the renderer bridge, samples the real host, then stops capture and polling", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(0);
	vi.spyOn(console, "info").mockImplementation(() => undefined);
	vi.spyOn(console, "debug").mockImplementation(() => undefined);
	const track = { kind: "video", stop: vi.fn(), getSettings: () => ({ width: 2560, height: 1600 }) };
	const capture = vi.fn(async () => ({ getVideoTracks: () => [track] }));
	vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia: capture } });
	const sender = {
		track: null as MediaStreamTrack | null,
		parameters: { encodings: [{}] } as RTCRtpSendParameters,
		getParameters: () => structuredClone(sender.parameters),
		setParameters: async (parameters: RTCRtpSendParameters) => {
			sender.parameters = parameters;
		},
		replaceTrack: async (next: MediaStreamTrack | null) => {
			sender.track = next;
		},
	};
	const getStats = vi.fn(
		async () =>
			new Map<string, Record<string, unknown>>([
				[
					"out",
					{
						id: "out",
						type: "outbound-rtp",
						kind: "video",
						timestamp: Date.now(),
						framesEncoded: Date.now() * 0.03,
						totalEncodeTime: Date.now() * 0.0003,
						framesPerSecond: 30,
						qualityLimitationReason: "none",
					},
				],
			]),
	);
	vi.stubGlobal(
		"RTCPeerConnection",
		class {
			addTransceiver() {
				return { sender };
			}
			createDataChannel() {
				return { readyState: "connecting" };
			}
			getStats = getStats;
		},
	);
	vi.stubGlobal(
		"WebSocket",
		class {
			onopen: (() => void) | null = null;
			constructor() {
				void Promise.resolve().then(() => this.onopen?.());
			}
		},
	);
	let screen: ((request: { id: number; active: boolean }) => void) | undefined;
	const screenResult = vi.fn();
	const page = Object.assign(new EventTarget(), {
		location: {
			search: "?target=ws%3A%2F%2Ftest.invalid&sessionId=pairing_0123456789abcdefghijklmnop&screen=demand",
		},
		astraviaRemoteDesktop: {
			onControlSend: () => () => undefined,
			onScreen: (callback: typeof screen) => {
				screen = callback;
				return () => undefined;
			},
			screenReady: vi.fn(),
			screenResult,
		},
	});
	vi.stubGlobal("window", page);
	await import("./remote-desktop-host.js");
	expect(capture).not.toHaveBeenCalled();
	screen?.({ id: 1, active: true });
	await vi.waitFor(() => expect(screenResult).toHaveBeenCalledWith(1, true));
	expect(capture).toHaveBeenCalledWith(
		expect.objectContaining({ video: expect.objectContaining({ frameRate: { max: 30 } }) }),
	);
	expect(sender.parameters).toMatchObject({
		degradationPreference: "maintain-framerate",
		encodings: [{ maxFramerate: 30 }],
	});
	await vi.advanceTimersByTimeAsync(2200);
	expect(getStats).toHaveBeenCalledTimes(2);
	screen?.({ id: 2, active: false });
	await vi.waitFor(() => expect(screenResult).toHaveBeenCalledWith(2, false));
	expect(track.stop).toHaveBeenCalledOnce();
	expect(sender.track).toBeNull();
	await vi.advanceTimersByTimeAsync(5000);
	expect(getStats).toHaveBeenCalledTimes(2);
	page.dispatchEvent(new Event("beforeunload"));
});

it("notifies main to close control on send failure or reload after open, but not on early signaling restart", async () => {
	vi.useFakeTimers();
	const warnings: unknown[][] = [];
	vi.spyOn(console, "warn").mockImplementation((...args) => {
		warnings.push(args);
	});
	vi.spyOn(console, "info").mockImplementation(() => undefined);
	vi.spyOn(console, "debug").mockImplementation(() => undefined);
	const controlChannels: Array<{
		readyState: string;
		onopen?: () => void;
		onclose?: () => void;
		send: (message: string) => void;
	}> = [];
	const sockets: Array<{ onopen: (() => void) | null; onclose: ((ev: { reason?: string }) => void) | null }> = [];
	const sender = {
		track: null as MediaStreamTrack | null,
		parameters: { encodings: [{}] } as RTCRtpSendParameters,
		getParameters: () => structuredClone(sender.parameters),
		setParameters: async () => undefined,
		replaceTrack: async () => undefined,
	};
	vi.stubGlobal(
		"RTCPeerConnection",
		class {
			connectionState: RTCPeerConnectionState = "new";
			signalingState: RTCSignalingState = "stable";
			addTransceiver() {
				return { sender };
			}
			createDataChannel(label: string) {
				const ch = { readyState: "connecting", send: () => undefined };
				if (label === "astravia-control-v2") controlChannels.push(ch);
				return ch;
			}
		},
	);
	vi.stubGlobal(
		"WebSocket",
		class {
			onopen: (() => void) | null = null;
			onclose: ((ev: { reason?: string }) => void) | null = null;
			constructor() {
				sockets.push(this);
				void Promise.resolve().then(() => this.onopen?.());
			}
		},
	);

	let onControlSend: ((message: string) => void) | undefined;
	let openCount = 0;
	const closedReasons: Array<string | undefined> = [];
	const page = Object.assign(new EventTarget(), {
		location: {
			search: "?target=ws%3A%2F%2Ftest.invalid&sessionId=pairing_0123456789abcdefghijklmnop&screen=demand",
			reload: () => undefined,
		},
		astraviaRemoteDesktop: {
			onInput: () => undefined,
			onControlOpen: () => {
				openCount += 1;
			},
			onControlMessage: () => undefined,
			onControlClose: (reason?: string) => {
				closedReasons.push(reason);
			},
			onControlSend: (callback: (message: string) => void) => {
				onControlSend = callback;
				return () => {
					onControlSend = undefined;
				};
			},
			onScreen: () => () => undefined,
			screenReady: () => undefined,
			screenResult: () => undefined,
		},
	});
	vi.stubGlobal("window", page);

	await import("./remote-desktop-host.js");
	// 1. A send arriving while the control channel is not open immediately tells main to close the zombie transport.
	onControlSend?.('{"type":"sealed"}');
	expect(warnings.some((args) => args[0] === "remote desktop control send failed")).toBe(true);
	expect(closedReasons).toEqual(["remote control channel is not open"]);

	// 2. Once opened, unloading or restarting tells main to close the transport so it cannot stay zombie after reload.
	closedReasons.length = 0;
	controlChannels[0]!.readyState = "open";
	controlChannels[0]!.onopen?.();
	expect(openCount).toBe(1);
	sockets[0]!.onclose?.({ reason: "relay dropped" });
	expect(closedReasons).toEqual(["signaling closed"]);
	page.dispatchEvent(new Event("beforeunload"));
	// Already closed once during restart; beforeunload does not duplicate.
	expect(closedReasons).toEqual(["signaling closed"]);
});

it("does not close main control transport when signaling restarts before control ever opened", async () => {
	vi.useFakeTimers();
	vi.spyOn(console, "warn").mockImplementation(() => undefined);
	vi.spyOn(console, "info").mockImplementation(() => undefined);
	const sockets: Array<{ onopen: (() => void) | null; onclose: ((ev: { reason?: string }) => void) | null }> = [];
	const sender = {
		track: null as MediaStreamTrack | null,
		parameters: { encodings: [{}] } as RTCRtpSendParameters,
		getParameters: () => structuredClone(sender.parameters),
		setParameters: async () => undefined,
		replaceTrack: async () => undefined,
	};
	vi.stubGlobal(
		"RTCPeerConnection",
		class {
			connectionState: RTCPeerConnectionState = "new";
			signalingState: RTCSignalingState = "stable";
			addTransceiver() {
				return { sender };
			}
			createDataChannel() {
				return { readyState: "connecting", send: () => undefined };
			}
		},
	);
	vi.stubGlobal(
		"WebSocket",
		class {
			onopen: (() => void) | null = null;
			onclose: ((ev: { reason?: string }) => void) | null = null;
			constructor() {
				sockets.push(this);
				void Promise.resolve().then(() => this.onopen?.());
			}
		},
	);
	const closedReasons: Array<string | undefined> = [];
	const page = Object.assign(new EventTarget(), {
		location: {
			search: "?target=ws%3A%2F%2Ftest.invalid&sessionId=pairing_0123456789abcdefghijklmnop&screen=demand",
			reload: () => undefined,
		},
		astraviaRemoteDesktop: {
			onInput: () => undefined,
			onControlOpen: () => undefined,
			onControlMessage: () => undefined,
			onControlClose: (reason?: string) => {
				closedReasons.push(reason);
			},
			onControlSend: () => () => undefined,
			onScreen: () => () => undefined,
			screenReady: () => undefined,
			screenResult: () => undefined,
		},
	});
	vi.stubGlobal("window", page);

	await import("./remote-desktop-host.js");
	sockets[0]!.onclose?.({ reason: "relay restart" });
	page.dispatchEvent(new Event("beforeunload"));
	expect(closedReasons).toEqual([]);
});
