# 后台任务与定时运行

`ctx.schedule` 让插件按时间在后台运行，也用来承载用户手动触发的长任务。需要权限 `schedule.register` 与 Plugin API `^2.23.0`。

```ts
// activate() 里注册一次
const refresh = ctx.schedule.register({
  id: "gsc-refresh",                 // 换版本也不要改：运行记录按它保存
  label: "%task.refresh%",           // 用户在插件详情页看到的名字
  every: { hours: 6 },
  retry: { attempts: 2, delayMs: 60_000 },
  run: async ({ signal, lastRunAt, reason, reportProgress }) => {
    const sites = await loadSites();
    for (const [index, site] of sites.entries()) {
      if (signal.aborted) return;
      await refreshSite(site, lastRunAt);
      reportProgress({ fraction: (index + 1) / sites.length, message: site.name });
    }
  },
});

await refresh.runNow();              // 用户点「立即刷新」；已经在运行时返回 false
```

## 什么时候运行

| 写法 | 含义 |
|---|---|
| `every: { minutes?, hours?, days? }` | 两次开始之间的间隔，5 分钟到 31 天。第一次注册后很快运行一次 |
| `cron: "0 9 * * 1-5"` | 五段 cron，按用户本机时区，最密每 5 分钟一次 |
| 都不写 | 只在调用 `runNow()` 时运行，适合长任务 |

- **Astravia 运行时才会执行**：关掉窗口照常，**完全退出后不运行**。界面文案不要写成「24 小时监控」。
- **错过的只补一次**：关机或睡眠期间错过多少次，恢复后都只运行一次。不想补就写 `catchUp: false`，等下一个时间点。
- **不会重叠**：上一次没结束，到点也不会再开一个。各插件的自动任务合计最多同时运行两个，其余排队。
- **结果要主动告诉用户**：窗口可能关着，用 [`ctx.ui.notify({ system: true })`](./ui-slots.md#系统通知) 发系统通知。
- 需要让模型参与的定时任务，请引导用户使用 Astravia 自带的「自动化」。

## 写好 `run`

- 抛错就算失败，错误信息会显示给用户。配了 `retry` 时先重试，`attempts` 是重试次数（最多 5），`attempt` 告诉你这是第几次。
- `signal` 在取消、超时、插件停用时触发。10 秒内没有结束，宿主就当它已经停了；后面再写的结果可能和新的一次冲突，所以要及时退出。
- 单次默认限时 30 分钟，用 `timeoutMs` 调整，最多 2 小时，包含重试。
- 应用中途退出时，这次记为 `interrupted`，不会自动重来。能续做的任务，把进度写进 `ctx.storage`，下次接着做。
- `lastRunAt` 是上次开始的时间，跨重启保留，可以直接用来做增量刷新。

## 状态与控制

```ts
const status = await refresh.getStatus();
// { state, disabled, lastRunAt, lastFinishedAt, lastStatus, lastError, nextRunAt, progress }
refresh.onDidChange((next) => store.set(next));
await refresh.cancel();
refresh.dispose();                   // 不再运行；插件停用时宿主会自动处理
```

用户可以在插件详情页逐个关掉自动运行，此时 `disabled` 为 `true`、`nextRunAt` 为 `null`。`runNow()` 仍然可用，但不要用它绕过用户的选择。
