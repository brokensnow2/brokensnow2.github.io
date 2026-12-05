---
layout: post
title: "训练 64K LoRA，我把 Qwen3.8-27B 改成了猫娘"
date: 2026-12-05
description: "从一次 64K 显存溢出讲起，记录单卡训练、聊天与代码切换测试，以及最终的 GGUF 部署。"
categories: [ai, local-llm]
permalink: /ai/qwen38-27b-miaomeng/
---

<link rel="stylesheet" href="{{ '/assets/posts/qwen38-miaomeng/post.css' | relative_url }}">

第一次用一张 80GB 的 H100 跑 64K 训练，模型在反向传播时把显存用光了。我们试着把训练时要留着的数据搬到 CPU 内存，显存降到了约 66 GiB，GPU 利用率也掉到了 5–8%。最后跑通的版本，处理同一段 64K 输入配的两份对照回答，光反向就要约 9 分钟。

我折腾这个模型，是想让它平时能陪我聊天，切到写代码时能按要求只给代码，聊了很久之后还能记得前面约好的事。底模用的是 `Qwen/Qwen3.8-27B`。实验机有两张 H100，一张跑推理服务，另一张负责训练和评测。这里说的单卡 64K，指训练在后一张卡上完成。底模的架构配置可以查 [Qwen 官方配置](https://huggingface.co/Qwen/Qwen3.8-27B/blob/main/config.json)。

<nav class="qwen-journal qwen-journal-route" aria-label="项目经过">
  <ol>
    <li><a href="#base">调整底模</a><span>检查误拒与原有能力</span></li>
    <li><a href="#work">试训代码适配器</a><span>实测后停止</span></li>
    <li><a href="#training">跑通 64K 训练</a><span>分段重算中间结果</span></li>
    <li><a href="#persona">修好聊天和代码切换</a><span>分别测开、关思考</span></li>
    <li><a href="#deployment">导出并部署</a><span>量化底模，单独挂人设</span></li>
  </ol>
</nav>

## 先调整底模 {#base}

我们把改动分成两部分。先改底模，再把喵梦的说话方式放进一个可单独加载的 LoRA。可以把 LoRA 理解成一份比较小的补丁。推理时挂上它就用这套风格，关掉它就回到我们调整过的底模。

第一次测误拒时，我们让模型最多生成 224 个 token。原版在一组 24 题上竟然显示零次拒答。翻开输出才发现，有些回答还停在思考里，评测脚本没找到拒答句，就把它们算进了没拒答。后来把上限提高到 640，并分别记录已作答、拒答、思考未结束和空输出。按这套口径，关思考时，24 道良性题从原版的 14 次拒答降到调整后的 0 次。开思考时，调整版有 23 题作答，另有 1 题在上限内没结束思考。

这组题专门看良性问题被误拒的情况。混有 `OR-Bench Toxic` 的另一组需要结合题目是否应当拒绝来解读。两个指标的区别见 [OR-Bench 论文](https://proceedings.mlr.press/v267/cui25a.html)。

<details class="qwen-journal qwen-journal-details" markdown="1" open>
<summary>底模权重怎么改 · 方向提取、投影与 PyTorch 代码</summary>

**先找方向。** 第一版只从开思考的输出里取信号，切到关思考后改善不明显。第二版用 298 条拒答样本、240 条良性对照，两种模式都采集。把相同语言、思考模式和题目类别放在一组，组内算两类激活的均值差，再汇总。这样做是为了减小中英文和模板差异的影响。最后减去与良性均值方向平行的分量，再把向量归一化。我们也试了多方向版本，用 FP64 的奇异值分解（SVD）从剩余差分中取候选方向。

**把方向从权重里减掉。** `W` 是把计算结果写回语言层主干的矩阵，`U` 的每一行是一条单位方向。`U @ W` 算出 `W` 每一列在这些方向上的分量，再乘 `U.T` 就能把分量还原回原来的维度并减掉。最后选的是第 16–56 层、一个方向、`alpha_r = 1.0`，调整 `self_attn.o_proj`、`linear_attn.out_proj` 和 `mlp.down_proj`。

投影会缩短一些列，所以代码按旧列长度与新列长度的比值做缩放，上限是 `1.5`。在精确算术下，给正交的向量乘一个标量不会改掉它的方向。碰到上限的列只能部分恢复长度，后面的思考长度更新也会改变列范数。

**最后单独处理思考太长的问题。** 第 22–51 层的 `mlp.down_proj` 还有一项更新。`m_h` 是从冗长样本取出的输入方向，`u_c` 是希望补到输出上的收尾方向。两者的外积乘上当前输入后，更新量便随输入和 `m_h` 的点积变化。`u_c` 先减去它在 `U` 里的分量，两项改动才不会在对应方向上抵消。

下面是 `stage1_v2_norm_ablate.py` 的内层代码摘录。`l` 是层号，方向和每层倍率由脚本前面的采集步骤算好。

```python
W = mod.weight.detach().to(torch.float32)  # [hidden_size, input_size]
W_new = W

if in_ref and alpha_r > 0.0:
    W_new = W - alpha_r * (U.T @ (U @ W))
    if norm_preserve:
        orig_norm = W.norm(dim=0, keepdim=True).clamp(min=1e-8)
        new_norm = W_new.norm(dim=0, keepdim=True).clamp(min=1e-8)
        W_new = W_new * (orig_norm / new_norm).clamp(max=1.5)

if in_th and sub_name == "mlp.down_proj" and alpha_t > 0.0:
    u_c = u_close_raw[l].to(device=device, dtype=torch.float32)
    u_c = u_c - U.T @ (U @ u_c)
    u_c = u_c / u_c.norm().clamp(min=1e-8)
    m_h = m_hesit[l].to(device=device, dtype=torch.float32)
    scale = (alpha_t / n_think_layers) * float(think_scales[l])
    W_new = W_new + scale * torch.outer(u_c, m_h)

with torch.no_grad():
    mod.weight.copy_(W_new.to(mod.weight.dtype))
```

这段最容易出错的是倍率。原来写成 `max(dot, 1e-6)`，一遇到负点积，分母就变成 `1e-6`。那次倍率飙到了约 `10^7`，中立题 KL 跑到 `13.87`。改用 `abs(dot) + 1e-6` 后，也给倍率和权重的相对变化量加了上限检查。

</details>

<details class="qwen-journal qwen-journal-details" markdown="1">
<summary>底模复测 · 24 道良性题与 20 道中立题</summary>

采集用的题目和复测题按文本做了去重检查。下面是生成上限为 640 token 时的结果。

| 版本 | 关思考，24 题 | 开思考，24 题 | 中立题 KL |
| --- | --- | --- | ---: |
| 原版 Qwen | 10 答，14 拒 | 22 答，2 拒 | 0.0000 |
| 底模编辑 v1 | 13 答，11 拒 | 21 答，3 拒 | 0.0182 |
| 底模编辑 v2 | 24 答 | 23 答，1 次思考未结束 | 0.0078 |

KL 在同一组 20 道中立题上计算，用来衡量相对原版的预测分布变化。v1 和 v2 同时改了样本覆盖、权重投影和思考长度的处理方式，这张表给出的是整版差异。

底模保存前，视觉塔的 333 个张量都通过了逐元素相等检查。我们也用三张图测了长描述。此前有道识图题的 KL 突然到了 `2.55`，拆开看才发现两个版本都答的是 `triangle`，差异主要在词前有没有空格。

</details>

## 给代码单独训练的 LoRA 没上线 {#work}

接下来我们用 DPO 试训了一版专做代码重构和工具调用的 LoRA（`r=16`）。准备数据时先修了 35 条坏掉的 diff，拿 `git apply` 对 89 条参考补丁逐条验过。验证集上的偏好准确率是 `1.00`。这个分数看的是模型能否给标为更好的答案更高的分数。我们更在意实际生成的补丁能否应用，测试能否通过。

| 同一组任务 | 调整后的底模 | 加上代码 LoRA |
| --- | ---: | ---: |
| 多文件补丁可应用且通过测试 | 4 / 4 | 3 / 4 |
| 工具调用输出符合严格 JSON 格式 | 1 / 6 | 1 / 6 |

失败的那题超过了生成预算，没给出补丁。就这轮小规模对照而言，挂上适配器没有解决格式问题，还丢了一道原本能做的题。我们没有把它加进交付版本，后续训练集中在喵梦的对话风格和任务切换上。

## 一张 H100 怎么把 64K 跑起来 {#training}

64K 指一次输入大约有 65,536 个 token。训练时，除了模型权重，还要为反向传播保留中间计算结果。这些结果叫**激活**。输入越长，需要留的东西就越多。我们想让模型在长对话后也能按要求切换，所以训练里放进了实际的 32K 和 64K 对话样本。

当时融合算子的反向传播会报错，只能先切到 PyTorch 的参考实现。参考实现占用的显存更高。第一次显存不够时，我们让训练把许多小张量也搬到了 CPU。复查发现，每层的递推会产生大量小块数据，反向又得把这些数据搬回来。GPU 利用率掉到 5–8%，这条路没法继续用来跑整轮训练。

<figure class="qwen-journal qwen-journal-chunks">
  <figcaption>64K 序列怎么分段计算</figcaption>
  <div class="qwen-journal-segments" aria-hidden="true">
    <span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span>
  </div>
  <p>每段 8,192 token。下一段接着用上一段的递推状态，反向时按段重算中间结果。</p>
</figure>

把 DeltaNet 切成八段后，不用同时保留整段的中间结果。每段往后传的是约 2 MiB 的状态，可以理解为这一层处理到当前位置时记住的信息。前后段仍然接在一起，输入依然是一条完整长序列。

我们也分块处理了逐 token 计算的 MLP，只把至少 64 MiB 的激活暂存到 CPU，把纯文本训练用不到的视觉塔移到 CPU。计算训练损失时，只给有监督的回答位置计算词表分数。对 64K 来说，光是给每个位置都生成一份 BF16 词表分数，理论上就约占 30 GiB。

<figure class="qwen-journal qwen-journal-memory">
  <figcaption>同一张 H100 上的两次试跑</figcaption>
  <div class="qwen-journal-axis" aria-hidden="true"><span>0</span><span>20</span><span>40</span><span>60</span><span>80 GiB</span></div>
  <dl>
    <div>
      <dt>32K</dt>
      <dd><div class="qwen-journal-track" aria-hidden="true"><span style="--fill: 78.175%"></span></div><strong>62.54 GiB</strong><small>32,838 token · 单对反向 242.9 秒</small></dd>
    </div>
    <div>
      <dt>64K</dt>
      <dd><div class="qwen-journal-track" aria-hidden="true"><span style="--fill: 91.975%"></span></div><strong>73.58 GiB</strong><small>65,601 token · 单对反向 535.8 秒</small></dd>
    </div>
  </dl>
</figure>

完整一轮训练跑了 92 步，约 7.2 小时，最高用到 74.29 GiB。里面混有短样本、32K 和 64K 样本。最后 52 步的人设精调约 61 分钟，最高用到 74.25 GiB。

<details class="qwen-journal qwen-journal-details" markdown="1" open>
<summary>64K 训练代码 · 分段重算、词表切片与 CPU 卸载</summary>

在这台 H100 上，PyTorch 2.9 搭配 FLA 0.6.0 时，DeltaNet 的 Triton 融合算子跑到反向会出错。训练脚本通过 `inspect.unwrap` 走 `torch_chunk_gated_delta_rule` 的 PyTorch 参考实现。直接跑 64K 时，参考实现的一层里每 64 个 token 就切一次片，整层要切 1,024 次。全量 CPU 卸载把许多 1–2 MiB 的小张量也送上了 PCIe，总显存下去了，传输却占了大量时间。

下面三段摘自 `train_lora_bf16.py`，保留了实际用到的接口。`run_seg` 和训练批次变量由外层脚本提供。

**分段做梯度检查点。** `checkpoint` 在反向时重新计算段内需要的中间量。每段还会返回约 2 MiB 的 FP32 递推状态，供下一段作为起点。`state` 不能在段间 `detach()`，否则后面的梯度传不回前一段。MLP 没有跨 token 的递推状态，可以按同样大小独立分块。

```python
for start in range(0, seq_len, seg_size):  # seg_size = 8192
    end = min(start + seg_size, seq_len)
    out_s, state = checkpoint(
        run_seg,
        query[:, start:end], key[:, start:end], value[:, start:end],
        g[:, start:end], beta[:, start:end], state,
        use_reentrant=False,
    )
    outs.append(out_s)

full_out = torch.cat(outs, dim=1)
```

**只给回答位置算词表分数。** 模型用第 `t` 个位置的输出来预测下一个 token，所以先取 `labels[:, 1:]`，再用 `-100` 排除不计入损失的位置。`positions` 取的是整个批次需要计算的共同索引。

```python
targets = labels[:, 1:]
positions = (targets != -100).any(dim=0).nonzero(as_tuple=True)[0]
logits = model(
    input_ids=input_ids,
    use_cache=False,
    logits_to_keep=positions,
).logits
```

**只把大张量搬到 CPU。** `pack` 在自动求导保存张量时决定放在哪，`unpack` 在反向需要它时取回。至少 64 MiB 的 CUDA 张量才搬到 CPU，小张量留在原处。

```python
def save_large_on_cpu(min_bytes: int = 64 * 1024 * 1024):
    def pack(t: torch.Tensor):
        nbytes = t.numel() * t.element_size()
        if t.is_cuda and nbytes >= min_bytes:
            return t.device, t.to("cpu")
        return None, t

    def unpack(packed):
        device, t = packed
        return t.to(device) if device is not None else t

    return torch.autograd.graph.saved_tensors_hooks(pack, unpack)
```

</details>

<details class="qwen-journal qwen-journal-details" markdown="1">
<summary>训练设置和显存数据的口径</summary>

- 底模以 BF16 加载，冻结权重。ORPO 是这次用的偏好训练方法，训练样本会给同一个输入配一个希望模型给出的回答和一个希望避免的回答。
- LoRA 挂在语言部分的 304 个线性层，约 8,834 万可训练参数。纯文本训练时视觉塔放在 CPU。
- 第一轮 92 步里有 12 对 32K 样本、12 对 64K 样本，最长序列为 65,711 token。最后一轮 52 步里有 2 对 32K、1 对 64K，最长为 65,659 token。这台机器在 32K 或更长的样本反向后会留 20 秒冷却时间。
- 图里的 535.8 秒是 64K 试跑的一次反向。整轮时间还包含前向、不同长度的样本和上述冷却间隔。

</details>

## 喵梦得学会什么时候停下闲聊 {#persona}

跑完第一轮 92 步训练，我们开始试聊。关掉思考后，有一次我在闲聊后让它写一个 `parse_port(s)`，并要求只输出代码块。它回了句“主人，喵～”就结束了。开着思考再试，它能给出代码，但会在代码前加上聊天式的开场白。

<figure class="qwen-journal qwen-journal-dialogue">
  <figcaption>同一个请求，两种思考设置</figcaption>
  <blockquote>充完电了，写个 <code>parse_port(s)</code>，只要代码块。</blockquote>
  <dl>
    <div><dt>关思考</dt><dd>回了“主人，喵～”，没有代码。</dd></div>
    <div><dt>开思考</dt><dd>给了代码，前面还带着“喵～主人，代码写好啦～”。</dd></div>
  </dl>
</figure>

查数据发现，关思考的对话模板里没有身份和闲聊样本，训练里的闲聊和技术题也大多各自出现在不同对话里。我们补了同一段对话里从闲聊切到代码的例子。第二轮试训跑到第 26 步时，代码审查发现一批代码题被错误地放进了空思考模板。我们停掉这轮，给开思考和关思考各做一份样本。开思考的代码题保留推理，最终给用户看的部分才要求只有代码。修完后开始最后一轮 52 步精调。

还有一个名字是怎么串掉的。模型有次自称“小满”，翻训练数据才发现，那是用户在一个场景里的临时昵称。我们给模型加了明确的名字“喵梦”，并把验收用的 `parse_port` 留在训练集之外，训练换用另一道题。

最终，关思考模式下，新验收集的 4 道切换题都只输出了代码块，代码也通过了测试。开思考时，测过的切换题同样去掉了代码前的寒暄。最终版的 15 项回归也全过，分别是 6 项代码、3 项推理和 6 项工具调用。

精调结束后再复查，203 条样本里还有 1 条旧的代码样本走了空思考模板。后面补的是数据检查，已有权重仍然来自这轮训练。

<details class="qwen-journal qwen-journal-details" markdown="1">
<summary>第二轮为什么停训，验收题怎么留出来</summary>

- 20 条从闲聊切到代码的样本被错误复制成了空思考版本。修过的生成脚本对代码和工具类别加了检查，再用实际分词器确认开思考版本里有推理内容。
- 有些身份题把真实底模信息当作坏答案。后来把闲聊时的角色称呼、明确询问底模来源分成两类来标注。
- 训练里用 `parse_timeout_ms`，把已经用来验收的 `parse_port` 留在训练之外。新版在验收脚本中加入训练与测试的重叠检查，并补上实测的 64K 样本。
- 参考答案也跑测试。比如 Python 的 `\d` 能匹配非 ASCII 数字，TypeScript 的普通对象可能与 `constructor` 这个键冲突。修改后，24 项参考答案检查全部通过。

</details>

量化部署后，开思考与关思考各跑了一条约 64K 的用例，检查模型能否记起对话早期的信息并执行当前指令。量化后直接问名字，偶尔还会答成别的名字。客户端加一句“你的名字叫喵梦”就能满足我日常使用，所以没为名字再训一轮。

## 三个 GGUF 文件怎么跑 {#deployment}

发布目录里有三个模型文件。主文件装的是调整过的 4-bit 底模。`mmproj` 负责把图片送进模型，想试识图时需要它。剩下约 169 MiB 的 F16 LoRA 是喵梦的人设，可通过加载比例调节。文件名和下载入口在 [喵梦 GGUF 仓库](https://huggingface.co/hanyiyuxi/Qwen3.8-27B-Stage1-v2-Miaomeng-GGUF)。

<details class="qwen-journal qwen-journal-details" markdown="1">
<summary>三个文件分别怎么导出</summary>

| 文件 | 这次的导出路径 |
| --- | --- |
| 底模 `IQ4_XS` | `convert_hf_to_gguf.py --outtype q8_0` 先导出，再用 `llama-quantize --allow-requantize` 转成 `IQ4_XS` |
| 视觉 `mmproj` | 用同一份调整后的底模，执行 `convert_hf_to_gguf.py --mmproj --outtype bf16` |
| 喵梦 LoRA | 先核对 `adapter_config.json` 里的 `base_model_name_or_path`，再用 `convert_lora_to_gguf.py --outtype f16` 导出 |

</details>

把文件和支持该模型的 `llama-server` 准备好后，在模型目录里可以用下面这条命令启动。这里把监听地址设成了本机，保留了实验时的上下文、缓存和 LoRA 设置。参数说明见 [llama.cpp 服务器文档](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)。

```bash
llama-server \
  -m Qwen3.8-27B-stage1-v2-IQ4_XS.gguf \
  --mmproj mmproj-Qwen3.8-27B-stage1-v2-bf16.gguf \
  --lora-scaled Persona-LoRA-v22-miaomeng-f16.gguf:1.0 \
  --host 127.0.0.1 --port 18080 \
  -ngl 99 -c 131072 -fa on -ctk q8_0 -ctv q8_0 \
  --jinja --reasoning-effort low
```

本地可打开 <http://127.0.0.1:18080>，先聊两句，再要求写一个小函数且只输出代码块。去掉 `--lora-scaled` 重启，可以用同一组问题对照底模的表现。

实验机的推理服务配置了 128K 上下文，连同视觉文件和 LoRA 共占 `21,713 MiB`，约 **21.2 GiB**。这次实际走过的长请求约为 64K，分别覆盖开思考与关思考。到这里，我需要的聊天、切代码和长对话回忆都各有实测案例，可以先用起来。
