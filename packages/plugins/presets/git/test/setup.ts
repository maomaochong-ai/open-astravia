import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Desktop shares React through Module Federation. Bun can install a separate
// React peer for the host UI's CJS dependencies; mirror that singleton in tests.
const pluginRequire = createRequire(import.meta.url);
const uiRequire = createRequire(resolve(dirname(fileURLToPath(import.meta.url)), "../../../../ui/package.json"));
const sharedReact: unknown = pluginRequire("react");
uiRequire("react");
const hostReact = uiRequire.cache[uiRequire.resolve("react")];
if (hostReact) hostReact.exports = sharedReact;

/**
 * 这个包的 UI 用例背后是**真 git**：一次快照要 `git add -A` + `write-tree`，
 * 撤回还要再 `restore`。默认的 1s 找元素超时在并行跑时会假红——它测的是机器快慢，
 * 不是断言本身。统一抬到 5s；真出问题仍然会红，只是不再抢在 git 写盘之前。
 */
void import("@testing-library/react").then((testingLibrary) => {
	testingLibrary.configure({ asyncUtilTimeout: 5_000 });
});
