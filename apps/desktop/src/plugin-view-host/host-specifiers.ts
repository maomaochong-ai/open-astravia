/**
 * 已构建的插件里写死的 `astravia-host://*` 导入。桌面由 Electron 协议（main/plugins/plugin-protocol.ts）提供，
 * 手机 WebView 里没有这个协议，构建时用 import map 把它们改指向同源的 shim 入口。
 * 键是 shim 入口名（shims/<名>.ts 的 `astravia-host-` 之后的部分），值是它顶替的全部说明符。
 */
export const SHIM_PREFIX = "astravia-host-";

export const HOST_SPECIFIERS: Readonly<Record<string, readonly string[]>> = {
	"plugin-sdk": ["astravia-host://plugin-sdk"],
	ui: ["astravia-host://ui", "astravia-host://astravia-ui"],
	"theme-ui-plugin": ["astravia-host://theme-ui-plugin"],
	react: ["astravia-host://react"],
	"react-jsx-runtime": ["astravia-host://react/jsx-runtime"],
	"react-jsx-dev-runtime": ["astravia-host://react/jsx-dev-runtime"],
};
