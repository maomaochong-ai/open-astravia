import { join } from "node:path";
import { findLinuxBubblewrapBinary } from "@astravia/runtime-node/sandbox";
import { app } from "electron";

export function resolveLinuxBubblewrapBinary() {
	if (process.platform !== "linux") return undefined;
	const bundledPath = app.isPackaged
		? join(process.resourcesPath, "sandbox", "linux", process.arch, "bwrap")
		: join(process.cwd(), "..", "..", "packages", "runtime-core", "sandbox", "linux", process.arch, "bwrap");
	return findLinuxBubblewrapBinary({ bundledPath });
}
