import { useEffect, useState } from "react";

/** 窗口是否处于活跃可见状态：用于隐藏/失焦时暂停蜂巢动效。 */
export function useWindowActive(): boolean {
	const [active, setActive] = useState(() =>
		typeof document === "undefined" ? true : document.visibilityState !== "hidden" && document.hasFocus(),
	);

	useEffect(() => {
		const update = (): void => {
			setActive(document.visibilityState !== "hidden" && document.hasFocus());
		};
		update();
		document.addEventListener("visibilitychange", update);
		window.addEventListener("focus", update);
		window.addEventListener("blur", update);
		return () => {
			document.removeEventListener("visibilitychange", update);
			window.removeEventListener("focus", update);
			window.removeEventListener("blur", update);
		};
	}, []);

	return active;
}
