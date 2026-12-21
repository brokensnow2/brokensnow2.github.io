---
layout: moment
title: "从 NPZ 到 π0.5 checkpoint，中间真正难的是数据契约"
date: 2026-07-02
type: experiment
type_label: "实验"
icon: "🧪"
description: "把 xArm episode 转成 LeRobot 数据集并开始微调 openpi。训练命令并不长，容易出错的是动作语义、归一化和字段对齐。"
media: /assets/posts/xarm-isaac-openpi/episode-fields.webp
---

数据采集之后，今天继续把 raw NPZ 转成 LeRobot 数据集，再接到 openpi 的训练配置里。链路终于完整地走到了 π0.5 checkpoint，但这次最深的感受是：**模型开始下降 loss，只能说明程序跑起来了，不能说明数据解释正确。**

xArm 的六个关节和夹爪到底是绝对目标还是 delta action，图像与状态用什么键名，10 Hz 数据对应多长的 action chunk，归一化统计来自哪一份数据——任何一项对不上，训练依然可能安静地继续。

所以这次把检查步骤留在了正式流程里：先看 episode，再看转换后的 dataset，最后才启动训练。与其在部署阶段猜模型为什么乱动，不如在数据进入 GPU 前把契约逐项钉死。

完整记录：[用自己的 xArm 数据微调 openpi]({% post_url 2026-07-02-xarm-openpi-finetuning %})。
