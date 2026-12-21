---
layout: moment
title: "第一批 xArm 训练数据终于不是“看起来能用”了"
date: 2026-07-01
type: robotics
type_label: "机器人"
icon: "🦾"
description: "在 Isaac Sim 里打通 xArm6 的 marker teleop 和 episode 记录，也重新确认了一件事：机器人数据采集远不只是录一段视频。"
media: /assets/posts/xarm-isaac-openpi/isaac-robot-loaded.webp
---

今天把移动底盘、xArm6、夹爪和相机在 Isaac Sim 里的数据采集链路串起来了。现在可以用 marker teleop 控制末端，同时把腕部图像、六个关节、夹爪状态、动作和语言指令写进同一个 episode。

真正费时间的不是让机器人动起来，而是确认每个时间步里的图像、状态和动作属于同一时刻。画面正常不代表数据可靠；只要错开一帧，后面的模型就会学到一个看起来合理、实际上完全错误的对应关系。

第一批 `episode_0000.npz` 落盘之后，我没有立刻开始训练，而是先做字段、形状、时间戳和预览帧检查。这个步骤不漂亮，却比多跑几轮实验重要得多。

完整记录：[用 Isaac Sim 为 openpi 采集 xArm6 数据]({% post_url 2026-07-01-xarm-isaac-openpi-data-collection %})。
