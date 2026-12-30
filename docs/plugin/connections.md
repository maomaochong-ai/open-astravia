# 连接第三方账号（OAuth）

`ctx.connections` 让用户在浏览器里登录第三方服务，宿主负责授权流程、加密保存令牌和自动续期。需要权限 `connections.manage` 与 Plugin API `^2.23.0`。

宿主不替任何平台注册应用：**client ID 由你提供，或由用户填自己的**。

## 声明服务

```json
{
  "pluginApiVersion": "^2.23.0",
  "permissions": ["connections.manage", "network.fetch"],
  "network": { "allowedHosts": ["www.googleapis.com"] },
  "providers": {
    "oauth": [
      {
        "id": "gsc",
        "label": "Google Search Console",
        "authorizationUrl": "https://accounts.google.com/o/oauth2/v2/auth",
        "tokenUrl": "https://oauth2.googleapis.com/token",
        "revocationUrl": "https://oauth2.googleapis.com/revoke",
        "userInfoUrl": "https://openidconnect.googleapis.com/v1/userinfo",
        "scopes": ["openid", "email", "https://www.googleapis.com/auth/webmasters.readonly"],
        "extraParams": { "access_type": "offline", "prompt": "consent" }
      }
    ]
  }
}
```

| 字段 | 说明 |
|---|---|
| `authorizationUrl` / `tokenUrl` | 必填，只接受 https。令牌接口不跟随重定向，也不需要写进 `network.allowedHosts` |
| `clientId` | 你自己注册的公开 client ID。不写就由用户填。**不要把 client secret 写进清单**，插件包是公开的，写了会被拒绝 |
| `clientAuth` | `none` / `post` / `basic`，令牌接口怎么验证应用。缺省：有 secret 用 `post`，没有用 `none` |
| `userInfoUrl` / `accountField` | 只用来显示连接的是哪个账号 |
| `extraParams` | 授权页的附加参数；不能覆盖回调地址等协议参数 |
| `redirectPort` / `redirectHost` | 服务要求回调地址完全一致时才写，例如 `47821` 与 `localhost` |

回调地址是 `http://127.0.0.1:<端口>/callback`。端口默认随机，适合支持回环地址的「桌面应用」类型；服务要求固定地址时声明 `redirectPort`，用 `getStatus()` 返回的 `redirectUri` 告诉用户该登记什么。

## 使用

```ts
const status = await ctx.connections.getStatus("gsc");
if (!status.configured) {
  await ctx.connections.setClient("gsc", { clientId, clientSecret }); // 用户填写的
}
if (!status.connected) await ctx.connections.authorize("gsc");         // 放在用户点击「连接」之后

async function call(url: string) {
  const request = async (forceRefresh = false) => {
    const token = await ctx.connections.getAccessToken("gsc", { forceRefresh });
    if (!token) throw new Error("请重新连接 Google 账号");
    return ctx.network.request({ url, headers: { Authorization: `Bearer ${token}` }, responseType: "json" });
  };
  const response = await request();
  return response.status === 401 ? request(true) : response;
}
```

- **每次请求前都取一次令牌**，不要自己保存。快要到期时宿主会自动续期，同时来的请求只续一次。
- `getAccessToken` 返回 `null` 表示没连接或要重新登录，看 `needsReauth`；断网、服务故障会抛错，稍后重试即可，不必让用户重新登录。
- `authorize` 最多等 5 分钟。用户拒绝、超时、再次发起时抛错，原来的账号不受影响。
- 换 client ID 会清掉已连接的账号；只换 secret 不会。
- `disconnect` 会忘掉账号，服务支持时一并撤销授权。用户也可以在插件详情页断开，用 `onDidChange` 跟上变化。
- 每个服务只保存一个账号。

不支持 OAuth 的服务（例如只给 token 的站长平台），继续用 [`ctx.secrets`](./conversation-and-agent.md#密钥-api)。
