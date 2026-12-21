---
layout: moment
title: "在《鸣潮》里把 DLSS 5 跑起来了，但还不适合日用"
date: 2026-09-14
type: graphics
type_label: "图形实验"
icon: "🧪"
description: "Magpie 和 RenoDX 两条路线都试了一遍。日志确认 DLSSNR 真正执行过，代价是 45 FPS、满载和偶发崩溃。"
media: /assets/posts/wuthering-waves-dlss5/magpie-on.webp
---

这几天拿 RTX 5060 Ti 16GB 折腾了一下刚发布的 DLSS 5，测试游戏是《鸣潮》3.6，分辨率 2560 × 1440。

先试了 Magpie Experimental。它不用改游戏目录，窗口捕获后就能运行；不过在《鸣潮》里的变化主要是画面更暗、环境材质偶尔更明显，人物和运动画面的效果不太稳定。

后来又装了 ReShade Full Add-on 和 RenoDX。v2.5 的日志里能看到 `feature 18 created` 和连续的 `evaluation succeeded`，所以这次不是只把开关点亮，DLSSNR 确实执行了。游戏内 DLSS Auto 时大约 45 FPS，相机移动也比 Magpie 稳一些。

问题是拍照模式会崩，正常游玩一段时间也遇到了 `DXGI_ERROR_DEVICE_HUNG`。后来换的另一份 add-on 仍是 v2.5 系列，也没有解决；打开 ReShade 面板时 GPU 还会跑到 99%、接近 180W。

所以目前的结论很简单：跑通了，可以看到效果，但我已经从日常游戏目录里拆掉了。完整的软件列表、安装步骤、PowerShell 验证命令和日志都写在这篇记录里：[在 RTX 5060 Ti 上给《鸣潮》装 DLSS 5]({% post_url 2026-09-14-wuthering-waves-dlss5 %})。
