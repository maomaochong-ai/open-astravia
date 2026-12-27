# 0036 插件内参数化 3D 建模引擎、片场模型持久化与画布标签关闭

- 状态：已接受
- 日期：2026-12-26
- 相关：0021 3D 导演台 Dock、0034 节点样式与全部功能

## 背景

用户报告三类问题：

1. 视频生成节点底部控件栏的「视频生成」标签在模型与参数选择器占满一行时被挤成两行（「视频生 / 成」）。
2. 画布顶部标签栏中的互动影游标签没有关闭按钮，成为常驻标签；用户无法像关闭画布标签那样关闭它们。
3. 画布侧栏与底部 Dock 的「3D 建模工作室 / 3D 虚拟片场」与参考实现差距明显：参考实现能真正建模并得到 GLB 与多视角参考图，而插件里的「建模代码」对话框只能把 JSON `parts` 粗略映射成几个内置基础道具，或把整段 JSON 当作片场快照应用；导入的 GLB/OBJ 模型只存在内存状态里，关闭工作台后即丢失，无法持久化到 `stage3d` 节点。

定位事实：

- `ContentGenerationControls` 的节点类型标签容器是 `flex h-8 items-center gap-1.5 px-1.5`，没有 `shrink-0` / `whitespace-nowrap`，在 `.cc-dock-footer-controls` 中会被选中器挤压缩行。
- 画布标签栏中，`CanvasDocumentTabs` 的每个画布页签在多画布时都带 `.cc-tab-close`，但 `ContentCreationPanel` 紧随其后渲染的互动影游页签只是裸 `<button className="cc-tab-pill">`，既没有关闭按钮，也不能从已加载列表里剔除；每次重新进入工作室都会从 `interactiveStories.load` 重新出现。
- `Director3DWorkbench` 的建模对话框只有 `buildModelingCode()`（导出片场快照 JSON）与 `applyModelingCode()`（把 `parts` 转成 `StageProp` 的 `box/sphere/pillar`）；没有真实几何构建、没有导出、没有预览。`modelAssets` 仅保存在 React state，`ContentStage3DNodeData` 没有对应字段，`onApplyPrompt` 与 `syncAllCameras` 传递的片场数据也不含模型，因此导入/生成的 GLB 在重开后消失。
- 宿主桌面端没有参考实现所用的外部 Sculta 建模服务（`/3d/sculta/*`）；插件侧不能依赖该后端，也没有子进程执行能力。

## 决策

1. **节点控件标签不换行**：`ContentGenerationControls` 的类型标签容器新增 `shrink-0 whitespace-nowrap`；空间不足时由外层 `.cc-dock-footer-controls` 横向滚动，而不是压缩文字。

2. **互动影游标签与画布标签一致可关闭**：
   - 页签从 `<button>` 改为与 `CanvasDocumentTabs` 相同的 `div[role=tab]`，支持点击与 Enter/Space 打开，并在右侧渲染 `.cc-tab-close`（`data-testid="interactive-doc-tab-close-<id>"`）。
   - 关闭标签在 `InteractiveStoryWorkbench` 新增的 localStorage 关闭记录（按工作区 `cwd` 隔离）中登记并立即从标签栏移除；故事本身仍保留在互动影游中心。重新从互动影游中心打开该故事（`rememberLastStory`）会清除关闭记录并让标签重新出现。
   - 文案新增 `canvas.tabs.close`（中英文成对）。

3. **插件内真实参数化建模引擎**（`src/studio/modeling-engine.ts`）：
   - 建模代码为声明式 JS 对象字面量：`export default { name, parts }`，`parts` 支持 `box / sphere / cylinder / cone / torus / capsule / pipe / plane` 原语，以及 `at / rot / scale / size / radius / radiusTop / radiusBottom / height / tube / outerRadius / innerRadius / segs / color / roughness / metalness / emissive / emissiveIntensity / opacity` 等参数；坐标默认米、Y 向上。
   - 自带递归下降对象字面量解析器：支持注释、未加引号的键、单/双引号字符串、尾随逗号，并校验未知原语、空 `parts` 与部件数量上限，不执行任何用户代码。
   - `buildModelingModel` 用 Three.js 生成真实网格（`BoxGeometry / CylinderGeometry / SphereGeometry / ConeGeometry / TorusGeometry / CapsuleGeometry`，`pipe` 用带孔 `ExtrudeGeometry`）与可统计的网格数/三角面数；`exportModelingGlb` 通过 `GLTFExporter` 生成二进制 GLB；`renderModelingViews` 在支持 WebGL 的环境用离屏渲染器输出 front/right/back/iso 四视图，`composeQuadView` 合成 2×2 参考图；无 WebGL 时返回空预览但构建/导出仍可用。
   - 建模对话框改为完整工作流：预设模型（路灯/凉亭/室内空间/展示台，文案中英文成对）、代码编辑、**构建模型**（显示网格/三角面统计与四视图）、**下载 GLB**、**四视图加入画布**（调用已有 `onSyncCameras` 链接回调生成图片节点）、**应用到场景**（向当前片场追加一个 `kind: "model"` 道具）。旧的片场快照 JSON 仍可作为兼容输入应用到当前场景。

4. **3D 片场模型持久化**：
   - 新增 `src/studio/stage-model-assets.ts`：把 `Record<propId, { name, format, data }>` 序列化为 base64 负载并反序列化回 `ArrayBuffer / string`，支持 GLB/GLTF/OBJ。
   - `ContentStage3DNodeData` 增加可选的 `modelAssets` 字段；`Director3DWorkbench` 从 `initialStageData.modelAssets` 初始化模型状态，并在 `stagePayload()` 中统一写回（`onApplyPrompt`、`syncAllCameras` 与四视图加入画布共用同一份片场数据）。
   - 删除模型道具时同步移除对应资产；复制模型道具时复制资产；切换场景预设时清空旧模型资产；测试覆盖“生成模型 → 应用 → 重新打开片场后仍存在”。
   - 解析到的 `modelAssets` 沿用片场 `Stage` 结构的 `Type.Unknown()` 持久化，无需升级项目文档版本。

## 考虑过的方案

- **接入参考实现的外部 Sculta 后端/二进制** —— 当前宿主没有该服务与命令执行能力，插件也不能捆绑 GPL 二进制；改为用仓库已依赖的 Three.js 在插件内完成参数化建模、GLB 导出与离屏四视图，功能闭环且零外部依赖。
- **继续把 `parts` 转成内置 box/sphere 道具** —— 否决：无法得到真实模型/GLB/多视角参考图，正是用户报告的「不能真正建模」。
- **将 GLB 存为项目资产（`kind: model3d`）** —— 当前 `ContentAsset.kind` 与导入链路没有 model3d 类型，需要跨宿主扩展资源模型；参数化模型 GLB 体量通常很小，直接以 base64 存入片场节点数据即可在现有文档 schema 下跨刷新保留，后续如有大型 GLB 库需求再升级为资产存储。
- **关闭互动影游标签时直接删除故事** —— 否决：会误删用户在互动影游中心的创作；关闭标签只隐藏标签，故事仍在中心可用。

## 后果

- 视频/图像/音频生成节点的类型标签在窄节点中保持单行，不再出现「视频生 / 成」。
- 互动影游标签与画布标签一样可关闭，关闭后不会在重新进入面板或切换工作室时复活；从互动影游中心重新打开会重新出现该标签。
- 「3D 建模工作室」从纯文本映射变为真正的建模工作台：改代码或选预设 → 构建真实网格与 GLB → 查看统计与四视图 → 下载 GLB → 加入当前片场或把四视图加入画布。
- 导入/生成的 GLB/GLTF/OBJ 模型随片场节点持久化，重新打开工作台或刷新项目后仍在原位，不会因关闭工作台而丢失；复制/删除道具行为一致。
- 新增 `modeling-engine.ts`、`stage-model-assets.ts` 与对应测试；建模预设与对话框新文案全部进入中英文 locale。

## 验证

- `test/modeling-engine.test.ts`：解析注释/无引号键/单引号/尾随逗号；拒绝空 `parts` 与未知原语；构建 5 个原语的真实网格与统计；导出 GLB 头为 `glTF`；无 WebGL 时预览安全降级；模型资产 base64 往返（GLB/OBJ）。
- `test/director3d-panels.dom.test.tsx`：打开建模工作室默认是建模代码；构建显示结果统计；应用后向片场追加模型道具；应用到画布的片场数据包含该模型的 base64 GLB；用该数据重新打开工作台仍包含模型道具；旧片场快照代码兼容应用。
- `test/interactive-tab-close.dom.test.tsx`：关闭标签按工作区记录并在重新打开故事时恢复。
- `test/content-generation-controls-performance.test.tsx`：节点类型标签带 `shrink-0` 与 `whitespace-nowrap`。
- 既有 `test/style-contract.test.ts`、`test/remake-locale.test.ts`、`test/studio-workbenches.dom.test.tsx`、`test/studio-pages.dom.test.tsx` 保持通过。
