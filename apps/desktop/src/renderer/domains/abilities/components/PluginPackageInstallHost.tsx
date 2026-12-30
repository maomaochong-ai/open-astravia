import { finishPluginPackageInstallAtom, pluginPackageInstallQueueAtom } from "@shared/store/atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { usePluginPackageRequests } from "../hooks/usePluginPackageRequests";
import { PluginPackageInstallStage } from "./PluginPackageInstallStage";

/** 应用级入口：任何页面都能接收 `.astraviapkg`，逐个弹出安装授权舞台。 */
export function PluginPackageInstallHost(): JSX.Element | null {
	usePluginPackageRequests();
	const path = useAtomValue(pluginPackageInstallQueueAtom)[0];
	const finish = useSetAtom(finishPluginPackageInstallAtom);
	return path ? (
		<PluginPackageInstallStage
			key={path}
			source={{
				path,
				install: async (preview) => {
					await window.astravia.plugins.installFromPath(preview.path, {
						source: "archive",
						expectedId: preview.id,
						expectedVersion: preview.version,
						expectedSha256: preview.sha256,
					});
				},
				onClose: () => finish(path),
			}}
		/>
	) : null;
}
