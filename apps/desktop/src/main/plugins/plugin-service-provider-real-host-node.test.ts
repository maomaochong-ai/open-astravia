import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginServiceProviderManifest } from "@astravia-org/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstalledPlugin } from "../../preload/api-types/plugins.js";
import { spawnCrossPlatformCommand } from "./command-launcher.js";
import { PluginServiceProviderService } from "./plugin-service-provider-service.js";
import { PluginServiceRuntimeInstaller } from "./plugin-service-runtime-installer.js";

vi.mock("./plugin-catalog.js", () => ({ listPlugins: () => [] }));
vi.mock("electron", () => ({ webContents: { getAllWebContents: () => [] } }));
vi.mock("../logger.js", () => ({ getAppLogger: () => ({ warn: vi.fn() }) }));

const SERVER_SOURCE = `import http from "node:http";
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.url === "/echo" && req.method === "POST") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ echo: JSON.parse(body), pid: process.pid }));
    });
    return;
  }
  res.writeHead(404);
  res.end();
});
server.listen(port, "127.0.0.1");
`;

const temporaryDirectories: string[] = [];
const runningServices: PluginServiceProviderService[] = [];

afterEach(async () => {
	for (const service of runningServices.splice(0)) service.stopAll();
	await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function allocatePort(): Promise<number> {
	return new Promise<number>((resolvePort, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			if (typeof address !== "object" || address === null) {
				server.close();
				reject(new Error("无法分配回环端口"));
				return;
			}
			const port = address.port;
			server.close(() => resolvePort(port));
		});
	});
}

describe("PluginServiceProviderService host-node integration", () => {
	it("installs, starts, health-checks, requests, reports readiness and stops a real host-node service", async () => {
		const platformTag = `${process.platform}-${process.arch}`;
		const root = await mkdtemp(join(tmpdir(), "astravia-host-node-service-"));
		temporaryDirectories.push(root);
		const archive = Buffer.from(SERVER_SOURCE, "utf8");
		const sha256 = createHash("sha256").update(archive).digest("hex");
		const portToken = `$${"{ASTRAVIA_SERVICE_PORT}"}`;
		const manifest: PluginServiceProviderManifest = {
			id: "local-echo",
			runtime: {
				kind: "host-node",
				version: "1.0.0",
				entry: "server.mjs",
				platforms: {
					[platformTag]: {
						executable: "server.mjs",
						artifacts: [{ sha256, archive: "file", destination: "server.mjs" }],
					},
				},
			},
			process: { args: ["--port", portToken] },
			health: { path: "/health", timeoutMs: 5_000, readiness: { mode: "plugin" } },
		};
		const plugin: InstalledPlugin = {
			id: "managed-host-node",
			name: "Managed Host Node",
			version: "1.0.0",
			activeVersion: "1.0.0",
			pluginApiVersion: "^2.0.0",
			entryUrl: "astravia-plugin://managed-host-node/index.js",
			moduleFederation: { remoteName: "managed_host_node", expose: "./plugin" },
			styleUrls: [],
			permissions: [],
			grantedPermissions: [],
			allowedNetworkHosts: [],
			allowedBrowserHosts: [],
			declaredCommands: [],
			grantedCommandNames: [],
			defaultLocale: "en",
			locales: {},
			enabled: true,
			required: false,
			installedAt: "2026-12-29T00:00:00Z",
			updatedAt: "2026-12-29T00:00:00Z",
			source: "remote",
			trustLevel: "community",
			rootPath: root,
			serviceProviders: [manifest],
		};
		const service = new PluginServiceProviderService({
			listPlugins: () => [plugin],
			installer: new PluginServiceRuntimeInstaller(root, platformTag),
			fetchClient: fetch,
			spawnProcess: spawnCrossPlatformCommand,
			resolveHostNodeExecutable: () => process.execPath,
			killProcess: (child: ChildProcess) => {
				child.kill();
			},
			allocatePort,
			broadcast: vi.fn(),
		});
		runningServices.push(service);

		const installed = await service.install(plugin.id, "local-echo", [
			{ destination: "server.mjs", data: archive.toString("base64") },
		]);
		expect(installed.installed).toBe(true);
		expect(installed.version).toBe("1.0.0");

		const starting = await service.start(plugin.id, "local-echo");
		expect(["starting", "ready"]).toContain(starting.phase);
		expect((await service.getStatus(plugin.id, "local-echo")).installed).toBe(true);

		const ready = await service.reportReady(plugin.id, "local-echo", true);
		expect(ready.phase).toBe("ready");

		const connection = await service.connection(plugin.id, "local-echo");
		expect(connection.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
		await expect(service.request(plugin.id, "local-echo", { path: "/health" })).resolves.toMatchObject({
			ok: true,
			body: { ok: true },
		});
		await expect(
			service.request(plugin.id, "local-echo", { path: "/echo", method: "POST", body: { text: "你好" } }),
		).resolves.toMatchObject({
			ok: true,
			body: { echo: { text: "你好" } },
		});

		const stopped = await service.stop(plugin.id, "local-echo");
		expect(stopped.phase).toBe("stopped");
		await expect(fetch(`${connection.baseUrl}/health`)).rejects.toThrow();
	});
});
