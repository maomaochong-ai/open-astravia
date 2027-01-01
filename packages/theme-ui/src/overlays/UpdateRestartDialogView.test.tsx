import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UpdateRestartDialogView } from "./UpdateRestartDialogView";

// electron-updater 的 GitHub provider 取的是 Atom feed 里已经渲染过的 HTML。
const FEED_HTML = "<h2>新增</h2><ul><li><strong>内置浏览器</strong>可以从标签页菜单添加了</li></ul>";

function renderDialog(releaseNote: string): string {
	return renderToStaticMarkup(
		<UpdateRestartDialogView
			bannerSrc={undefined}
			closeLabel="关闭"
			onClose={() => {}}
			overlayRef={createRef<HTMLDivElement>()}
			releaseNote={releaseNote}
			title="Astravia 0.5.94 版本介绍"
			visible
		/>,
	);
}

/**
 * 断言按下标点在渲染结果里出现，而不是匹配裸标签：Markdown 渲染器会给标题、列表项
 * 挂上排版类名，写死 `<h2>新增</h2>` 会在任何一次排版调整后误报——它该锁的是
 * 「HTML 被当成 HTML 渲染、没有被转义成文本」，不是具体属性。
 */
describe("UpdateRestartDialogView", () => {
	it("把 feed 里的 HTML 当 HTML 渲染，而不是把标签打成文本", () => {
		const html = renderDialog(FEED_HTML);

		expect(html).toMatch(/<h2[^>]*>新增<\/h2>/);
		expect(html).toMatch(/<strong[^>]*>内置浏览器<\/strong>/);
		expect(html).not.toContain("&lt;h2&gt;");
		expect(html).not.toContain("&lt;ul&gt;");
	});

	it("Markdown 文本被渲染成结构，而不是原样输出", () => {
		const html = renderDialog("## 新增\n\n- **内置浏览器**可以从标签页菜单添加了");

		expect(html).toMatch(/<h2[^>]*>新增<\/h2>/);
		expect(html).toMatch(/<strong[^>]*>内置浏览器<\/strong>/);
		expect(html).toMatch(/<li[^>]*>/);
	});

	// 回归：对话框里的说明按卡片高度裁切，长版本到此为止；没有这条入口，
	// 用户只能读到前面几条，与设置页卡片的行为也对不上。
	it("给出 onViewMore 时渲染「查看更多」入口", () => {
		const withMore = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				onClose={() => {}}
				onViewMore={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				releaseNote="## 新增\n\n- 一条改动"
				title="发现新版本"
				viewMoreLabel="查看更多"
				visible
			/>,
		);
		expect(withMore).toContain("查看更多");

		const withoutMore = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				releaseNote="## 新增\n\n- 一条改动"
				title="发现新版本"
				visible
			/>,
		);
		expect(withoutMore).not.toContain("查看更多");
	});

	// 跨多个版本更新时，最新一版的正文在上面，中间各版折叠在下面；只有真的存在时才出现。
	it("带上更早版本的说明时列出折叠项，并给出完整更新记录入口", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				earlierReleaseNotes={[
					{ id: "0.6.23", note: "### 新增\n\n- 功能 B", title: "Astravia 0.6.23" },
				]}
				earlierTitle="更早的版本"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				releaseNote="### 新增\n\n- 功能 C"
				title="发现新版本"
				viewAll={{ label: "查看全部更新记录", onClick: () => {} }}
				visible
			/>,
		);

		expect(html).toContain("更早的版本");
		expect(html).toContain("Astravia 0.6.23");
		expect(html).toContain("查看全部更新记录");
		expect(html).toContain("rounded-xl bg-secondary/40");
		expect(html).toContain("divide-y divide-border/60");
		expect(html).not.toContain("rounded-xl border border-border/60");
		// 折叠项的正文要展开后才渲染，静态首帧里不出现。
		expect(html).not.toContain("功能 B");
	});

	it("带上赞助位时标明广告位并展示介绍", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				sponsors={[
					{
						id: "acme",
						name: "Acme",
						tagline: "一句话",
						icon: "data:image/png;base64,AA==",
						badge: "广告位",
						onOpen: () => {},
					},
				]}
				title="发现新版本"
				visible
			/>,
		);
		expect(html).toContain("广告位");
		expect(html).toContain("Acme");
		expect(html).toContain("一句话");
	});

	it("没有更早版本时不渲染折叠区与完整记录入口", () => {
		const html = renderDialog("## 新增\n\n- 一条改动");

		expect(html).not.toContain("更早的版本");
	});

	it("没有正文时显示占位文案", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				emptyText="暂无这个版本的介绍。"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				title="Astravia 0.5.94 版本介绍"
				visible
			/>,
		);

		expect(html).toContain("暂无这个版本的介绍。");
	});

	it("有底部动作时才渲染底栏按钮", () => {
		const withAction = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				primary={{ label: "立即更新", onClick: () => {} }}
				title="发现新版本"
				visible
			/>,
		);
		expect(withAction).toContain("立即更新");

		const withoutAction = renderDialog("## 新增");
		expect(withoutAction).not.toContain("立即更新");
	});

	it("头部保留插画，蒙版之上是徽章与版本号大字", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				badge={{ label: "可更新", tone: "primary" }}
				bannerSrc="./update-banner.webp"
				bannerVersion="0.6.49"
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				title="发现新版本 0.6.49"
				visible
			/>,
		);

		// 插画本身不动，只在它上面压一层蒙版。
		expect(html).toContain('src="./update-banner.webp"');
		expect(html).toContain("bg-gradient-to-t");
		expect(html).toContain("可更新");
		expect(html).toContain(">0.6.49</span>");
	});

	it("没有插画的主题不留空方框，只留一条徽章带", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				badge={{ label: "已是最新", tone: "neutral" }}
				bannerSrc={undefined}
				bannerVersion="0.6.48"
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				title="已是最新版本"
				visible
			/>,
		);

		expect(html).toContain("已是最新");
		expect(html).not.toContain("<img");
		expect(html).not.toContain("0.6.48");
	});

	it("下载中把进度提升成大字，说明句不再重复百分比", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				badge={{ label: "下载中 42%", tone: "primary" }}
				bannerSrc={undefined}
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				status={{
					detail: "可关闭窗口，下载会在后台继续",
					kind: "progress",
					progress: 0.42,
					text: "已下载 42%，可关闭窗口",
				}}
				title="正在下载 0.6.49"
				visible
			/>,
		);

		expect(html).toContain(">42<");
		expect(html).toContain("可关闭窗口，下载会在后台继续");
		// 完整句子只给读屏，屏幕上不再出现第二遍百分比。
		expect(html).toContain('class="sr-only"');
	});

	it("出错原因包在危险色块里，而不是一行普通正文", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				status={{ kind: "error", text: "网络连接被重置" }}
				title="检查更新失败"
				visible
			/>,
		);

		expect(html).toContain("网络连接被重置");
		expect(html).toContain("bg-destructive/10");
		expect(html).not.toContain("border-l-2");
	});
	it("就绪态的主按钮带呼吸圈，蒙版走主题 Token 而不是写死的黑", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc="./update-banner.webp"
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				primary={{ emphasis: true, label: "立即重启", onClick: () => {} }}
				title="0.6.49 已准备好"
				visible
			/>,
		);

		// 呼吸挂在按钮的 ::after 上（styles.css 的 .update-cta-breathe），不动按钮自身的投影。
		expect(html).toContain("update-cta-breathe");
		// 蒙版跟背景 Token 走：浅色主题下也要读得出来。
		expect(html).toContain("from-background/80");
		expect(html).not.toContain("from-black/");
	});

	it("没有 emphasis 的按钮不呼吸：只有真正能动手的那一步才晃", () => {
		const html = renderToStaticMarkup(
			<UpdateRestartDialogView
				bannerSrc={undefined}
				closeLabel="关闭"
				onClose={() => {}}
				overlayRef={createRef<HTMLDivElement>()}
				primary={{ label: "立即更新", onClick: () => {} }}
				title="发现新版本"
				visible
			/>,
		);

		expect(html).not.toContain("update-cta-breathe");
	});

});
