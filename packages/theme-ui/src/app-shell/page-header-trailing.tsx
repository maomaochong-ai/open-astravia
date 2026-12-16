import {
	type JSX,
	type ReactNode,
	createContext,
	useCallback,
	useContext,
	useLayoutEffect,
	useMemo,
	useState,
} from "react";

interface PageHeaderTrailing {
	readonly node: ReactNode;
	readonly claim: () => () => void;
}

const PageHeaderTrailingContext = createContext<PageHeaderTrailing | null>(null);

/**
 * 页头最右侧的窗口控制器，交给右侧插槽里的按钮组并进自己那一组（Windows / Linux 上与活动面板开关同组）。
 * 有组件领走时页头不再单独渲染它；`trailing` 是页头原本要放在最右边的内容。
 */
export function PageHeaderTrailingProvider({
	trailing,
	children,
}: {
	readonly trailing: ReactNode;
	readonly children: (trailing: ReactNode) => ReactNode;
}): JSX.Element {
	const [claims, setClaims] = useState(0);
	const claim = useCallback(() => {
		setClaims((count) => count + 1);
		return () => setClaims((count) => count - 1);
	}, []);
	const value = useMemo(() => ({ node: trailing, claim }), [trailing, claim]);
	return (
		<PageHeaderTrailingContext.Provider value={value}>
			{children(claims > 0 ? null : trailing)}
		</PageHeaderTrailingContext.Provider>
	);
}

/** 领走页头的窗口控制器，由调用方负责渲染；不在页头里时返回 null。 */
export function useClaimPageHeaderTrailing(): ReactNode {
	const context = useContext(PageHeaderTrailingContext);
	const claim = context?.claim;
	useLayoutEffect(() => claim?.(), [claim]);
	return context?.node ?? null;
}
