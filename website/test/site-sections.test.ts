// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { renderPage } from "./render";

/** 取某个 `data-section` 包裹的区块标记（支持内部再嵌套 section）。 */
function section(markup: string, name: string): string {
	const marker = `data-section="${name}"`;
	const from = markup.indexOf(marker);
	expect(from, `缺少 ${name} 区块`).toBeGreaterThanOrEqual(0);
	const start = markup.lastIndexOf("<section", from);
	const tags = /<\/?section\b/g;
	tags.lastIndex = start;
	let depth = 0;
	for (let match = tags.exec(markup); match; match = tags.exec(markup)) {
		if (match[0] === "</section") {
			depth -= 1;
			if (depth === 0) return markup.slice(start, tags.lastIndex);
		} else {
			depth += 1;
		}
	}
	expect.fail(`${name} 区块没有闭合`);
}

const home = renderPage("home");
const download = renderPage("download");
const about = renderPage("about");

const HOME_SECTIONS = [
	"cover",
	"performance",
	"features",
	"contributors",
	"community",
	"closing",
];

/**
 * 断言的是渲染结果里的内容与事实，不是某个类名或版式——版式可以继续对齐参考站，
 * 这些不能丢。
 */
describe("产品首页", () => {
	it("区块顺序为 cover → performance → features → contributors → community → closing", () => {
		const marks = HOME_SECTIONS.map((name) => home.indexOf(`data-section="${name}"`));
		expect(marks.every((index) => index >= 0)).toBe(true);
		expect([...marks].sort((a, b) => a - b)).toEqual(marks);
	});

	it("首屏是封面：真实应用窗口 + 放大的宠物图，文案与广告位都是 Astravia 自己的", () => {
		const html = section(home, "cover");
		expect(html).toContain("/mascot/maomao-winter.webp");
		expect(html).not.toContain("/mascot/hero.webp");
		expect(html).toContain("为真实工作而生的开源 Harness");
		expect(html).toContain("写得了代码，也做得来设计");
		expect(html).toContain("开源、本地优先的桌面智能体");
		for (const meta of ["协议", "平台", "模型", "价格", "软件免费"]) {
			expect(html).toContain(meta);
		}
		expect(html).toContain("广告位");
		expect(html).not.toContain("赞助商");
		// 封面不是截图位图，而是复用宿主通用组件拼出的窗口结构
		expect(html).toContain('class="host-frame host-theme"');
		expect(html).toContain("host-frame__pet");
		expect(html).toContain("host-side");
		expect(html).toContain("host-chat");
		expect(html).toContain("host-task");
		expect(html).toContain("host-main");
		// 积雪直接复用参考站素材；外壳不再画 macOS 交通灯与右侧辅助图标
		expect(html).toContain("/scene/window-snow.webp");
		expect(html).toContain("/scene/window-snow-front.webp");
		expect(html).toContain("/scene/window-snow-mobile.webp");
		expect(html).not.toContain("host-frame__dots");
		expect(html).not.toContain("host-frame__tools");
		// 应用内头像统一使用 M 标志
		expect(html).toContain("/logo-m.png");
		expect(html).toContain('href="/download"');
		expect(html).toContain('href="https://github.com/maomaochong-ai/open-astravia"');
	});

	it("头部按参考站结构：品牌、纯文字导航、图标动作与下载按钮", () => {
		expect(home).toContain('class="nav__links"');
		expect(home).toContain('class="nav__cta"');
		expect(home).toContain("/logo-m.png");
		expect(home).not.toContain("nav__pill");
		// GitHub 入口带星标数徽章，数字未加载前使用占位而不是 0
		expect(home).toContain('class="nav__gh"');
		expect(home).toContain("nav__gh-logo");
		expect(home).toContain("nav__gh-star");
		expect(home).toContain('class="nav__gh-count"');
		expect(home).toContain("GitHub 星标数");
	});

	it("联系邮箱改为 perfectyork@163.com，收尾标题上方不再放头像", () => {
		expect(home).toContain("perfectyork@163.com");
		expect(home).not.toContain("hello@astravia.dev");
		const closing = section(home, "closing");
		expect(closing).toContain("把下一件事交给 Astravia");
		expect(closing).not.toContain("closing-cta__badge");
	});

	it("TestFlight 入口可点击跳转到公测邀请链接", () => {
		expect(home).toContain("加入 TestFlight 公测");
		const links = [...home.matchAll(/<a[^>]*>[\s\S]*?<\/a>/g)]
			.map((m) => m[0])
			.filter((tag) => tag.includes("加入 TestFlight 公测"));
		expect(links.length).toBeGreaterThanOrEqual(2); // 首屏与收尾各一处
		for (const link of links) {
			expect(link).toContain('href="https://testflight.apple.com/join/Evqsw7xj"');
			expect(link).toContain('target="_blank"');
		}
		expect(home).not.toContain("TestFlight 公测即将开放");
	});






	it("收尾保留石像与页脚字标，且已移除的区块不再渲染", () => {
		const closing = section(home, "closing");
		expect(closing).toContain("/mascot/hero.webp");
		expect(closing).toContain("closing-stone-mascot");
		expect(closing).toContain("OPEN-ASTRAVIA");
		for (const removed of ["swarm", "mobile", "hello", "coding", "remote", "design", "plugins"]) {
			expect(home).not.toContain(`data-section="${removed}"`);
		}
	});

	it("性能与其余能力区块", () => {
		const perf = section(home, "performance");
		expect(perf).toContain("用上一整天，窗口始终跟手");
		for (const point of ["长对话翻多久都跟手", "大改动点开不等待", "切到后台就安静"]) {
			expect(perf).toContain(point);
		}
		const more = section(home, "features");
		expect(more).toContain("除此之外，这些也已经就位");
		expect(more).toContain("自动化");
		expect(more).toContain("知识库");
	});

	it("贡献者、社区与收尾页脚", () => {
		const contributors = section(home, "contributors");
		expect(contributors).toContain("把 Astravia 一起做出来的人");

		const community = section(home, "community");
		expect(community).toContain("进社区和大家碰个头");
		expect(community).toContain("加入 Astravia 的 QQ 频道");
		expect(community).toContain("https://pd.qq.com/s/e131nprec?b=9");

		const closing = section(home, "closing");
		expect(closing).toContain("把下一件事交给 Astravia");
		expect(closing).toContain("出门在外，也能接手电脑上的任务");
		expect(closing).toContain('class="hfooter"');
		expect(closing).toContain("Apache-2.0");
		expect(closing).toContain("一切跑在你自己的机器上。");
		expect(closing).toContain("ASTRAVIA");
		expect(closing).toContain('href="/download"');
		expect(closing).toContain("github.com/maomaochong-ai/open-astravia");
	});

	it("首页只有收尾区块自带的一份页脚，页脚之后没有其他内容", () => {
		expect([...home.matchAll(/<\/footer>/g)]).toHaveLength(1);
		const tail = home.slice(home.lastIndexOf("</footer>"));
		expect(tail).not.toContain("<footer");
		expect(tail).not.toContain("<section");
	});
});

describe("下载页", () => {
	it("首屏是目标网站式的大标题、说明与推荐版本", () => {
		expect(download).toContain("下载 Astravia");
		expect(download).toContain("我们会检测你的设备并推荐合适的版本。点击即可下载，或通过箭头选择其他平台。");
		expect(download).toContain('id="dlPrimary"');
		expect(download).toContain('id="dlPrimaryText"');
	});

	it("桌面三平台的下载入口都在，收在主按钮与「其他版本」里", () => {
		for (const ext of [".dmg", "-win-x64.exe", ".AppImage"]) {
			expect(download).toContain(ext);
		}
		expect(download).toContain("其他版本");
		expect(download).toContain('id="dlMobile"');
		expect(download).toContain("在手机上接着用 Astravia");
		expect(download).toContain("加入 TestFlight 公测");
	});

	it("包含系统要求、模型准备、安装提示与更新说明", () => {
		expect(download).toContain("系统要求");
		expect(download).toContain("开始前准备一个模型");
		expect(download).toContain("安装提示");
		expect(download).toContain("更新");
		expect(download).not.toContain("第一次装上它，可能遇到的几件事");
	});

	it("下载页不再展示服务商图标", () => {
		for (const name of ["openai", "ollama", "kimi", "grok", "mistral", "doubao", "minimax", "zai"]) {
			expect(download).not.toContain(`/download/${name}.webp`);
		}
	});
});

describe("关于页", () => {
	it("是独立页面，四个编号段落都在", () => {
		expect(about).toContain("大家好，我叫毛毛虫");
		expect(about).toContain("为真实工作而生的开源 AI Agent");
		for (const num of ["01", "02", "03", "04"]) {
			expect(about).toContain(`>${num}</span>`);
		}
		expect(about).toContain("为什么选择开源");
	});

	it("不插图：关于页只讲文字，产品截图留在首页封面", () => {
		expect(about).not.toContain("/app/");
		expect(about).not.toContain("/plugins/");
	});
});

describe("品牌口径", () => {
	it("任何页面都不出现竞品名称或衍生表述", () => {
		for (const page of [home, download, about]) {
			expect(page).not.toMatch(/Vetta|Vivi|openvetta/i);
		}
	});

	it("首页把上游「赞助商」统一成「广告位」", () => {
		expect(home).toContain("广告位");
		expect(home).not.toContain("赞助商");
	});

	it("首页不得照抄上游原句", () => {
		const upstreamCopy = [
			"超强大的开源 Harness",
			"把整座蜂巢揣进口袋",
			"说一句，电脑就开工",
			"轮到你了",
			"对了，还有这些",
			"每轮改动一目了然",
			"提交信息不用写",
			"长会话不卡",
			"大改动秒开",
			"后台不吵",
			"来社区聊聊",
			"提问、交流工作流、分享技能和插件，直接和维护者聊。",
			"一起做 Vetta 的人",
			"一起做 Astravia 的人",
		];
		for (const phrase of upstreamCopy) {
			expect(home, `首页出现上游原句：${phrase}`).not.toContain(phrase);
		}
		expect(home).not.toMatch(/Vetta|Vivi|openvetta/i);
		expect(home).not.toContain("赞助商");
	});

	it("保留开源与本地优先的事实表述", () => {
		expect(home).toContain("Apache-2.0");
		expect(home).toContain("一切跑在你自己的机器上。");
	});
});
