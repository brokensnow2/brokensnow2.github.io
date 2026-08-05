---
layout: moment
title: "让 H100 上的 openpi 真正进入 xArm 控制闭环"
date: 2026-07-22
type: robotics
type_label: "机器人"
icon: "🤖"
description: "策略模型留在 GPU 服务器，Isaac Sim 或 AGX Orin 只负责观察、校验和执行。网络连通只是第一步，安全门控才决定动作能不能下发。"
---

今天把微调后的 openpi checkpoint 放到 H100 policy server 上，再让 Isaac Sim 客户端通过 WebSocket 发送图像、关节状态、夹爪状态和 prompt。服务器返回 `[10, 7]` 的 action chunk，远程推理链路算是第一次完整闭环。

但“服务器成功返回数组”离“机器人可以执行”还有很远。客户端必须确认关节顺序、动作语义和归一化与训练时一致，还要检查限位、单步跳变、跟踪误差、超时和急停。任何一项异常，都应该停止，而不是尽量把动作发完。

现在采用短视野执行：每次只执行 action chunk 的前几步，然后重新观察、重新规划。这样牺牲一点吞吐量，换来更及时的反馈，也让仿真客户端和真实 AGX Orin 客户端可以共享同一个服务器协议。

完整记录：[让 xArm 远程调用 openpi]({% post_url 2026-07-22-xarm-openpi-remote-inference %})。
