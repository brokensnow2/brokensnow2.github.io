---
layout: moment
title: "Stocking Lab：用 Three.js 和 GLSL 搭了一个尼龙织物交互实验室"
date: 2026-12-22
type: project
type_label: "开发近况"
icon: "🕸️"
description: "把墨黑、纯白与渔网三款面料的实时渲染、抓拉起褶、抽丝破损、角色微反应和纯 Web Audio 音效串成了一个浏览器里的 WebGL2 实验。"
permalink: /moments/stocking-lab/
---

最近在用 **Vite + TypeScript + Three.js (WebGL2 / GLSL)** 做一个叫 **Stocking Lab（织物研究室）** 的项目，想在浏览器里把“超薄尼龙织物”的渲染和手感一起做真实。

渲染上走了离线 BVH 皮肤测距 + Linear HDR 离屏透光通道 + 双 Pass 纤维合成，墨黑和纯白尼龙支持 10D–40D 调节，渔网袜则在蒙皮前先做调和展开来绕过脚踝与后跟、实现 360° 无接缝；交互上做了绑定位移与解析切线法线起褶、最多 24 处左右腿独立破口（带 32 步撤销和二次抓边扩口）、临界阻尼弹簧驱动的角色视线/肢体微反应，以及纯代码实时合成的粉红噪声摩擦与抽丝音效。

目前 M1–M5 和 M7（三款面料）已经完成，M6（本地 GLB / VRM 角色导入）在收尾验收，后面 V2 会拆开站姿假设，继续做方凳坐姿、单腿抬起以及午后百叶窗床边、暗调丝绒沙发等多场景。详细实现整理在：[Stocking Lab：用 Three.js 和自定义 GLSL 写一个超薄尼龙织物实时渲染与交互实验室]({% post_url 2026-12-22-stocking-lab %})。
