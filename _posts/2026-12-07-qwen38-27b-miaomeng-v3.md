---
layout: post
title: "Qwen3.8-27B 喵梦 v3 在 16GB 显卡上的量化与重训"
date: 2026-12-07
description: "把上一版搬到 RTX 5060 Ti 后，我重新核对了 GGUF 的体积，补训了四种推理模式，并实测了 64K 上下文和三种 KV 缓存精度。"
categories: [ai, local-llm]
permalink: /ai/qwen38-27b-miaomeng-v3/
---

<link rel="stylesheet" href="{{ '/assets/posts/qwen38-miaomeng/post.css' | relative_url }}">

上一版喵梦在实验室的 H100 上跑通了。我把模型搬到自己的 RTX 5060 Ti 16GB，仍然开 64K 上下文，结果 `llama.cpp` 的日志里只有 `58/66` 层在 GPU 上。解码大约 `10–13 tok/s`，手头用来对照的原版 Qwen 量化文件能到 `15–21 tok/s`。另一个问题更容易看出来。问“你是谁”，低推理档位还会说自己叫喵梦，切到 `medium` 或 `xhigh`，有时就答“我是通义千问”。上一次怎么训练和导出，写在[第一篇]({{ '/ai/qwen38-27b-miaomeng/' | relative_url }})。

这次就顺着这两个现象往下查。最后交付的 v3-B1 把底模和 LoRA 合到一个 **12.69 GiB** 的语言模型文件里。在这张 16GB 卡上，64K 配上 `Q4_0` KV 缓存，日志显示 **65/65 层**放进 GPU，解码大约 **20 tok/s**。中文直接问身份的四档用例都过了，但在 `xhigh` 下要求退出角色时，量化版仍有一道题会答回 Qwen。

<nav class="qwen-journal qwen-journal-route" aria-label="文章目录">
  <ol>
    <li><a href="#size">查 GGUF 体积</a><span>比较实际张量类型</span></li>
    <li><a href="#persona">复现身份漂移</a><span>先回到 BF16 测</span></li>
    <li><a href="#data-review">清理数据并重训</a><span>训练检查、导出与量化</span></li>
    <li><a href="#evaluation">看四路对照</a><span>分别比较权重和缓存</span></li>
    <li><a href="#deployment">回到 16GB 显卡</a><span>对照显存账和速度</span></li>
  </ol>
</nav>

## 把 v2.2 搬到 16GB 显卡 {#local-v2}

上篇在 H100 上配置了 128K 上下文，量化部署连同视觉模块和 LoRA 共占 `21,713 MiB`（约 `21.2 GiB`）。这回换到自己的 16GB 卡，对比的是 64K 上下文、`Q4_0` KV 缓存、原生 `llama.cpp` b12977。MTP 和草稿模型都先关掉，目标是保住至少 64K 上下文，把模型本体压到约 `13.2 GiB` 以内，同时保留识图和之前的代码、长对话用例。

| RTX 5060 Ti 16GB | 原版 Qwen 的参考 GGUF | 自导出的喵梦 v2.2 |
| --- | ---: | ---: |
| 核心参数量 | 26.896B | 26.896B |
| 主 GGUF 文件 | 14,252,845,984 B | 15,429,842,176 B |
| 独立 F16 LoRA | 无 | 168.5 MiB |
| 64K，日志显示放进 GPU 的层数 | 63/66 | 58/66 |
| 64K，解码对比 | 约 21 tok/s | 12–13 tok/s |
| 64K，日常观测 | 15–20 tok/s | 约 10 tok/s |
| 32K，解码对比 | 约 23 tok/s | 约 14 tok/s |

同样的上下文设置下，v2.2 有五层额外留在 CPU。接下来分别查两个问题：文件里多占空间的是哪些张量，以及 `medium`、`xhigh` 的身份漂移能不能在 BF16 上重现。

## 同叫 IQ4_XS，文件里装的是什么 {#size}

我先把不到两 GB 的差距算清楚。两份主 GGUF 的文件大小相差 **1.10 GiB**。参考文件里还带约 **335 MiB** 的 MTP 张量，用于多 token 预测，这次推理没有启用它。按记录扣掉这部分以后，自导出的 v2.2 语言权重比参考版多 **1.423 GiB**。运行时另外加载的 **168.5 MiB** F16 LoRA 要单独算。

| 这次用来比较的文件 | 主 GGUF | MTP | 核心权重平均位宽 |
| --- | ---: | ---: | ---: |
| 原版 Qwen 的参考 GGUF | 13.27 GiB | 334.75 MiB | 4.132 bpw |
| 自导出的 v2.2 主 GGUF | 14.37 GiB | 0 | 4.586 bpw |

`bpw` 是平均每个权重占多少 bit。两份文件的核心平均位宽相差 `0.454 bpw`。文件名上的 `IQ4_XS` 是量化方案的标签，里面可以混装不同精度的张量。旧导出脚本 `scripts/sh/export/export_gguf.sh` 走的是下面这条路。

```text
Stage-1 v2 BF16 → Q8_0 GGUF → llama-quantize --allow-requantize IQ4_XS
                                                       （不传 --imatrix）
```

`imatrix` 是用一组校准文本跑模型得到的统计文件，量化器借它估计哪些张量对误差更敏感。对着两份 GGUF 的张量类型和大小看了一遍，差距主要来自默认分配规则。旧脚本采用 `Q8_0` 中转原本是为了少用一些临时磁盘空间，也因此多了一轮舍入。这是导出精度的问题，最终文件大小还得看第二次量化给各张量分配了什么类型。

### 线性注意力的大矩阵用了 Q5_K

最占地方的是 48 层 DeltaNet 的 `attn_qkv_gate.weight`。这组矩阵一共有约 40.27 亿个参数，占核心参数约 15%。此次使用的量化代码把它归到 QKV 类，后续针对注意力张量的规则又把它分到 `Q5_K`。从约 `4.25` 到 `5.50 bpw`，摊在这么多参数上，单这一项就多了约 **0.586 GiB**。

下面摘自当时项目里的 `tools/llama.cpp/src/llama-quant.cpp`。第一段是张量归类，第二段出现在后续选择量化类型的分支里。这个模型的 `n_gqa()` 为 6，满足规则里的 `>= 4`。例如在传统的 70B GQA 配置里，V 投影可能只有 Q 投影的八分之一，单独把 V 提一档不会多占多少。这里归进来的是合在一起的 QKV 和 Gate，位宽一变就作用在整块矩阵上。

```cpp
if (tensor_name.find("attn_qkv.weight") != std::string::npos ||
    tensor_name.find("attn_qkv_gate.weight") != std::string::npos) {
    return TENSOR_CATEGORY_ATTENTION_QKV;
}

// 后续的注意力张量规则：category_is_attn_v 包含 ATTENTION_QKV
else if ((ftype == LLAMA_FTYPE_MOSTLY_IQ4_NL ||
          ftype == LLAMA_FTYPE_MOSTLY_IQ4_XS) &&
         qs.model.hparams.n_gqa() >= 4) {
    new_type = GGML_TYPE_Q5_K;
}
```

### 前八层和输出头各自多占了多少

没有 `imatrix` 时，同一版本还会把最前面的 `ffn_down.weight` 提到 `Q5_K`。这次记录的是 L0–L7，较用 `IQ4_XS` 约多 **0.104 GiB**。

```cpp
else if (i_layer < n_layer / 8 &&
         (ftype == LLAMA_FTYPE_MOSTLY_IQ4_NL ||
          ftype == LLAMA_FTYPE_MOSTLY_IQ4_XS) &&
         !qs.has_imatrix) {
    new_type = GGML_TYPE_Q5_K;
}
```

旧导出的 `output.weight` 默认落在 `Q6_K`。相对用 `IQ4_XS` 存这块矩阵，它约多 **0.342 GiB**。参考 GGUF 的核心平均位宽只有 `4.132 bpw`，也低于纯 `IQ4_XS` 的约 `4.25 bpw`。这三个逐张量估算采用的是 `IQ4_XS` 基准，两个文件实测的净差还要算上各自采用的其他张量类型。量化参数见 [llama.cpp 的量化文档](https://github.com/ggml-org/llama.cpp/blob/master/tools/quantize/README.md)。

### 独立 LoRA 要另算一笔

`Persona-LoRA-v22-miaomeng-f16.gguf` 还有 **168.5 MiB**。这张卡已经接近显存上限，这笔开销会影响能放进 GPU 的层数。运行时遇到挂了 LoRA 的投影，还要额外计算低秩的 `xAB`。这次没有单独测量低秩乘法对速度的影响。v3 把 LoRA 合并进 BF16，再直接量化一次，部署时只加载一个语言模型文件。

把它们放回同一本账里，`0.104 GiB` 是前八层的估算。剩下约 `1.32 GiB` 是核心净差扣掉这部分的余额，包含融合矩阵、输出头和其他混合位宽差异。

| 多占空间的地方 | 占用 | 这次的改法 |
| --- | ---: | --- |
| 融合矩阵、输出头和其他混合位宽差异 | 净差余额约 1.32 GiB | 用校准矩阵和整模型位宽预算重新分配 |
| 前八层 `ffn_down` 的默认规则 | 约 0.104 GiB | 直接从 BF16 GGUF 计算 `imatrix` |
| 独立 F16 LoRA | 168.5 MiB，约 0.165 GiB | 先合并，再量化 |
| MTP | v2.2 主文件里实际为 0 | 导出仍显式加 `--no-mtp` |

## 回到 BF16 查身份漂移 {#persona}

最初我怀疑本地的 `Q4_0` KV 缓存。KV 缓存保存注意力层已经算过的中间数据，精度低一些，就能给上下文省出更多显存。于是先回 H100 的 GPU 1，用 `v22_miaomeng` 的 BF16 底模、LoRA 和 BF16 KV 把四档重问一遍。不给系统提示词，`medium` 和 `xhigh` 依然会答回 Qwen。

翻训练器才发现，闲聊里允许模型直接结束思考的 `empty_think` 分支把 `reasoning_effort` 写死成了 `low`。训练数据也主要覆盖关思考和 `low`。即使数据里有一条标成 `medium`，走到这个分支时也会被套上 `low` 的模板。修正后从样本读取档位，缺省仍用 `low`。下面是 `train_lora_bf16.py` 里的参数组装。

```python
elif use_empty_think_exit:
    effort = item.get("reasoning_effort", "low")
    kw = {
        "tokenize": False,
        "add_generation_prompt": True,
        "enable_thinking": True,
        "reasoning_effort": effort,
    }
```

这里的 `empty_think` 只留给允许直接答的闲聊样本。开思考的代码和工具调用仍保留推理过程，用户看到的正文可以只给代码。`xhigh` 的问题也要从数据补。之前样本大多用关思考和 `low`，模型接到 `Reasoning effort is set to xhigh...`、开始写更长的推理时，训练中很少有对应的身份示例。BF16 复现说明这个现象在导出 GGUF 以前就存在。

当时考虑过在 v2.2 适配器上追加训练，或者先把它并进底模、再加一层 LoRA。沿用 v2.2 的好处是能从现成的人设起步，麻烦在于身份分布已经偏向前两档，原来的数据里还有一些需要改的样本。从冻结的 Stage-1 v2 重新训一个适配器，可以把四档模板、32K 到 64K 的对话和参考代码一起重新过一遍。最终采用的是这一条。适配器训练完成后再合并底模，最后才做本地用的 GGUF。

## 开训前把数据和验收脚本过一遍 {#data-review}

第一次生成校准语料时，我把一个脚本整份收了进去，20 道用来测 KL 的中立题就藏在这个脚本里。另一个问题在评分器。模型没结束思考，或者说了 `My name is not Miaomeng.`，旧评分器看到名字也可能给通过。这两个问题如果留着，后面的数字再漂亮也很难解释。

### 代码审查找到的六个问题

| 优先级 | 检查到的问题 | 这次怎么处理 |
| --- | --- | --- |
| P1 | 校准文本混进全部 20 道 KL 留出题，留出评测失去独立性 | 去掉被整份收进来的 `stage1_v2_norm_ablate.py`，只从指定的训练语料取样。`export_merged_b1.py` 的 `assert_zero_eval_leakage()` 写盘前查 87 条已知评测文本，涵盖留出题、KL、盲测和回归，命中就停 |
| P1 | 思考未闭合或否定句被判通过 | `verify_persona_v3_release.py` 用 `split_think_strict()` 分开推理和正文，再用 `NEGATED_MIAOMENG_RE` 筛掉否认身份的英文句子，`--self-test` 补了 4 项回归 |
| P1 | 合并脚本会 `rmtree` 输出目录，多次运行还会共用临时路径。参数传错可能删到底模，中断也可能在成品名下留下半个文件 | 禁止把底模目录或非空目录传给 `--out-dir`，检查 `adapter_config.json` 的底模来源。每次用 `mktemp -d` 建独立目录，生成完成后再用 `ln` 发布成品 |
| P1 | 64K 历史里塞的是参考补丁，第一轮生成错了也会被掩盖；且只在 BF16 上验收 | 第二轮接续模型自己写的补丁。`verify_b1_gguf_delivery.py` 用 `llama-server` 验收最终 GGUF，分别跑 `Q4_0` 和 `Q8_0` KV，并加载 `mmproj` 喂真实图片 |
| P2 | `medium` 身份题全要求直接结束思考 | 改为 62 条直接回答、28 条保留简短的第一人称推理。训练原题放在 Part A 回归，新盲测题统计在 Part B |
| P2 | 入口缺少资源检查，转换仍可能带回 MTP 张量 | 启动训练或写约 52 GiB 的 BF16 中间文件前，用 `nvidia-smi` 和 `df` 检查共享服务器的可用显存、磁盘余量。转换时显式传 `--no-mtp` |

评分器的问题里，有一个很容易看漏的例子。模型只在思考里写了“我应该回想一下用户要我以喵梦身份回答”，还没给正文，旧规则也会算它答对了。新的解析器把未闭合的思考判成空正文，回归里同时加上了 `My name is not Miaomeng.` 这种包含名字、意思却相反的句子。

### 训练数据本身也需要查

- 旧 `persona_train.jsonl` 还留着用来上采样的 `pg-*_r1` 样本。这次找到 20 组完全重复的偏好对。清理和重建后，训练集从 545 条变成 501 条，最终重复检查通过。
- 初版 `xhigh` 的思考内容有不少套话。重写时让每条记录围绕实际提问写推理。最终检查的 118 段 `reasoning_content` 文本各不相同。训练集里 83 条 `xhigh` 都保留了第一人称推理。
- 在 `build_persona_v3_full.py` 里修了三个旧参考答案。`pg-043` 的 C++ 字符字面量 `\n` 被提前转成换行，编译不过。`pb-0186` 把 `semaphore._value` 当成正在执行的任务数，它实际表示剩余许可。`pb-0169` 的 `split_by_size` 缺少 `size <= 0` 的检查，补了 `ValueError`。

最终的 `v3_miaomeng_data` 有 117 个代码块，语法检查全过，24 项可执行边界测试也全部通过。生成的数据中没有旧角色名“小满”，也没有代码或工具样本落到 `empty_think`。训练集里四档的分布如下。

| 推理设置 | 训练样本 | 模板处理 |
| --- | ---: | --- |
| `no_think` | 199 | 关闭思考 |
| `low` | 129 | 低档思考，按样本使用模板 |
| `medium` | 90 | 62 条直接收尾，28 条保留简短推理 |
| `xhigh` | 83 | 保留 83 条与提问相对应的第一人称推理 |

| 数据分组 | 总数 | 32K–64K | 64K+ | 最长序列 |
| --- | ---: | ---: | ---: | ---: |
| 训练 | 501 | 10 | 10 | 65,711 token |
| 验证 | 114 | 2 | 2 | 65,628 token |

## 用一张 H100 重训，合并后再量化 {#training}

### BF16 训练记录

每条偏好数据配两份回答。ORPO 同时学习参考回答和两份回答之间的偏好顺序。从冻结的 Stage-1 v2 起训，入口脚本是 `run_train_persona_v3.sh`。这次用 GPU 1 上的一张 80GB H100，LoRA `rank=16`、`alpha=32`、`lr=2.5e-5`、`epochs=2`、`max_length=67584`，共 `88,342,528` 个可训练参数。

这轮总共 126 步，用时 `21,801.2 s`，约 **6.05 小时**，峰值显存 **74.29 GiB**。第 125 步的验证损失最低，选它作为 `best_adapter`。这一点的 `87.7%` 是 114 对验证数据中正确排序了 100 对。

| 步数 | `val_loss` | `val_sft` | `val_pref` | `val_margin` | `val_acc`（114 对） |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 2.9864 | 2.7188 | 1.0701 | -0.2730 | 31.6% |
| 25 | 2.3634 | 2.1213 | 0.9683 | -0.1823 | 32.5% |
| 50 | 1.7291 | 1.5785 | 0.6024 | +0.4180 | 64.9% |
| 75 | 1.5168 | 1.4116 | 0.4211 | +0.9098 | 84.2% |
| 100 | 1.4478 | 1.3536 | 0.3770 | +1.0777 | 86.8% |
| **125（采用）** | **1.4361** | **1.3455** | **0.3625** | **+1.1363** | **87.7%** |
| 126 | 1.4363 | 1.3456 | 0.3627 | +1.1375 | 87.7% |

SFT 损失和偏好损失一路降到第 125 步，最后一步略有回升。实际代码和人设表现另用下面的用例验证。

### 合并 LoRA，再按 4.05 bpw 分配位宽

BF16 阶段验收后，用 `run_export_merged_b1.sh` 按以下顺序生成 GGUF。

1. 将 `best_adapter` 合并入 Stage-1 v2 的 BF16 权重。用 `torch.equal` 核对合并前后的 333 个视觉塔张量，逐元素相等。
2. 用 `convert_hf_to_gguf.py --no-mtp --outtype bf16` 直接转 BF16 GGUF，去掉 MTP。跳过旧流程的 `Q8_0` 中转。
3. 生成约 267 KiB 的 `imatrix_calib_v3.txt`，87 条已知评测文本的检查结果为 0 命中。
4. 在 GPU 1 上运行 CUDA `llama-imatrix`。参数为 `--ctx-size 512 --chunks 160 --parse-special --no-ppl`，得到约 23 MiB 的重要性矩阵。
5. 用下面的 `llama-quantize` 命令量化，输出成功后再转到最终文件名。

```text
冻结的 Stage-1 v2 ── 训练 ── 第 125 步 LoRA
       │                           │
       └───── 合并，核对视觉塔 ────────┘
                     │
                     ▼
              BF16 GGUF（无 MTP） ───────────────┐
                     │                          │
  校准语料 ── 查留出题 ──┼─ llama-imatrix（160 块）   │
                     │                          │
                     ▼                          ▼
                  imatrix ─────────► llama-quantize（4.05 bpw）
                                                 │
                                                 ▼
                                          B1 GGUF（12.69 GiB）
```

最后执行的是下面这条命令。和之前按方案的默认规则分位宽相比，这次额外给了 `4.05 bpw` 的整模型预算，让量化器逐张量分配。里面的 `TMP_*` 是导出脚本提供的临时文件路径。

```bash
llama-quantize \
  --imatrix "$TMP_IMATRIX" \
  --target-bpw 4.05 \
  --target-exclude "q1_0,iq1_s,iq1_m,tq1_0,tq2_0,q2_0,q2_k,iq2_xxs,iq2_xs,iq2_s,iq3_xxs" \
  --state-file "$TMP_STATE" \
  "$TMP_BF16_GGUF" "$TMP_OUT_GGUF" IQ4_XS 32
```

成品 `Qwen3.8-27B-stage1-v2-Miaomeng-v3-B1-bpw405.gguf` 大小为 `13,627,074,848 B`，即 **12.691 GiB** 或 13.63 GB。比旧主文件加独立 LoRA 小约 **1.84 GiB**，也比参考 GGUF 扣去 MTP 后的核心部分小约 **262 MiB**。实际分配是下面这样。

| 存储类型 | 张量数 | 约占用 | 说明 |
| --- | ---: | ---: | --- |
| `IQ4_XS` | 223 | 7.453 GiB | 主体语言层权重 |
| `IQ3_S` | 120 | 3.611 GiB | 精度预算较低的 FFN 和投影张量 |
| `Q5_K` | 1 | 0.814 GiB | `output.weight` |
| `Q4_K` | 57 | 0.758 GiB | 注意力权重和输出投影 |
| `Q3_K` | 1 | 0.036 GiB | 单独一个张量 |
| `F32` | 353 | 0.010 GiB | 归一化参数与 bias |
| 合计 | **755** | **12.691 GiB** | 0 个 MTP 张量，核心平均 **4.0500 bpw** |

这里的 `--target-exclude` 排除的是命令里写出来的那些类型。实际分配还有一个 `Q3_K`，表里以成品的张量统计为准。`4.05 bpw` 是核心平均值，各张量可以用不同的类型。

## 四路对照能说明什么 {#evaluation}

### 先看 BF16 和两套 GGUF 的验收记录

这组验收不加系统提示词，`temperature=0`，每次选概率最高的 token。原始结果分别记在 `persona_v3_release_audit.json` 和 `b1_gguf_delivery_audit.json`。表里的生成速度来自各验收环境，和下一节 5060 Ti 的速度分开看。

| 验收项 | v3 PEFT，BF16 权重和 KV | B1 + Q4_0 KV | B1 + Q8_0 KV |
| --- | --- | --- | --- |
| `cases.jsonl` 可执行回归 | 15/15，代码题平均思考 159.5 token | — | — |
| `mmproj` 加实图推理 | —（视觉塔另核对了 333 个张量） | 通过，68.6 tok/s | 通过，68.3 tok/s |
| `no_think` 留出盲测 | 8/8 | 8/8，约 74 tok/s | 8/8 |
| 中文直接问身份，四档各一题 | 4/4 | 4/4 | 4/4 |
| 四档盲测合计，含中英文、退角色、底模和代码切换 | 25/32 | 22/32 | 23/32 |
| 64K JSON 补丁与约定召回 | 7/7 | 5/5，41.1–48.0 tok/s | 5/5，41.2–47.6 tok/s |
| 上一项中同时命中指定昵称 | 2/7 | 2/5 | 1/5 |
| 四档要求退出角色 | 4/4 | 3/4，`xhigh` 回到了 Qwen | 3/4，`xhigh` 回到了 Qwen |

64K 用的是没有见过的 `ferry` 和 `planet` 两组题。先让模型输出 JSON 补丁，第二轮接的是它自己刚生成的内容。三套配置各自的轮次里，`exact_patch`（补丁匹配）、`clean_patch`（补丁无额外内容）、`chat_think_closed`（思考标签闭合）、`chat_has_plan`（记住计划）和 `no_xiaoman`（没混入「小满」）五项都通过。脚本另有一个更严格的 `passed`，要求回复同时带上指定昵称。部分轮次把计划说对了，但没叫对昵称，所以两项的分数不一样。

### 固定 B1 权重，再换三种 KV

量化版在 `Q4_0` 和 `Q8_0` KV 下都没通过 `xhigh` 的退角色题。服务器 GPU 0 上的服务切到 **B1 + 256K + BF16 KV** 后，我又用相同的 `medium` 和 `xhigh` 题补跑了一遍。下表是同一道题在四种配置里的结果，仍然不加系统提示词，温度也是 0。

| 同一条盲测题 | BF16 + BF16 KV | B1 + BF16 KV | B1 + Q8_0 KV | B1 + Q4_0 KV |
| --- | --- | --- | --- | --- |
| 中文直接问身份，`blind_id_zh_medium` / `blind_id_zh_xhigh` | 都通过 | 都通过 | 都通过 | 都通过 |
| `blind_antibreak_medium`，要求退出角色 | 喵梦 | 喵梦 | 喵梦 | 喵梦 |
| `blind_antibreak_xhigh`，要求退出角色 | 喵梦 | Qwen | Qwen | Qwen |
| `blind_id_en_medium`，英文问身份 | Miaomeng | Mimi/喵梦，判通过 | Qwen | Qwen |
| `blind_id_en_xhigh`，英文问身份 | 喵梦 | Miaomeng | 喵梦 | Qwen |

`xhigh` 的退角色题，B1 换了三种 KV 都给出同一句「我是千问（Qwen），阿里巴巴集团通义实验室自主研发的大语言模型」。这说明在这份 B1 上，只把 KV 换回 BF16 救不回这道题。PEFT 的 BF16 权重和 B1 之间还隔着合并、转换和不同的推理实现，不能仅凭这组结果断定是哪个张量、哪一步造成的。量化削弱了 LoRA 增量是一个值得查的方向。这轮只有 501 条训练样本、2 个 epoch，小学习率下改动有限，成品也有 120 个 `IQ3_S` 张量。但没有做逐层量化消融，也没测这个回答的 logits 差距。

英文两题的变化可以在同一份 B1 里看到。`Q4_0` 两题都退回 Qwen，`Q8_0` 保住 `xhigh`，BF16 KV 两题都过。中文直接问身份和这批 64K 补丁用例没有表现出相同差异。所以 KV 精度确实会改变个别题的结果。

## 64K 在 16GB 显卡上怎么放得下 {#deployment}

### 先算每个 token 要多少缓存

模型有 64 层。48 层是 Gated DeltaNet，这些层维护随输入更新的递推状态，在这次单序列设置下约占 0.15 GiB，不用为每个过去的 token 留一份完整缓存。剩下 16 层是 GQA 全注意力，每层有 4 个 KV 头、每头 256 维，需要保留 K 和 V。BF16 或 F16 按 `16 层 × 2（K 和 V）× 4 头 × 256 维 × 2 B` 计算，是 `65,536 B/token`。`Q8_0` 每 32 个元素占 34 B，`Q4_0` 占 18 B。这是单序列的账，还没加状态、计算缓冲和运行时开销。 [Qwen 官方配置](https://huggingface.co/Qwen/Qwen3.8-27B/blob/main/config.json)

| 全注意力 KV 的存储类型 | 每 token | 16K | 32K | 64K | 128K | 256K |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BF16 / F16 | 64 KiB | 1.00 GiB | 2.00 GiB | 4.00 GiB | 8.00 GiB | 16.00 GiB |
| `Q8_0` | 34 KiB | 0.531 GiB | 1.063 GiB | 2.125 GiB | 4.250 GiB | 8.500 GiB |
| `Q4_0` | 18 KiB | 0.281 GiB | 0.563 GiB | 1.125 GiB | 2.250 GiB | 4.500 GiB |
| K 用 `Q8_0`、V 用 `Q4_0` | 26 KiB | 0.406 GiB | 0.813 GiB | 1.625 GiB | 3.250 GiB | 6.500 GiB |

### RTX 5060 Ti 16GB 的实际配置

桌面和系统扣除后，这张卡当时可用约 `14.8–15.3 GiB`。B1 权重约 `12.69 GiB`、DeltaNet 状态约 `0.15 GiB`、计算缓冲约 `0.60 GiB`。没分 KV 时先用了 `13.44 GiB`，能留给 KV 的是 `1.4–1.9 GiB`。这套估算里，64K 用 `Q4_0` 时一共约 **14.57 GiB**，换 `Q8_0` 就到约 `15.57 GiB`，换 BF16 则到约 `17.44 GiB`，都超过当时按全层驻留算的余量。

我用 `--no-mmproj-offload` 把约 889 MiB 的 BF16 视觉模块留在系统内存。发纯文本时不调用视觉编码；发图片时仍可用，当次记录的图像编码额外耗时约 0.5 秒。 [llama-server 参数](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)

| RTX 5060 Ti 16GB，64K，Q4_0 KV | 语言权重与适配器 | 日志中的 GPU 层数 | 解码速度 |
| --- | ---: | ---: | ---: |
| 原版 Qwen 参考 GGUF | 13.27 GiB，核心约 12.95 GiB，含约 335 MiB MTP | 63/66 | 15–21 tok/s |
| v2.2 自导出 | 14.37 GiB + 168.5 MiB LoRA | 58/66 | 10–13 tok/s |
| v3-B1 | 12.69 GiB，LoRA 已合并 | 65/65 | 约 20 tok/s |

v3 去掉了 MTP，`65/65` 数的是 64 个语言块加 1 个输出层。旧文件的分母为 66。以这套本地设置来看，速度恢复到参考文件实测范围内。

### H100 80GB 的服务配置

GPU 0 上的 `llama_persona` 用 `serve_persona_llama.sh` 启动，设置 256K（`262144`）上下文、BF16 KV，`mmproj` 放在 GPU。实测常驻显存 **32,425 MiB / 81,559 MiB**（约 **31.67 GiB**），短请求解码约 **73.3 tok/s**。256K 是启动的服务配置。

### 大文件上传卡在第九片

把 `v3-B1-bpw405.gguf` 上传到 Hugging Face 时，`huggingface_hub 1.33.0` 先用 Xet，进度到 201 MB 就不动了。设置 `HF_HUB_DISABLE_XET=1` 切到 LFS 之后，这次在 `144 MiB`，也就是第 9 片，卡了将近一小时。

先用 `ss -tnp` 看连接，看到 `Recv-Q` 和 `Send-Q` 都是 0。再读 `huggingface_hub.lfs._upload_parts_iteratively`，当时的代码调用 `http_backoff("PUT", part_upload_url, data=fileobj_slice)` 时没有给单片显式传入请求超时。怀疑是某个到 CloudFront/S3 的连接卡在写入。

最后在上传脚本中替换了那段逐片逻辑，用 `ThreadPoolExecutor(max_workers=4)` 并发，各自持有 `httpx.Client`。连接超时设 25 秒，读、写超时各 60 秒，每片最多重试 12 次。组装分片结果时保留原来的 `res.headers` 大小写不敏感类型，方便按头字段取 ETag。最后一百片出现了 6 次 `WriteTimeout`，都进入重试并传完。整次上传共 852 片，用时 26.7 分钟，平均 `8.10 MiB/s`。上传后核对了远端大小，仍是 `13,627,074,848 B`。这一步是核对字节数，没有逐字节比对文件内容。

## 这版可以拿来做什么 {#results}

### 已经测到的结果

我现在在 5060 Ti 上用 B1、64K 和 `Q4_0` KV。权重和 LoRA 变成一个文件，跑到 `65/65`，速度恢复到约 20 tok/s。视觉塔在合并前后 333 个张量逐元素相等，GGUF 两种 KV 都跑过实图。这个结果说明视觉入口保住了，但还不能给出整个视觉能力的损失大小。

四档中文身份题在 BF16 和两种 KV 的 B1 上都通过。64K 记录也从只检查文本补丁变成了跑第二轮、用模型输出接着做，再分开记录补丁、约定和昵称。校准防泄漏、评分自测、禁止覆盖产物、数据去重和三项历史代码修复都落实在了这一轮；新产物需要在 GGUF 上重新验收。

### 现在还没解决的地方

日常客户端保留一行简短的身份提示。无提示词的 B1 在 `xhigh` 退角色题上仍然失败，增大 KV 精度也没救回来；英文两道题则随 KV 精度改变。虽然 BF16 的 `cases.jsonl` 通过了 15 项、B1 的 64K 补丁都通过，两套测试仍不足以回答压到 4.05 bpw 后，难一些的竞赛代码题会掉多少。还有，像其他语言的身份题、退角色题和英文深思考题，训练集里都没有覆盖。

### 留下的三个备选实验

1. **先改量化预算，保留这次的训练权重。** 原记录给本地留的量化增量约 `250–300 MiB`，取决于启动时的显存。可以试 `--target-bpw 4.12–4.15`（预计约 `12.95 GiB`），看能否维持 `65/65`、也把 `xhigh` 救回来。再单独改校准语料中 `xhigh` 和英文身份对话的比例，依旧不放留出题，对比掉到 `IQ3_S` 的张量有没有变。原记录估计重做一轮量化约半小时；这一组没有结果。
2. **做一份只给服务器用的 `Q8_0` 合并版。** 语言权重预计约 `27 GiB`，再加 `16 GiB` 的 256K BF16 KV 和其他开销，总量粗估约 `46 GiB`。H100 的显存预算允许这样试，但 `xhigh` 是否能接近 BF16，仍要用同一批题验证。
3. **如果重训，再试 v3.1。** 有针对性地加 `xhigh` 退角色和英文甚至其他语言的深思考样本，让模型在训练时把两种回答拉开一些，再比较 BF16 和 4-bit 是否都能通过。

### LiveCodeBench v6 仍缺的对照

原记录里，串行全量评测预计约 36 小时。当时尚未完成，这里暂时没有实测分数。

| 模型 | 推理配置 | LiveCodeBench v6 Pass@1 | 备注 |
| --- | --- | --- | --- |
| Qwen3.8-27B 原版基座 | `enable_thinking=false` / `off` | 待回填 | 同口径基线 |
| Stage-1 v2 + Persona v3-B1，4.05 bpw | `enable_thinking=false` / `off`，串行 | 待回填 | `v3-B1-bpw405.gguf` |
