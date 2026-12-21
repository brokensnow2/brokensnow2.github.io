---
layout: post
title: "在 RTX 5060 Ti 上给《鸣潮》装 DLSS 5：Magpie 与 RenoDX 实测记录"
date: 2026-09-14
description: "用 Magpie 和 ReShade + RenoDX 两条路线，在《鸣潮》3.6 中尝试 DLSS 5。这里记录实际用到的软件、安装步骤、验证命令、运行日志和最终结果。"
categories: [gaming, graphics, dlss]
---

DLSS 5 发布了有一会了。NVIDIA 这次把它叫作 **3D-Guided Neural Rendering**：它不是简单换一个新版超分 DLL，而是利用游戏提供的颜色、运动矢量等数据，对光照和材质的最终观感再做一层神经渲染。（好家伙，这下 DLSS 不但涨不了帧，反而可能先把帧率砍掉一半，真是倒反天罡了。）

官方介绍和支持游戏列表可以看 [NVIDIA 的 DLSS 5 页面](https://www.nvidia.com/en-eu/geforce/news/dlss-5-3d-guided-neural-rendering/)；更详细的原理在 [NVIDIA Research](https://research.nvidia.com/labs/adlr/DLSS5/)。

我比较好奇它放在二次元风格的游戏里会是什么效果，B 站也已经有不少视频了。所以我拿《鸣潮》3.6 做了一次测试（主要还是想自己试试）。《鸣潮》目前没有原生接入 DLSS 5，下面两种办法都属于社区方案：第一种是用 Magpie 从游戏窗口外部处理最终画面，第二种是用 ReShade 和 RenoDX 在游戏内部接入 DLSSNR。

先把结论放在前面：**两条路线都跑起来了，RenoDX 的日志也确认 DLSS 5 确实执行过，但稳定性还达不到日常使用的程度。**

## 我的测试环境

| 项目 | 配置 |
| --- | --- |
| 系统 | Windows 11 |
| 显卡 | NVIDIA GeForce RTX 5060 Ti 16GB |
| 内存 | 32GB |
| 分辨率 | 2560 × 1440 |
| 游戏 | 《鸣潮》3.6 左右的客户端 |
| 驱动 | NVIDIA 616.64 WHQL |

这里要先提醒一句：ReShade Full Add-on 和 RenoDX 都会向游戏进程加载第三方 DLL，而《鸣潮》是带反作弊的联网游戏。ReShade 官方也明确提示 Full Add-on 版本不适合联机游戏。这个操作存在被拦截、游戏崩溃甚至账号风险。我没有关闭或绕过反作弊；如果反作弊阻止加载，就应该停在这里。正式账号是否值得尝试，请自己衡量。

## 需要下载什么

| 软件 | 这次使用的版本 | 用途 | 下载地址 |
| --- | --- | --- | --- |
| NVIDIA 显卡驱动 | 616.64 WHQL | 提供 RTX 50 系列所需的驱动支持 | [NVIDIA 官方驱动页](https://www.nvidia.com/en-us/drivers/details/278384/) |
| Magpie Experimental | v0.6.1 | 从游戏窗口外部运行 DLSSNR | [GitHub Releases](https://github.com/SAOG0721/Magpie/releases) |
| DLSSNR DLL Options | 310.8.0.0 | 提供 NVIDIA 原版 `nvngx_dlssnr.dll` | 与 Magpie Experimental 同一个 Releases 页面 |
| ReShade | 6.8.0 Full Add-on | 把 RenoDX add-on 加载进游戏 | [ReShade 官网](https://reshade.me/) |
| RenoDX DLSS 5 add-on | v2.5（测试过两份不同构建） | 在游戏的 DLSS/NGX 渲染路径中调用 DLSSNR | [v2.5 安装器与 manifest](https://github.com/yumlevi/renodx-dlss-installer) |

我测试时用的是 Magpie Experimental v0.6.1。它的 Releases 页面后面还会更新，所以如果只是想复现本文，先对照版本号和 release notes，不要把几个不同版本的文件混在一起。

## 方案一：先用 Magpie 试效果

Magpie 不需要往游戏目录里放文件。它先捕获已经渲染好的游戏窗口，再在外部做处理，安装简单一些，也比较适合先看看 DLSS 5 大概会把画面变成什么样。

### 1. 解压完整包并替换运行时

从 Magpie 的 Releases 页面下载完整包 `Magpie-Experimental-x64.zip`，解压到一个固定目录，例如：

```text
D:\Tools\Magpie-DLSS5\
```

然后下载 `DLSSNR-DLL-Options-310.8.0.0.zip`。我的显卡是 RTX 50 系列，所以从压缩包的 `NVIDIA-Original` 目录取出 `nvngx_dlssnr.dll`，替换 Magpie 根目录里的同名文件。

我没有使用来历不明的 DLSS DLL。替换后先在 Magpie 目录打开 PowerShell，检查数字签名、版本号和哈希：

```powershell
Get-AuthenticodeSignature ".\nvngx_dlssnr.dll" |
  Format-List Status, StatusMessage

(Get-AuthenticodeSignature ".\nvngx_dlssnr.dll").SignerCertificate |
  Format-List Subject, Issuer, Thumbprint

(Get-Item ".\nvngx_dlssnr.dll").VersionInfo |
  Select-Object FileVersion, ProductVersion

Get-FileHash ".\nvngx_dlssnr.dll" -Algorithm SHA256
```

我这里看到的是：签名状态 `Valid`，签名者为 NVIDIA，文件版本 `310.8.0.0`。如果签名无效，先不要继续运行。

### 2. 设置游戏和 Magpie

先启动《鸣潮》，把显示模式设成窗口或无边框窗口，并关闭 HDR。然后运行 `Magpie.exe`，进入“缩放模式”并展开 `DLSSNR` 的参数页。

![Magpie Experimental 的 DLSSNR 参数设置页](/assets/posts/wuthering-waves-dlss5/magpie-dlssnr-settings.webp)

*这是我第一次打开参数页时截的图，图里的 `NR Style = 0`、`Skin Structure Strength = -1` 还是初始值，不是最后采用的参数。*

实际对比后，我最后使用的是：

```text
Style = Natural
Intensity = 1
Local Tone = 0
Local Structure = 1.5
Skin = 0
```

在 Magpie 首页点击“5 秒后缩放”，马上切回游戏窗口，等倒计时结束即可（或者使用快捷键 `Alt + Shift + A`）。需要退出时，同理再按一次快捷键就行了。

### 3. 确认 DLSSNR 是否真的运行

只看画面变暗不能说明 DLSSNR 已经工作。Magpie 目录下会生成 `logs\magpie.log`，可以用下面的命令查关键记录：

```powershell
Select-String -Path ".\logs\magpie.log" `
  -Pattern "DLSSNR STATUS|CreateFeature|Evaluate"
```

如果能看到 feature 创建和 evaluate 相关记录，才说明这条路径确实执行了。

### 4. Magpie 的实际效果

下面两张是同一地点的实机截图。镜头位置和裁切没有做到像素级锁定，所以更适合看整体色调和材质变化，不适合拿来做逐像素画质测试。（PS：小爱晒黑了？呜呜呜……）

| 原图（Magpie OFF） | 开启 DLSSNR 后（Magpie ON） |
| :---: | :---: |
| ![《鸣潮》原始画面](/assets/posts/wuthering-waves-dlss5/magpie-off.webp) | ![Magpie DLSSNR 开启后的《鸣潮》画面](/assets/posts/wuthering-waves-dlss5/magpie-on.webp) |

这条路线能正常启动，也能看到变化。不过最直接的感受是整体色调变暗了一些，环境材质和光照偶尔会更明显，人物脸部和二次元材质却不是一直更好。转动镜头时，效果也会忽强忽弱。

原因并不神秘：Magpie 拿到的是游戏最终输出的窗口画面，运动和深度信息要靠外部估算，不像原生接入那样能直接拿到游戏引擎里的完整数据。另外，它在我这里是 2560 × 1440 输入、2560 × 1440 输出，并不是把 1080p 放大成 4K。

## 方案二：ReShade + RenoDX 接进游戏

Magpie 更像外部后处理。为了看看游戏内部接入的效果，我又试了 ReShade + RenoDX。这条路线的步骤多一些，也更容易崩。

开始之前先彻底退出 Magpie，避免两套方案同时处理游戏。

### 1. 找到真正的游戏程序

ReShade 不能装到启动器上。要选择的是《鸣潮》安装目录里的这个文件：

```text
Wuthering Waves Game\Client\Binaries\Win64\Client-Win64-Shipping.exe
```

不要选启动器，也不要选外层的 `Wuthering Waves.exe`。

### 2. 安装 ReShade Full Add-on

从 ReShade 官网下载 **ReShade 6.8.0 with full add-on support**，运行安装器：

1. 选择 `Client-Win64-Shipping.exe`；
2. 渲染 API 选择 DirectX 10/11/12；
3. 这次不需要安装 shader packs；
4. 安装完成后先不要放 RenoDX 文件，直接启动一次游戏；
5. 按 `Home`，确认 ReShade 面板能打开。

如果纯 ReShade 这一步就被反作弊拦住，直接卸载，不要尝试关掉或绕过反作弊。

### 3. 放入 RenoDX add-on 和 DLSSNR 运行时

我第一次跑通用的是 `renodx-dlss5-v2.5.addon64`。把它和前面验证过签名的 `nvngx_dlssnr.dll` 一起放到 `Client-Win64-Shipping.exe` 所在目录。此时目录里与这次测试有关的文件大致是：

```text
Win64\
├─ Client-Win64-Shipping.exe
├─ dxgi.dll
├─ ReShade.ini
├─ renodx-dlss5-v2.5.addon64
└─ nvngx_dlssnr.dll
```

然后打开 `ReShade.ini`，保证只有一个 `[ADDON]` 段，并写成：

```ini
[ADDON]
LoadFromDllMain=renodx-dlss5-v2.5.addon64
```

不要同时留下 v2.5 和其他版本的 DLSS 5 add-on。排错时一次只加载一个版本，不然很难判断到底是哪一个文件在工作。

### 4. 第一次启动时的游戏设置

为了减少变量，我先这样设置：

```text
图形 API：DX12
DLSS：开启
DLSS 模式：Quality
帧生成：关闭
分辨率缩放：100%
分辨率：2560 × 1440
```

进游戏后按 `Home`，打开 `Add-ons` 页面，找到 `DLSS 5 Neural Rendering` 并启用。v2.5 的默认配置可能会让它以禁用状态启动，所以这里需要手动确认。

如果面板一直显示 `WAITING` 或 `STANDBY`，日志里的创建次数也是 0，记得打开游戏设置中的DLSS。如果还是不行，可以把游戏内 DLSS 模式从 `Quality` 切到 `Balanced`，再切回 `Quality`。这会让游戏重新创建一次 DLSS feature，RenoDX 才有机会接上。

### 5. 从 ReShade.log 验证

退出游戏后，在 Win64 目录打开 PowerShell：

```powershell
Select-String -Path ".\ReShade.log" `
  -Pattern "DLSS 5 Neural Rendering|signed DLSSNR|feature 18 created|evaluation succeeded"
```

我第一次成功时，日志里出现了这些内容：

```text
DLSS5 Generic: signed DLSSNR 310.8.0 D3D12 runtime initialized
DLSS5 Generic: created inline NR resources 2560x1440 -> 2560x1440 (native)
DLSS5 Generic: feature 18 created via the signed snippet after DLSS/DLAA
DLSS5 Generic: inline feature 18 evaluation succeeded (count=1)
DLSS5 Generic: inline feature 18 evaluation succeeded (count=60)
```

![RenoDX DLSS5 面板中的创建次数、评估次数与成功帧数](/assets/posts/wuthering-waves-dlss5/renodx-status-and-frame-count.webp)

*截图时状态是 `STANDBY/FAILED`，是因为我当时没开游戏里的 DLSS。*

正常接上后，面板应该是下面这样：

![RenoDX DLSS 5 正常运行时的 ACTIVE 状态](/assets/posts/wuthering-waves-dlss5/dlss_active.webp)

## 最后跑到了什么程度

RenoDX v2.5 这一版确实跑通了。在 2560 × 1440、游戏内 DLSS Auto 的情况下，我看到的帧率大约是 45 FPS。相机移动时，画面比 Magpie 那条外部路线稳定一些。

但问题也很明显：进入拍照模式时崩溃过，正常游玩一段时间后也出现过下面这些错误：

```text
DXGI_ERROR_DEVICE_HUNG
DXGI_ERROR_DEVICE_REMOVED
CreateCommittedResource failed
```

![《鸣潮》出现 DXGI_ERROR_DEVICE_HUNG 的崩溃窗口](/assets/posts/wuthering-waves-dlss5/renodx-dxgi-device-hung.png)

*一次实际崩溃留下的窗口：D3D12 报告 `DXGI_ERROR_DEVICE_REMOVED`，具体原因为 `DXGI_ERROR_DEVICE_HUNG`。*

后来我又换了一份文件名为 `renodx-dlss5.addon64` 的 add-on，同时把 `ReShade.ini` 改成：

```ini
[ADDON]
LoadFromDllMain=renodx-dlss5.addon64
```

这份文件的 SHA-256 是：

```text
87AEF9DDD937C7241E6BF8D8EFEA0045D63559135E254C60DAB316DB3D3A4AEE
```

我一开始根据文件名误以为它是 4.60，后来用内部版本号复查：

```powershell
(Get-Item ".\renodx-dlss5.addon64").VersionInfo |
  Select-Object FileVersion, OriginalFilename
```

结果仍是 `FileVersion = 0.2026.827.2036`，也就是 v2.5 系列的另一份构建。**所以这次实际验证的是两份 v2.5 构建，并没有完成真正的 4.60/4.70 实测。** 这份替换文件同样没有解决稳定性问题：几次测试里，只要打开 ReShade 面板游戏就可能崩溃。

所以这次测试的最终结果可以概括成三句话：

- Magpie 能运行，安装最简单，但在《鸣潮》里主要表现为色调和局部质感变化，效果不够稳定；
- RenoDX 的日志确认 DLSS 5 feature 已创建并执行，说明技术路径确实跑通了；
- 5060 Ti 16GB 在 1440p 下能跑到约 45 FPS，但拍照模式和长时间游玩会崩，暂时不适合日常使用。

也就是说，**DLSS 5 在《鸣潮》里跑起来了，但没有跑到可以一直留在游戏目录里的程度。**

## 怎么还原

如果不想继续测试，最稳妥的还原方式是重新运行 ReShade 安装器，选择同一个 `Client-Win64-Shipping.exe`，然后点 `Uninstall ReShade`。

再手动删除这次放进去的文件：

```text
renodx-dlss5*.addon64
nvngx_dlssnr.dll
```

最后在《鸣潮》启动器里执行一次文件校验或修复。不要为了省事把整个 `Win64` 目录删掉，那里面还有游戏自己的文件。

这篇文章记录的是我在 2026 年 9 月上旬实际使用的版本和结果。Magpie、RenoDX 以及 DLSSNR 运行时更新都很快，后续版本的文件名和兼容性可能会变化；如果我之后找到稳定组合，会再单独补一篇更新。
