---
layout: moment
title: "REAPER 脚本仓库终于成为一个真正的 ReaPack 软件源"
date: 2026-07-27
type: release
type_label: "发布"
icon: "🚀"
description: "Strummer 和 ReaSync 已经整理进同一个仓库，根目录的 index.xml 也正式合并。现在不需要再手动复制五个 Lua 文件。"
media: /assets/posts/reasync/sync-notice.webp
---

仓库重构的最后一块今天补齐了：Strummer 和 ReaSync 各自保留目录、README 和版本号，根目录增加由官方 `reapack-index` 生成的 `index.xml`。ReaSync 的三个动作会注册到 REAPER，核心库和任务引擎则作为依赖一起安装。

这一步代码量并不大，却把“GitHub 上放着一些 Lua 文件”变成了真正可订阅的软件源。以后更新版本时，用户只需要在 ReaPack 里同步，不必再判断五个脚本分别应该放到哪里。

更重要的是，索引里的下载地址固定到具体 Git commit。即使仓库继续开发，已经发布的 2.6.0 仍然指向当时经过检查的那一份代码。

仓库地址：[brokensnow2/reaper-strummer](https://github.com/brokensnow2/reaper-strummer)。
