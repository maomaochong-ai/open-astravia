import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

import { Layout } from "./app/layout";
import { useDocumentMeta, useRoutePath } from "./app/router";
import { initTheme } from "./app/theme";
import { initLang } from "./app/lang";
import { AboutPage } from "./pages/about";
import { DownloadPage } from "./pages/download";
import { FeaturesPage } from "./pages/features";
import { HomePage } from "./pages/home";

function App() {
	const path = useRoutePath();
	useDocumentMeta(path);

	// key 跟着路由走：切页时 React 重建整棵子树，入场动画才会重新播放
	const page = (
		<div className="main-enter" key={path}>
			{path === "/features" ? <FeaturesPage /> : path === "/download" ? <DownloadPage /> : path === "/about" ? <AboutPage /> : <HomePage />}
		</div>
	);

	return <Layout>{page}</Layout>;
}

initTheme();
initLang();

const container = document.getElementById("root");
if (!container) throw new Error("#root is missing from index.html");
createRoot(container).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
