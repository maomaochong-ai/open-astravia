import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { adaptNodeWebSocket, createDesktopWebSocketFactory, type NodeRemoteWebSocket } from "./desktop-websocket.js";

class FakeNodeWebSocket extends EventEmitter implements NodeRemoteWebSocket {
	readonly readyState = 1;
	sent: string[] = [];
	closed: { code?: number; reason?: string } | undefined;
	terminated = false;

	send(data: string): void {
		this.sent.push(data);
	}

	close(code?: number, reason?: string): void {
		this.closed = { code, reason };
	}

	terminate(): void {
		this.terminated = true;
	}
}

describe("desktop Node WebSocket adapter", () => {
	it("maps ws events to the platform-neutral transport contract", () => {
		const nodeSocket = new FakeNodeWebSocket();
		const socket = adaptNodeWebSocket(nodeSocket);
		let opened = false;
		let received = "";
		let closed: { code?: number; reason?: string } | undefined;
		socket.onopen = () => {
			opened = true;
		};
		socket.onmessage = (event) => {
			received = String(event.data);
		};
		socket.onclose = (event) => {
			closed = event;
		};

		nodeSocket.emit("open");
		nodeSocket.emit("message", Buffer.from("hello\n"), false);
		nodeSocket.emit("close", 4001, Buffer.from("Connection replaced"));
		socket.send("outgoing");
		socket.close(4003, "peer is not paired");
		socket.terminate?.();

		expect(opened).toBe(true);
		expect(received).toBe("hello\n");
		expect(closed).toEqual({ code: 4001, reason: "Connection replaced" });
		expect(nodeSocket.sent).toEqual(["outgoing"]);
		expect(nodeSocket.closed).toEqual({ code: 4003, reason: "peer is not paired" });
		expect(nodeSocket.terminated).toBe(true);
	});

	it("connects with the Node ws implementation when no browser WebSocket global exists", async () => {
		const server = new WebSocketServer({ port: 0 });
		await new Promise<void>((resolve) => server.once("listening", resolve));
		const address = server.address();
		if (typeof address === "string" || address === null) throw new Error("WebSocket test server has no TCP port");

		const serverReceived = new Promise<string>((resolve) => {
			server.once("connection", (client) => {
				client.once("message", (data) => resolve(data.toString()));
				client.send("from-server");
			});
		});
		const socket = createDesktopWebSocketFactory()(`ws://127.0.0.1:${address.port}`);
		const clientReceived = new Promise<string>((resolve, reject) => {
			socket.onopen = () => socket.send("from-client");
			socket.onmessage = (event) => resolve(String(event.data));
			socket.onerror = () => reject(new Error("Node WebSocket adapter failed to connect"));
		});

		try {
			expect(await clientReceived).toBe("from-server");
			expect(await serverReceived).toBe("from-client");
		} finally {
			socket.close();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
