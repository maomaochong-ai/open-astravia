// codemode 沙箱的 worker 线程入口。pi-codemode 默认按自身位置解析 worker，
// 打进主进程 bundle 后那个位置不存在，所以与其他 worker 一样单独成入口，
// 由 agent-runtime/codemode-assets.ts 按同目录路径交给 coding-agent。
import "@earendil-works/pi-codemode/worker";
