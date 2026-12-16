import type { RemoteFrame } from "@astravia/remote-control";
import { describe, expect, it, vi } from "vitest";
import { RendererDataChannelTransport } from "./renderer-data-channel-transport.js";

const hello: RemoteFrame = {
	type: "hello",
	protocolVersion: 2,
	role: "mobile",
	deviceId: "phone",
	deviceName: "Phone",
	capabilities: { chat: true, sessionRead: true },
	connectionId: "connection-1",
	identityKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
	ephemeralKey: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
};

describe("RendererDataChannelTransport", () => {
	it("queues an early frame, then sends validated protocol frames", async () => {
		const port = { send: vi.fn(), close: vi.fn() };
		const transport = new RendererDataChannelTransport(port);
		transport.handleOpen();
		transport.handleMessage(JSON.stringify(hello));
		const received: RemoteFrame[] = [];
		await transport.connect({ onFrame: (frame) => received.push(frame), onClose: vi.fn() });
		expect(received).toEqual([hello]);

		await transport.send(hello);
		expect(port.send).toHaveBeenCalledWith(`${JSON.stringify(hello)}\n`);
	});

	it("closes the channel when the renderer sends an invalid frame", async () => {
		const port = { send: vi.fn(), close: vi.fn() };
		const onClose = vi.fn();
		const transport = new RendererDataChannelTransport(port);
		await transport.connect({ onFrame: vi.fn(), onClose });
		transport.handleOpen();
		transport.handleMessage("not-json");
		expect(port.close).toHaveBeenCalledOnce();
		expect(onClose).toHaveBeenCalledWith("invalid control data channel frame");
		await expect(transport.send(hello)).rejects.toThrow("not open");
	});

	it("closes an opened channel on renderer reload, but keeps pre-open loads ready", async () => {
		const sent: string[] = [];
		const closedReasons: Array<string | undefined> = [];
		const transport = new RendererDataChannelTransport({
			send: (message) => sent.push(message),
			close: () => undefined,
		});
		await transport.connect({
			onFrame: () => undefined,
			onClose: (reason) => closedReasons.push(reason),
		});

		// Initial load or signaling restart before control ever opened must not permanently close transport.
		transport.handleRendererReload();
		expect(closedReasons).toEqual([]);

		transport.handleOpen();
		await transport.send(hello);
		expect(sent).toEqual([`${JSON.stringify(hello)}\n`]);

		// Reload after open must close the transport so main stops routing events into an unopened peer.
		transport.handleRendererReload("remote desktop host reloaded");
		expect(closedReasons).toEqual(["remote desktop host reloaded"]);
		await expect(transport.send(hello)).rejects.toThrow("not open");
	});
});
