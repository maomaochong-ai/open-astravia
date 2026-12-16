# ADR-0215：服务端地址允许运行期覆盖，商业构建不再按客户单独打包

## 状态

已接受（2026-12-13）。

## 背景

现状是**构建期固化**：

- `apps/desktop/src/main/constants.ts` 的 `DEFAULT_SERVER_URL` 直接取 `process.env.ASTRAVIA_SERVER_URL`，
  而它在打包时被 Vite `define` 内联成字面量（`vite.main.config.ts` 第 63 行）。
- `apps/desktop/src/main/ipc/settings.ts` 第 34–40 行会在启动时**删掉** settings.json 里遗留的
  `serverUrl`，注释写明「现在统一由环境变量管理」。
- `renderer/shared/lib/api.ts` 的 `getApiBase()` 就是 `window.astravia.settings.getServerUrl()`，即上面那个常量。

私有化部署时这会变成硬阻塞：同一份商业构建交付给 N 个客户，每个客户有自己的域名
（`https://api.acme.example/api/v1`）。没有运行期入口就只有两条路——每个客户单独打包（版本、签名、
更新通道全部乘 N），或让客户自己改构建。两条都不可接受。

## 决策

**允许运行期覆盖服务端地址，来源是一个最小契约文件，优先级高于构建期环境变量。**

```text
~/.astravia/server-endpoint.json     （ASTRAVIA_HOME 优先）
{ "serverUrl": "https://api.acme.example/api/v1", "siteUrl": "https://acme.example" }
```

细则：

1. **校验在读取时完成**（`apps/desktop/src/main/server-endpoint.ts`）：只接受 `https`；本机回环
   （`127.0.0.1` / `localhost` / `[::1]`）额外允许 `http`，因为开发态门户就是 http。带 query/hash 的
   地址拒绝；末尾斜杠去掉——所有调用方都是 `${base}${path}` 拼接。
2. **非法或损坏的文件整份作废**，回退到环境变量，不抛异常。半个有效配置比没有配置更危险
   （例如 `serverUrl` 生效、`siteUrl` 指向别处）。
3. **不做 UI 输入框**。写这个文件的是部署脚本/运维，不是终端用户；加一个设置项等于把
   「这个版本连哪儿」变成用户可改的隐藏状态，反而扩大支持面。
4. **`settings.json` 里的 `serverUrl` 仍然删除**。它已经过时且与这个文件语义重叠；保留它会出现
   两个来源。`ipc/settings.ts` 的清理逻辑因此不变。
5. **`settings.json` 写后收紧到 0600**（`agent-settings/settings-document-store.ts`）。它保存
   `serverToken` / `serverRefreshToken` 与各服务商 API Key，而 `atomicWriteJSON` 走
   `openSync(tmp, "w")`，权限是 `0666 & ~umask`（典型 0644）。这条与本 ADR 同一批落地：私有化部署
   的审计要求不会接受「同机另一个用户能读走登录态」。

## 备选方案

- **UI 里让用户填服务地址**：用户不该知道运维地址；填错就是全客户端不可用，且无法远程纠正。否。
- **每个客户单独打包**：签名、更新通道、回归测试全部乘 N，且客户升级时要重新发版。否。
- **用 `ASTRAVIA_SERVER_URL` 作为运行期环境变量**：桌面应用不保证从 shell 启动（macOS 从 Launchpad
  启动时环境变量来自 launchd，Windows 来自 explorer），运维无法可靠注入。否。
- **强制 HTTPS + 固定域名（用 hosts 或反代区分租户）**：要客户改 DNS 或网关，比放一个 JSON 文件重。否。

## 后果

- 商业版可以做到**一份安装包交付多个客户**，差异只剩一个 2 行的 JSON。客户端侧的更新通道
  （`ASTRAVIA_UPDATE_URL`）仍是构建期决定，本轮不动——那属于发布面而非运行时面。
- 地址校验失败时用户看到的是「未配置服务端」，而不是「连接被拒绝」。要在部署文档里写清楚
  文件位置与格式；错误不写日志（避免把地址写进用户可读的日志），只在读取处返回 `null`。
- `DEFAULT_SITE_URL` 的推导规则（`api.` 前缀剥离、`8080 → 3000`）保留，用于没写 `siteUrl` 的场景。
- 这个文件是**部署方**写的，不是客户端写的：客户端从不创建它，只读。
