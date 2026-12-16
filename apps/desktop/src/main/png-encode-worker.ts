import { parentPort } from "node:worker_threads";
import { encodeOpaqueBgraToPng } from "./plugins/png-encode.js";
import type { PngEncodeRequest, PngEncodeResponse } from "./plugins/png-encode-worker-client.js";

if (!parentPort) throw new Error("PNG encode requires a worker port");
const port = parentPort;
port.on("message", ({ id, pixels, width, height }: PngEncodeRequest) => {
	let response: PngEncodeResponse;
	try {
		response = { id, base64: encodeOpaqueBgraToPng(new Uint8Array(pixels), width, height).toString("base64") };
	} catch (error) {
		response = { id, error: error instanceof Error ? error.message : String(error) };
	}
	port.postMessage(response);
});
