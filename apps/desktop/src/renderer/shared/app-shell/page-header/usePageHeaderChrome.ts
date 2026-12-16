import { pageHeaderImmersiveAtom, pageHeaderTitleHiddenAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useLayoutEffect } from "react";

// 页面挂载期间接管顶栏，卸载时复位。必须用 layout effect：普通 effect 在首帧绘制后
// 才执行，页面内大标题与顶栏标题、或浮层页头与普通页头会先同帧出现，看起来像标题叠了一下。
export function usePageHeaderTitleHidden(): void {
	const setHidden = useSetAtom(pageHeaderTitleHiddenAtom);
	useLayoutEffect(() => {
		setHidden(true);
		return () => setHidden(false);
	}, [setHidden]);
}

export function usePageHeaderImmersive(): void {
	const setImmersive = useSetAtom(pageHeaderImmersiveAtom);
	useLayoutEffect(() => {
		setImmersive(true);
		return () => setImmersive(false);
	}, [setImmersive]);
}
