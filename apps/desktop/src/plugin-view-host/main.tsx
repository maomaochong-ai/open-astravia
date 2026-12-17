import { createRoot } from "react-dom/client";
import { installPluginHostShim } from "../renderer/domains/plugins/runtime/plugin-host-shim";
import { createLocaleStore } from "./locale-store";
import {
	createNativeBridge,
	installNativeReceiver,
	type NativeHostGlobals,
	resolveNativeTransport,
} from "./native-bridge";
import { activatePlugin } from "./plugin-activation";
import { PluginViewRoot } from "./PluginViewRoot";
import { installSdkHostBridge } from "./sdk-host-bridge";
import { applyMode } from "./theme";
import { createViewController } from "./view-controller";
import "./styles.css";

const host = window as unknown as NativeHostGlobals;

// 插件的 `astravia-host://*` 导入（经 index.html 的 import map 落到同源的 shims）读这个全局。
installPluginHostShim();

// render 到来之前先按系统明暗上色，原生显示出来的第一帧不会闪错颜色。
applyMode(window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

const locale = createLocaleStore(document.documentElement.lang || "en");

// render 在 installNativeReceiver 之后才会到来，那时 controller 早已就绪。
const bridge = createNativeBridge({
	transport: resolveNativeTransport(host),
	onRender: (message) => controller.render(message),
});
installSdkHostBridge({ locale, bridge });

const controller = createViewController({
	bridge,
	locale,
	applyMode,
	activate: (bundle) => activatePlugin({ bundle, bridge, locale, baseUrl: window.location.href }),
});

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing root element");
const reportHeight = (height: number): void => bridge.post({ type: "size", height });
createRoot(rootElement).render(<PluginViewRoot controller={controller} onHeight={reportHeight} />);

// 入口都装好之后才告诉原生可以发 render。
installNativeReceiver(host, bridge);
bridge.post({ type: "ready" });
