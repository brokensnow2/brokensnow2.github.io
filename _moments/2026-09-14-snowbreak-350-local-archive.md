---
layout: moment
title: "把《尘白禁区》3.5.0.159 旧客户端真正跑起来了"
date: 2026-09-14
type: gaming
type_label: "游戏存档"
icon: "❄️"
description: "最后有效的组合不是手改 v1.9，而是 MikuSB v1.7、2026-05-02 Resources 和进程级 8888 代理。"
media: /assets/posts/snowbreak-mikusb/normal-login.webp
---

手里留着一份 2026 年 2 月 27 日的《尘白禁区》客户端，版本是 `3.5.0.159`。这两天做的事情，就是不让启动器覆盖这份文件，改用本地 GameServer 进入当时的内容。

中间在 MikuSB v1.9 上手工补过 `13443/31443`，也试过把 `xgsdk.xoyo.games` 指到 `127.0.0.1`。页面一度看着更像“能启动”，实际上没有拿到有效账号会话。

最后跑通的组合是：

```text
Snowbreak 3.5.0.159
MikuSB v1.7
Resources c16c6ec（2026-05-02）
Proxy 127.0.0.1:8888
GameServer 127.0.0.1:21000
```

去掉错误的 hosts 行后，正常登录页重新出现；游客登录完成了 `ReqLogin → RspLogin → Accepted connection`。角色、角色皮肤、武器、主线和副本都已经点过，可以正常打开。基地/宿舍还没测，商店则明确缺少 `ShopLogic_GetGoodsList` handler。

这套 v1.7 方案还会经过在线 XGSDK 游客登录，不是完全断网方案；不过旧客户端、本地 GameServer 和核心内容已经固定下来。完整的目录结构、下载地址、PowerShell 命令和判断成功的日志都放在文章里：[用 MikuSB v1.7 跑起《尘白禁区》3.5.0.159 旧客户端]({% post_url 2026-09-14-snowbreak-350-mikusb %})。
