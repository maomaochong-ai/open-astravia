// The engine template ships inside the plugin bundle as raw text and is
// materialized to ~/.astravia/design-engine/<version>/ at runtime (plugin fs.write
// is project-scoped, so materialization goes through a `node -e` bootstrap).
import engineIndexHtml from "../../engine/index.html?raw";
import enginePackageJson from "../../engine/package.json?raw";
import enginePackageLockJson from "../../engine/package-lock.json?raw";
import engineBridge from "../../engine/src/bridge.ts?raw";
import engineBridgeProtocol from "../../engine/src/bridge-protocol.ts?raw";
import engineIosStatusBar from "../../engine/src/ios/StatusBar.tsx?raw";
import engineMain from "../../engine/src/main.tsx?raw";
import engineOffscreenMark from "../../engine/src/offscreen-mark.ts?raw";
import enginePreloadable from "../../engine/src/preloadable.tsx?raw";
import engineRoundFrame from "../../engine/src/round-frame.ts?raw";
import engineRoutes from "../../engine/src/routes.ts?raw";
import engineStatusBarProbe from "../../engine/src/status-bar-probe.ts?raw";
import engineStorageSync from "../../engine/src/storage-sync.ts?raw";
import engineStyles from "../../engine/src/styles.css?raw";
import engineTouch from "../../engine/src/touch.ts?raw";
import engineTouchGesture from "../../engine/src/touch-gesture.ts?raw";
import engineViteConfig from "../../engine/vite.config.mjs?raw";

export { ENGINE_PROVIDED_PACKAGES, engineRuntimeDependencies } from "./engine-constants";

/** relPath (inside the engine root) → file content. */
export const ENGINE_FILES: Record<string, string> = {
	"package.json": enginePackageJson,
	// 与 package.json 一起 materialize，安装才能走 `npm ci`（见 engine-manager
	// 的 installDependencies）：省掉 ~190 个包的范围解析往返。lock 里的 resolved
	// 主机不会架空镜像——npm 按当前 registry 配置改写下载主机。
	"package-lock.json": enginePackageLockJson,
	"vite.config.mjs": engineViteConfig,
	"index.html": engineIndexHtml,
	"src/main.tsx": engineMain,
	"src/ios/StatusBar.tsx": engineIosStatusBar,
	"src/offscreen-mark.ts": engineOffscreenMark,
	"src/preloadable.tsx": enginePreloadable,
	"src/bridge.ts": engineBridge,
	"src/bridge-protocol.ts": engineBridgeProtocol,
	"src/round-frame.ts": engineRoundFrame,
	"src/routes.ts": engineRoutes,
	"src/status-bar-probe.ts": engineStatusBarProbe,
	"src/storage-sync.ts": engineStorageSync,
	"src/styles.css": engineStyles,
	"src/touch.ts": engineTouch,
	"src/touch-gesture.ts": engineTouchGesture,
};

let cachedFilesHash: string | null = null;

/** Stable content hash so a plugin update re-materializes changed templates. */
export function engineFilesHash(): string {
	if (cachedFilesHash !== null) return cachedFilesHash;
	let hash = 5381;
	for (const key of Object.keys(ENGINE_FILES).sort()) {
		const text = `${key}\0${ENGINE_FILES[key]}`;
		for (let i = 0; i < text.length; i++) {
			hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
		}
	}
	cachedFilesHash = (hash >>> 0).toString(36);
	return cachedFilesHash;
}
