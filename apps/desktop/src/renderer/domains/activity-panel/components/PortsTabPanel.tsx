import { PortsTabPanelView } from "@astravia-org/theme-ui/activity/PortsTabPanelView";
import { standaloneModeAtom } from "@shared/store/standalone-activity-atoms";
import { useAtomValue } from "jotai";
import { usePortsTabPanelModel } from "../hooks/usePortsTabPanelModel";

/**
 * 端口面板：远程项目里把远端的服务接到本机来看。只在远程项目下上栏（见 ports-tab.tsx）。
 * 独立模式下左右分栏，窄栏与浮窗里单列排列。
 */
export function PortsTabPanel(): JSX.Element {
	const model = usePortsTabPanelModel();
	const standalone = useAtomValue(standaloneModeAtom);
	return <PortsTabPanelView {...model} wide={standalone} />;
}
