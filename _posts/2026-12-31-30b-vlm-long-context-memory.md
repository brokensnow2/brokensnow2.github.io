---
layout: post
title: "单卡 H100 与 24–30 GiB 主存配额下的 30B 多模态长上下文微调与量化"
date: 2026-12-31
description: "复盘 Qwen3.8-27B 与 Muse Glimmer 1.5-30B 在单卡 H100 80GB 与共享 Slurm cgroup/v2 主存强限下的 9 项数学等价内存优化，覆盖长上下文训练、FP32 合并、单趟 3-bit 量化与 16GB 消费卡部署。"
categories: [ai, local-llm]
permalink: /ai/30b-vlm-long-context-memory/
---

之前在[喵梦第一篇]({{ '/ai/qwen38-27b-miaomeng/' | relative_url }})和[v3 量化与重训]({{ '/ai/qwen38-27b-miaomeng-v3/' | relative_url }})里，记录过 Qwen3.8-27B 的长上下文训练和本地 16GB 部署。后来我们在共享 Slurm 集群上又接了一个架构差异很大的多模态模型——**Meta Muse Glimmer 1.5-30B**（滑窗注意力 SWA-2048 + Global NoPE），而且这一回多了个硬约束：节点启用了 `cgroup/v2` 内存强限，按每卡约 **24–30 GiB** 主存配额调度。

这篇不再重复 LoRA 或 DPO/ORPO 的算法原理，只把这两代 30B 级多模态模型从 **BF16 偏好对齐（含 32K–64K 长序列）→ FP32 权重合并 → 单趟 3-bit 混合精度 GGUF 量化 → 单卡 RTX 5060 Ti 16GB 部署** 一路踩出来的 **9 项数学等价（零算法近似）的显存/内存工程优化**整理出来，附带逐字节账本、关键代码骨架和真实 OOM 定位记录。

最终实测结果：

- **Qwen3.8-27B**（最长训练样本 `65,711` token）：单卡峰值显存 **`74.29 GiB / 79.19 GiB`**，完整训练 126 步零 OOM；
- **Muse Glimmer 1.5-30B**（最长训练样本 `50,185` token）：单卡峰值显存 **`65.05 GiB / 79.19 GiB`**，训练主存配额压在 **`28–30 GiB`**（合并与量化阶段进一步压进 **`24 GiB`** 配额），完整训练 150 步零 OOM。

## 先算一笔账：双重内存约束到底卡在哪

> **口径说明**：下文的理论字节估算中，Qwen3.8-27B 统一按 **`L = 65,536`（64K）** 计算，Muse Glimmer 1.5-30B 统一按 **`L = 50,000`** 计算；涉及实测日志或边界激活复盘时，会单独注明对应的真实样本长度（Glimmer 冒烟最长样本 **`49,255` token**、全量最长样本 **`50,185` token**；Qwen3.8 全量最长样本 **`65,711` token**）。

两代模型在 BF16 下的结构参数和静态/动态开销放在一起看：

| 维度 | Qwen3.8-27B | Muse Glimmer 1.5-30B | 工程含义 |
| --- | ---: | ---: | --- |
| 隐藏层 / MLP 中间维度 (`H / I`) | `5,120 / 17,408` | `6,656 / 19,968` | Glimmer 单层激活宽 `1.30×` |
| 词表大小 (`V`) | `248,320` | `202,048` | 整序列 `lm_head` 投影极易 OOM |
| 语言层结构 | `64` 层（`48` DeltaNet + `16` Full） | `52` 层（`39` SWA-2048 + `13` Global） | 必须按层类型分别重写长序列算子 |
| 注意力头 (`Q / KV / head_dim`) | `24 / 4 / 256`（线性层 `48` V-heads） | `32 / 2 / 128`（GQA `16×`） | Glimmer 触发 `repeat_kv` 代价高 |
| BF16 权重（文本 + 视觉） | `50.96 GiB`（`50.10 + 0.86`） | `55.46 GiB`（`51.88 + 3.58`） | 加载后即占掉 H100 `65%–70%` 显存 |
| 单层隐藏态 `(1, L, H)` BF16 / FP32 | `0.625 / 1.250 GiB`（`64K`） | `0.620 / 1.240 GiB`（`50K`） | 普通 GC 堆叠全层即达 `32–40 GiB` |
| 整序列 FP32 Logits `(1, L, V)` | **`60.62 GiB`**（`64K`） | **`37.63 GiB`**（`50K`） | 不前置切片必然立即 OOM |
| 共享节点单卡主机内存配额 | 宽松（单机独占 / 高主存） | **`24–30 GiB`**（4 卡共享 `118 GB`） | 不能无脑全量 CPU Offload |
| 实测单卡 H100 峰值显存（可用 `79.19 GiB`） | **`74.29 GiB`**（`65,711` tok） | **`65.05 GiB`**（`50,185` tok） | 两代均保留 `5–14 GiB` 余量 |

以 Muse Glimmer 1.5-30B 为例，把 `3.58 GiB` 视觉分支卸载到 CPU 后，文本权重常驻显存 **`51.88 GiB`**，再加上 LoRA 参数、梯度和 AdamW 状态（`~1.3 GiB`）以及 CUDA 运行时开销（`~1.5–2.0 GiB`），留给 50K 正反向全部激活的 GPU 净预算只剩 **`~24 GiB`**；而主机侧 `cgroup/v2` 配额也只有 **`28–30 GiB`**（合并与量化阶段更收紧到 **`24 GiB`**）。

核心矛盾很直接：**既不能把几十层长序列激活全留在 GPU，也不能无脑全卸载到 CPU**。必须按字节粒度拆清楚：哪些算子沿序列维分块、哪些层边界放 CPU、哪些局部激活留在 GPU。

## 九项数学等价的显存与内存优化

下文所有算子改写都保持前向数学定义与注意力感受野不变，不做稀疏近似或梯度截断。我们在缩微版 `MuseGlimmerForConditionalGeneration` 上逐参数对拍过原版和改写版：`loss_diff = 0.00e+00`，受 BF16 浮点累加非结合律影响，逐参数梯度最大绝对误差 `max_grad_diff < 1e-4`（属于标准 BF16 数值舍入范围，非严格逐比特一致）。

### 1. 在 `lm_head` 之前切片隐藏态（`logits_to_keep=positions`）

长上下文偏好对齐或 SFT 中，一条 50K–64K 样本的 prompt 占 98% 以上（`label = -100`），真正参与 loss 的回答往往只有末尾几百个 token。如果直接调用 `model(input_ids=ids).logits`，模型会先对整条序列做 `lm_head` 投影并在交叉熵里转成 FP32，瞬间吃掉 **`37.63 GiB`（Glimmer 50K）** 乃至 **`60.62 GiB`（Qwen3.8 64K）**。

两代模型通用的写法：

```python
def sequence_logprobs(model, input_ids: torch.Tensor, labels: torch.Tensor):
    targets = labels[:, 1:]
    # 仅定位需要监督的 token 位置（位置 i 的输出预测 token i+1）
    positions = (targets != -100).any(dim=0).nonzero(as_tuple=True)[0]
    targets = targets.index_select(1, positions)
    # 关键：在进入 lm_head 矩阵乘之前按 positions 切片 hidden_states
    logits = model(input_ids=input_ids, use_cache=False, logits_to_keep=positions).logits
    token_logp = -F.cross_entropy(logits.float().transpose(1, 2), targets, reduction="none")
    sums = token_logp.sum(dim=1)
    means = sums / (targets != -100).sum(dim=1).clamp_min(1)
    return sums.squeeze(0), means.squeeze(0)
```

Logits 峰值显存直接下降约 **100 倍**（`37.6–60.6 GiB` → `~0.38 GiB`），同时也省掉了 98% 以上的无效 `lm_head` 矩阵乘。

### 2. 按架构重写长序列注意力与线性递推层

对于混合架构模型，HuggingFace 的默认长序列实现往往就是最大的瓶颈，必须按层类型各自重写。

#### Qwen3.8-27B：解包 PyTorch Reference DeltaNet + 8K 状态接力分段

Qwen3.8-27B 的 64 层里有 **48 层**是线性递推层（Gated DeltaNet，48 个 value heads，`k_dim = v_dim = 128`）。在 H100 上（PyTorch 2.9 搭配 FLA 0.6.0），Triton 融合核在超长序列反向传播里会出错；切回 PyTorch 参考实现 `torch_chunk_gated_delta_rule` 后，64K 序列会一次性展开 `65536 / 64 = 1,024` 个 chunk，单个 FP32 状态矩阵为 `(1, 48, 128, 128) = 3.00 MiB`，叠加每个 chunk 的归一化、衰减门控与局部矩阵乘缓存，单层峰值即达数 GiB。

利用线性递推的马尔可夫性质，用 `inspect.unwrap` 绕开装饰器绑定的 Triton 核；当训练态 `seq_len > 8192` 时，按 `seg_size = 8192`（128 个 chunk）分段，每段只把 `3.00 MiB` 的终态 `state` 接力传给下一段，并用 `checkpoint(..., use_reentrant=False)` 包裹：

```python
def enable_torch_reference_deltanet(seg_size: int = 8192):
    from transformers.models.qwen3_5 import modeling_qwen3_5 as qwen
    orig_chunk = inspect.unwrap(qwen.torch_chunk_gated_delta_rule)

    def segmented_chunk_gated_delta_rule(
        query, key, value, g, beta, chunk_size: int = 64,
        initial_state=None, output_final_state: bool = False, **kwargs
    ):
        seq_len = query.shape[1]
        if (not torch.is_grad_enabled()) or seq_len <= seg_size or (seg_size % chunk_size != 0):
            return orig_chunk(
                query, key, value, g, beta, chunk_size=chunk_size,
                initial_state=initial_state, output_final_state=output_final_state, **kwargs
            )

        b, _, _, k_dim = key.shape
        num_v_heads, v_dim = value.shape[-2:]
        state = (
            initial_state.to(dtype=torch.float32, device=query.device)
            if initial_state is not None
            else torch.zeros((b, num_v_heads, k_dim, v_dim), dtype=torch.float32, device=query.device)
        )
        outs = []

        def run_seg(q_s, k_s, v_s, g_s, b_s, st):
            return orig_chunk(
                q_s, k_s, v_s, g_s, b_s, chunk_size=chunk_size,
                initial_state=st, output_final_state=True, **kwargs
            )

        for start in range(0, seq_len, seg_size):
            end = min(start + seg_size, seq_len)
            out_s, state = checkpoint(
                run_seg, query[:, start:end], key[:, start:end], value[:, start:end],
                g[:, start:end], beta[:, start:end], state, use_reentrant=False,
            )
            outs.append(out_s)
        return torch.cat(outs, dim=1), (state if output_final_state else None)

    setattr(qwen, "torch_chunk_gated_delta_rule", segmented_chunk_gated_delta_rule)
```

64K 下 DeltaNet 活跃显存下降约 **8 倍**，同时避免了全量 `saved_tensors_hooks` 在数千个 1–3 MiB 小张量上来回拷贝导致的 PCIe 抖动。配合第 1、3、4 项，Qwen3.8-27B 在含 `10×32K + 10×64K`（最长 `65,711` token）的 501 条训练数据上稳跑 126 步，峰值显存 **`74.29 GiB / 79.19 GiB`**，验证集偏好准确率从 `31.6%` 升到 `87.7%`（详见[v3 实验记录]({{ '/ai/qwen38-27b-miaomeng-v3/' | relative_url }})）。

#### Muse Glimmer 1.5-30B：精确分块滑窗注意力（Blocked SWA）

Glimmer 1.5 有 **39 层**是 `sliding_window = 2048` 的 SWA，13 层是 Global NoPE。在未安装 `flash_attn`、使用 PyTorch 原生 `sdpa` 后端时，默认的 `create_sliding_window_causal_mask` 会同时制造三重浪费（以冒烟最长样本 `L = 49,255` 为例）：

1. 构造一张稠密 4D `torch.bool` 掩码 `(1, 1, 49255, 49255)`，单张占用 **`2.26 GiB`**（`L = 50,000` 为 `2.33 GiB`）；
2. 传入非空 `attention_mask` 后，`sdpa` 内置的 GQA 路径会回退为显式 `repeat_kv(16×)`，把 2 个 KV head 扩成 32 个 head，**扩展后的 `K + V` 合计占用 `0.75 GiB`**（`L = 50,000` 为 `0.76 GiB`）；
3. 稠密 `sdpa` 实际算了完整的 `49,255 × 49,255` 注意力矩阵，而非宽度只有 `2,048` 的对角带状区域。

核对上游 `sliding_window_overlay` 的边界定义 `q_idx - W < kv_idx <= q_idx`（`W = 2048`）后，对无 padding、无 KV cache 的 `sdpa` 路径（**训练与验证统一生效**），直接跳过 4D 掩码构造，把 `Q` 按 `swa_chunk_size = 4096` 分块，每块只切片局部 KV 窗口 `[max(0, q_start - (W - 1)) : q_end]`（最长仅 `6,143` token）：

- 局部 `loc_mask` 尺寸为 `(1, 1, 4096, 6143)` = **`24.0 MiB`**，比 `2.26 GiB` 缩小 **96 倍**；
- 局部 `repeat_kv(16×)` 后 `K` 单张量 `48.0 MiB`，**`K + V` 合计 `96.0 MiB`**，比全序列 `0.75 GiB` 缩小约 **8 倍**；
- 每个 4K 块包裹 `checkpoint(..., use_reentrant=False)`，并在出口 `gate_proj` 与 `o_proj` 上做 8K 分块。

改写后消除了 `2.26 GiB` 掩码，39 层 SWA 在 50K 上的注意力计算量下降约 **8 倍**，验证集 `step=0`（含 49.7K 样本）的评测耗时从数分钟降到约 **25 秒**。

### 3. 消除 BF16 外壳下的三类隐式 FP32 显存尖峰

第一次跑 Glimmer 1.5 冒烟（最长样本 `49,255` token）时，前向验证顺利通过，反向传播却报了这样一个错：

```text
torch.OutOfMemoryError: Tried to allocate 1.22 GiB.
Of the allocated memory 75.56 GiB is allocated by PyTorch...
```

算一下就知道为什么偏偏是 `1.22 GiB`：`49,255 × 6,656 × 4 bytes (FP32) = 1,311,365,120 bytes = 1.221 GiB`。顺着单个 DecoderLayer 往下查，定位出三处隐式 FP32 扩张：

| 开销来源 | 50K 序列下的显存机制 | 数学等价的改写 | 峰值变化 |
| --- | --- | --- | --- |
| **`RMSNorm` 隐式 `.float()`** | 每次调用都把隐藏态转为 FP32（`1.24 GiB`），单层调用 **4 次**（`input / post_attn / pre_ffn / post_ffn`）+ `qk_norm`（`0.76 GiB`）+ `embed_norm` + `lm.norm`，层内峰值约 **`9.8 GiB`** | 沿序列维（`dim=1`，`qk_norm` 为 `dim=2`）按 `8,192` 分块 checkpoint（逐 token 独立） | **`~9.8 GiB → ~0.4 GiB`** |
| **PEFT `lora.Linear` FP32 路径** | `lora.Linear.forward` 会先将 BF16 输入转为 `lora_A` 的 FP32，并执行 `dropout(0.05)`（保留 `1.24 GiB` 反向张量 + `0.31 GiB` 掩码）。`Q/K/V` 并发占 **`4.65 GiB`**，Global 层 `o_proj` 再叠加 **`4.19 GiB`** | 在 `get_peft_model` 后统一遍历包裹全部 364 个 `PeftLoraLinear`，`L > 8192` 自动 8K 分块 checkpoint | **PEFT 峰值降 `~6×`**（省 `~7.4 GiB`） |
| **SwiGLU 宽 `MLP` 中间态** | `intermediate_size = 19,968`，50K 下 `gate / up / silu` 同时驻留约 **`5.5 GiB`** | `enable_chunked_mlp(8192)`：8K 分块 checkpoint（训练与 50K 推理生成统一开启） | **`~5.5 GiB → ~0.9 GiB`** |

在此基础上，对 `L >= 16,384` 的样本，把每个 DecoderLayer 拆成 `_attn_block` 和 `_mlp_block` 两段独立的 `checkpoint(..., use_reentrant=False)`，让自注意力激活与 MLP 激活在时间上错峰，不再同时驻留显存。

### 4. 双层（2-Level）激活检查点与 CPU/GPU 内存平衡

单层峰值压下来之后，会撞上跨层堆叠问题。以下按实测最长样本 **`L = 50,185`**（单层 BF16 隐藏态 **`0.622 GiB`**）核算：常规 1-Level Gradient Checkpointing 需要同时保存 52 个层输入，即 `52 × 0.622 = 32.35 GiB`。

- 全留 GPU：`51.88 + 32.35 > 84 GiB` → GPU OOM；
- 全放 CPU：`32.35 + 3.58（视觉）+ 基础进程 > 40 GiB` → 撞穿 30G 主存 cgroup 上限。

做法是把 52 层按每 **`block_size = 4`** 层编为 1 个外层块（共 `13` 个外层块），**只在最外层 `training_logprobs` 启用 `save_large_on_cpu(min_bytes=64 MiB)`**，而在 `run_block` 内部反向重算时**不**启用 CPU 卸载：

```text
training_logprobs 外层 (use_reentrant=True)
  └─ with save_large_on_cpu(64 MiB)  ← 仅包裹外层前向
       ├─ 13 个外层 block 边界 (block_size = 4)
       │    └─ 卸载至 Host RAM：13 × 0.622 = 8.09 GiB
       └─ 反向重算单个 4 层 block（不启用 CPU offload）
            ├─ 当前活跃 8 个内层 sub-block 输入留 GPU：8 × 0.622 = 4.98 GiB
            └─ 单 sub-block 活跃计算（分块 SWA/RMSNorm/LoRA/MLP）：~5–6 GiB
                  └─ 实测总峰值：GPU 65.05 / 79.19 GiB · 匿名主存 ~18–20 GiB
```

可直接复用的代码骨架（注意外层 `make_split_layer_forward` 工厂函数，避免在循环里直接引用 `layer` 踩 Python late-binding 坑）：

```python
def save_large_on_cpu(min_bytes: int = 64 * 1024 * 1024):
    """仅卸载 >=64 MiB 的大张量，避免大量小张量来回拷贝导致 PCIe 抖动。"""
    def pack(t: torch.Tensor):
        if t.is_cuda and t.numel() * t.element_size() >= min_bytes:
            return (t.device, t.to("cpu"))
        return (None, t)

    def unpack(packed):
        dev, t = packed
        return t.to(dev) if dev is not None else t

    return torch.autograd.graph.saved_tensors_hooks(pack, unpack)


def training_logprobs(model, ids: torch.Tensor, labels: torch.Tensor):
    if ids.size(1) < 8192:
        return sequence_logprobs(model, ids, labels)
    torch.cuda.empty_cache()

    # 偏好对的 chosen/rejected 每次只重放一条分支；save_large_on_cpu 仅在外层生效
    def branch(tokens, targets, grad_anchor):
        with save_large_on_cpu():
            return sequence_logprobs(model, tokens, targets)

    anchor = torch.empty((), device=ids.device, requires_grad=True)
    return checkpoint(branch, ids, labels, anchor, use_reentrant=True)


# 1) 层内拆分为 Attention / MLP 两个 sub-block checkpoint（>= 16K）
def make_split_layer_forward(layer, orig_layer_fwd):
    def split_layer_forward(hidden_states, position_embeddings=None, attention_mask=None, **kwargs):
        if (not torch.is_grad_enabled()) or (not hidden_states.requires_grad) or hidden_states.shape[1] < 16384:
            # 陷阱 #2：回退 HF 原生 GradientCheckpointingLayer 时，hidden_states 必须位置传参
            return orig_layer_fwd(
                hidden_states, position_embeddings=position_embeddings,
                attention_mask=attention_mask, **kwargs
            )

        def _attn_block(h):
            out, _ = layer.self_attn(
                hidden_states=layer.input_layernorm(h),
                attention_mask=attention_mask, position_embeddings=position_embeddings, **kwargs
            )
            return h + layer.post_attention_layernorm(out)

        def _mlp_block(h):
            return h + layer.post_feedforward_layernorm(layer.mlp(layer.pre_feedforward_layernorm(h)))

        hidden_states = checkpoint(_attn_block, hidden_states, use_reentrant=False)
        return checkpoint(_mlp_block, hidden_states, use_reentrant=False)

    return split_layer_forward


# 2) 主干外层按 block_size=4 分块 checkpoint（run_block 内不再套 save_large_on_cpu）
def run_block(h: torch.Tensor, start_idx: int, end_idx: int) -> torch.Tensor:
    for li in range(start_idx, end_idx):
        h = lm.layers[li](
            h,
            attention_mask=causal_mask_mapping[lm.config.layer_types[li]],
            position_embeddings=position_embeddings if lm.config.layer_rope_theta[li] else None,
        )
    return h


for start_i in range(0, n_layers, block_size):  # block_size = 4 -> 13 个外层边界
    hidden_states = checkpoint(
        run_block, hidden_states, start_i, min(start_i + block_size, n_layers),
        use_reentrant=False,
    )
```

这一步踩过两个容易忽略的细节，也顺便把 Host RSS 的账对清：

1. **不要在 `run_block` 内部嵌套 `save_large_on_cpu()`**：我们在一次冒烟里误套了一层，结果内层分块 RMSNorm / MLP / LoRA 里所有 `>= 64 MiB` 的临时激活全被搬去了 CPU，直接撞破 24G cgroup 触发内核 `oom_kill`（`ExitCode 0:125`）。去掉内层嵌套并配 `block_size = 4` 后才稳定下来。
2. **`GradientCheckpointingLayer` 用关键字传参会让 hook 静默失效**：当序列长度落在 `8K <= L < 16K` 回退到 HF 原生 `GradientCheckpointingLayer` 时，如果写成 `orig_layer_fwd(hidden_states=hidden_states, ...)`，HF 会用 `functools.partial` 闭包捕获关键字参数而不放进 `*args`，PyTorch `saved_tensors_hooks` 根本拦截不到它（`0/52` 层被卸载）。**`hidden_states` 必须作为第一个位置参数传入**。
3. **Host RSS 完整对账**（解释匿名内存 `~18–20 GiB` 与 Slurm `MaxRSS 28.27–29.98 GiB` 的差值）：
   - **进程匿名内存（不可回收）约 `18–20 GiB`**：Python / PyTorch / CUDA Runtime / Tokenizer 常驻约 `3.5–4.5 GiB`；卸载到 CPU 的视觉塔权重（809 张量 BF16）占 **`3.58 GiB`**；13 个外层 block 边界激活占 `13 × 0.622 = 8.09 GiB`；外层图其余 `>= 64 MiB` 张量（`embed_tokens`、`lm.norm`、切片前 `hidden_states`）及 `glibc` 分配器缓冲约 `2.5–3.5 GiB`。
   - **其余约 `8–10 GiB` 来自 `cgroup/v2` 文件页缓存（File Page Cache）**：在启用 `jobacct_gather/cgroup` + `cgroup/v2` 的集群上，`safetensors` 通过 `mmap` 顺序加载 `55.46 GiB` 权重产生的干净文件页缓存也会计入 `memory.current`（即 `sacct MaxRSS`），直到逼近配额才会被内核回收。同一套代码在 `--mem=28G` 下测得 `MaxRSS = 27.98 GiB`，在 `--mem=30G` 下测得 `28.27–29.98 GiB`（进程 `ru_maxrss` 历史高水位则显示 `52.8–56.5 GiB`）。工程上为 50K 训练留 **`28–30 GiB`** 配额可以避开频繁页回收抖动。

### 5. 多模态视觉塔的冷热隔离与两个坑

- **训练期卸载视觉分支**：纯文本 LoRA 训练前把 `vision_tower`、`vision_adapter`、`vision_projection` 移到 CPU 并冻结梯度，Glimmer 1.5 释放 **`3.58 GiB`** 显存（Qwen3.8 视觉分支为 `0.86 GiB`），同时也避免了误产生视觉梯度。
- **推理 `generate()` 不要卸载首模块**：长序列负例采样阶段，我们曾顺手对 `model.generate()` 也复用视觉卸载函数，结果跑了 60 秒报错 `RuntimeError: Expected all tensors to be on the same device, but got index is on cpu`。原因是 `MuseGlimmerForConditionalGeneration` 注册模块时 `vision_tower` 排在最前，而 HuggingFace `PreTrainedModel.device` 返回 `next(self.parameters()).device`——把视觉塔搬到 CPU 后 `model.device` 变成了 `cpu`，`generate()` 随即将 `input_ids` 迁回 CPU，撞上仍在 GPU 的 `embed_tokens`。推理阶段只开 8K `chunked_mlp` 就能稳吃 50K prefill，同时入口加硬断言 `assert model.device.type == "cuda"`。
- **用流式 SHA-256 指纹替代视觉权重 `clone()` 校验**：传统无损校验常在内存里 `clone()` 一份视觉权重（Glimmer 会多占 `3.58 GiB` 主存）。改为逐张量算 SHA-256 摘要后，809 个视觉张量的完整指纹只占 **`~50 KB`**，零额外主存即可完成编辑/合并前后的逐比特一致性门禁。

### 6. 单次加载的 DPO 参考模型缓存

标准 DPO 实现通常同时驻留 `policy_model` 和 `ref_model`（或在 CPU 放一份 `55.5 GiB` 副本），在单卡 H100 + 30G 主存下不可行。改为单次加载：

1. 只往 `cuda:0` 加载 **1 次** BF16 基座权重；
2. 在套 PEFT LoRA **之前**，用 `torch.inference_mode()` 顺序跑完 train + val 样本，把每条样本的 `(ref_chosen_logp, ref_rejected_logp)` 两个标量存进 `ref_cache`（总内存 `< 1 MB`）；
3. 再对同一个 `base_model` 原地调用 `get_peft_model(...)` 开始训练——全程只有一份权重，没有二次读盘和双倍显存开销。

### 7. 流式逐矩阵 FP32 合并（额外显存峰值 `~1.1 GiB`）

走“先全精度合并 LoRA 再单趟量化”路线时，常规合并在受限节点上两边都会卡住：放 CPU 会因多份权重与 FP32 中间态冲破 `110 GiB` 主存；放 GPU 一次性把 364 个 LoRA 矩阵升到 FP32 则需要 `~144 GiB` 显存。

做法是把 BF16 基座以 `device_map={"": "cuda:0"}` + `low_cpu_mem_usage=True` 加载（`55.46 GiB` 显存，主机匿名内存 `< 5 GiB`），LoRA 权重（`r=16` 约 190 MB）留在 CPU 按目标参数名分组，**每次只把单个目标矩阵转成 FP32**，完成多适配器原地加权累加再写回 BF16 并立刻释放：

```python
with torch.no_grad():
    for base_param, entries in by_param.items():
        p = params[base_param]
        W_new = p.detach().to(torch.float32)  # 仅单个矩阵，最大投影阵 FP32 约 0.5 GiB
        for scale, A_cpu, B_cpu in entries:
            A = A_cpu.to(device=device, dtype=torch.float32)
            B = B_cpu.to(device=device, dtype=torch.float32)
            W_new.addmm_(B, A, beta=1.0, alpha=scale)
            del A, B
        p.copy_(W_new.to(p.dtype))
        del W_new
```

额外显存峰值只有 **`~1.1 GiB`**，支持多适配器单次 FP32 精确舍入；30B 模型合并 + 809 张量视觉 SHA-256 校验 + 原子落盘全流程在 **`24 GiB`** 主存配额下耗时 **`145.6 秒`**。

### 8. 24G 主存配额下的单趟 3-bit 量化与磁盘峰值控制

在 GGUF 转换、imatrix 校准和混合精度量化阶段，需要同时压住主机内存和临时磁盘峰值：

1. **限制量化写缓冲**：`llama-quantize` 量化 `55.7 GiB` BF16 GGUF 时显式传 `--max-buffer-size 2048`（上限 2 GiB）配 8 线程，把整段合并+量化流水线的 `MaxRSS` 稳压在 **`24 GiB`** 配额内；
2. **用完即删 + 原子发布**：`merged_hf`（56 GiB）转为 `merged_bf16.gguf`（56 GiB）后立刻删 `merged_hf`；量化出 `11.20 GiB` 目标权重后立刻删 `merged_bf16.gguf`，避免 112+ GiB 临时副本同时滞留磁盘。中间产物放在临时构建目录并绑定 `trap 'rm -rf' EXIT`，仅在端到端验证通过后用同盘硬链接 `ln` 原子发布；
3. **环境变量配置**：
   - `PYTORCH_ALLOC_CONF=expandable_segments:True`：缓解变长长序列的 CUDA 显存碎片（实测相当于多出 3–5 GiB 可用连续显存）；
   - `HF_DEACTIVATE_ASYNC_LOAD=1` + `low_cpu_mem_usage=True`：压平异步加载权重时的主机内存尖峰；
   - `USE_HUB_KERNELS=0`：避免离线节点尝试拉取远程 kernel 导致卡住。

### 9. 把显存预算延续到本地 RTX 5060 Ti 16GB 部署

部署到本地 **RTX 5060 Ti 16GB** 时，思路一样是逐项抠预算：

1. **视觉投影器留主机内存（`--no-mmproj-offload`）**：Muse Glimmer 1.5 的 `mmproj` 以 BF16 存储（少量 1D norm/bias 为 F32），体积 **`3.59 GiB`**，只在输入图片时跑一次编码。放在主机内存可以腾出 `3.59 GiB` 显存用来抬主模型精度——把 30B 文本权重从 `3.30 BPW`（`10.71 GiB`）提到 **`3.45 BPW`（`11.20 GiB`）**，深层敏感投影矩阵升级至 `IQ4_XS`–`Q4_K`；
2. **利用混合 SWA 的低 KV Cache 开销**：39 层 SWA 永远只存固定 2048 窗口，只有 13 层 Global（且仅 2 个 KV head）随上下文线性增长。开启 `-fa on -ctk q8_0 -ctv q8_0` 后，**32K 上下文总 KV Cache 仅占 `0.28 GiB`**（64K 约 `0.50 GiB`），16GB 显存可以同时放下主模型、草稿模型和长上下文；
3. **并行草稿参数（`--spec-draft-n-max 15`）**：`llama.cpp` 默认 `--spec-draft-n-max` 是 `3`，而 DFlash-2 草稿模型（QAT INT4 体积 `1.75 GiB`）按 16-token 并行块训练（有效 `n_max = 15`）。不显式覆盖会白白丢掉大半加速；配齐后合并完 LoRA 的 3.45 BPW 模型仍能保持 **`1.71×` 解码提速**（平均接受长度 `3.87`）。

## 长上下文 OOM 排查速查

| 常见故障现象 | 优先排查与对应方案 |
| --- | --- |
| 50K–64K 首次前向暴增 `30–60 GiB` | 检查进入 `lm_head` 前是否按监督位置传入 `logits_to_keep=positions` |
| 反向只差 `1–4 GiB` OOM | 排查 `RMSNorm` 隐式 `.float()`、PEFT `lora.Linear` FP32 路径、SwiGLU 宽 MLP，并启用 `PYTORCH_ALLOC_CONF=expandable_segments:True` |
| SWA 模型长序列极慢且多占 `2+ GiB` | 检查 `sdpa` 是否生成稠密 4D `bool` 掩码并触发全序列 `repeat_kv`；改写精确分块 SWA |
| 线性递推层（DeltaNet / Mamba）64K OOM | 拆为 8K 状态接力段（`initial_state` → `output_final_state`）+ 段级 `checkpoint` |
| GPU 未满，Slurm 报 `OOM 0:125` | 检查 `saved_tensors_hooks` 是否误嵌套进内层分块重算；改为外层 CPU + 内层 GPU 的双层 Checkpointing，并考虑 `cgroup/v2` 页缓存留足 `28–30 GiB` 配额 |
| `saved_tensors_hooks` 注册后未生效 | 检查调用 HF checkpointed decoder layer 时是否用了关键字参数 `hidden_states=...`（改为位置参数） |
| 推理 `model.generate()` 报 `cpu vs cuda` | 检查是否卸载了排在首位的 `vision_tower` 导致 `model.device` 变为 `cpu` |
| LoRA 合并阶段 CPU 或 GPU OOM | 改为单矩阵流式 FP32 `addmm_` 原地合并（额外显存峰值 `~1.1 GiB`） |
| 24G 配额跑 `llama-quantize` 被杀 | 添加 `--max-buffer-size 2048`，并按阶段及时清理 `merged_hf` 与 `bf16.gguf` 中间文件 |
