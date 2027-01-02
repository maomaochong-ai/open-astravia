import "./home/host/host-theme.css";
import { HomeCover } from "./home/Cover";
import { HomeFeatures } from "./home/Features";
import { HomePerformance } from "./home/Performance";
import { HomeClosing, HomeCommunity, HomeContributors } from "./home/Social";

/**
 * 首页编排：按上游结构顺序拼接各区块。
 * 每个区块自己 import 样式与数据，这里只负责顺序，不承载任何业务内容。
 */
export function HomePage() {
	return (
		<>
			<HomeCover />
			<HomePerformance />
			<HomeFeatures />
			<HomeContributors />
			<HomeCommunity />
			<HomeClosing />
		</>
	);
}
