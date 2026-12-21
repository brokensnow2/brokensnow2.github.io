---
layout: post
title: "用 MikuSB v1.7 跑起《尘白禁区》3.5.0.159 旧客户端"
date: 2026-09-14
description: "用 MikuSB v1.7、固定版本的 Resources 和进程级代理，启动《尘白禁区》3.5.0.159 旧客户端。本文记录实际目录、命令、成功日志和目前仍缺失的功能。"
categories: [gaming, archive, snowbreak]
---

《尘白禁区》会随着版本更新替换客户端和活动内容。我手里“刚好”留着一份 2026 年 2 月 27 日的客户端，版本号是 `3.5.0.159`，所以想做的事情很直接：不让启动器更新这份文件，改用本地 GameServer 把旧客户端启动起来，至少能进入大厅，查看角色、皮肤、武器和当时的主线内容。

最后确实跑通了，不过过程并不是“下载最新版 MikuSB 然后点运行”。旧客户端、服务端和 Resources 必须互相匹配；我先在 v1.9 上绕了很久，最后换回 **MikuSB v1.7 + 2026-05-02 的 Resources** 才稳定进入游戏。

这篇只记录我自己的旧客户端存档和本地测试过程，不提供游戏客户端或资源包镜像。MikuSB 项目本身也把用途限定在本地研究和测试，使用前可以先看它的 [README 与免责声明](https://github.com/MikuLeaks/MikuSB)。

## 最后跑通的组合

| 项目 | 实际使用的版本 |
| --- | --- |
| 系统 | Windows 11 |
| 硬件 | RTX 5060 Ti 16GB、32GB 内存 |
| 旧客户端 | `3.5.0.159`，归档日期 `2026-02-27` |
| MikuSB | [`v1.7`](https://github.com/MikuLeaks/MikuSB/tree/v1.7)，tag commit `f7814b0` |
| Resources | [`c16c6ec`](https://github.com/MikuLeaks/MikuSB-Resource/tree/c16c6ecbc62cd09767d3a3ef4a4a72bafefd85eb)，提交日期 `2026-05-02` |
| 本地代理 | `127.0.0.1:8888` |
| SDK Server | `127.0.0.1:21500` |
| GameServer | `127.0.0.1:21000` |


我最后把目录整理成了这样：

```text
D:\
├─ Snowbreak_Archive\
│  └─ 2026-02-27\                 旧客户端 3.5.0.159
│
└─ Tools\
   ├─ MikuSB_1.7_clean\           实际运行的服务端
   └─ MikuSB_Resource_2026-05-02\ 历史 Resources 快照
```

路径当然可以换，但下面的命令都按这个目录写。要复现的话，最好先照着建同样的结构，少引入一个变量。

## 需要准备什么

1. **自己的 3.5.0.159 客户端存档**：本文使用的是完整的 `D:\Snowbreak_Archive\2026-02-27`，不是当前启动器重新下载的最新版。我使用的是 Steam 版；这份 manifest 当时仍能从 Steam CDN 下载，但这不代表 Steam 会永久保留所有历史版本。下载账号需要在对应地区拥有游戏许可（我用的是非国区账号）。
2. **Git for Windows**：用来固定 MikuSB tag 和 Resources commit，可以从 [Git 官网](https://git-scm.com/download/win) 下载。
3. **.NET 10 SDK**：MikuSB v1.7 的 `MikuSB.csproj` 目标框架是 `net10.0`，从 [.NET 10 官方下载页](https://dotnet.microsoft.com/download/dotnet/10.0) 安装 SDK，不只是 Runtime。
4. **MikuSB 源码与历史 Resources**：分别来自 [MikuSB](https://github.com/MikuLeaks/MikuSB) 和 [MikuSB-Resource](https://github.com/MikuLeaks/MikuSB-Resource)。

安装 [DepotDownloader](https://github.com/SteamRE/DepotDownloader)、Git 和 .NET：

```powershell
winget install --exact --id SteamRE.DepotDownloader
DepotDownloader -V
git --version
dotnet --info
```

### 第一步：下载游戏资源

```powershell
DepotDownloader `
  -app 2668080 `
  -depot 2668081 `
  -manifest 9127472641845878789 `
  -branch public `
  -username <账号用户名> `
  -remember-password `
  -dir "D:\Snowbreak_Archive\2026-02-27" `
  -validate `
  -max-downloads 2
```

`-validate` 会检查已经存在的文件，只补缺失或校验不对的内容。`-max-downloads` 默认是 8，我这里降到 2 后下载更稳定。

上面的写法会用 `-username` 登录，首次运行时再交互输入密码并完成 Steam Guard。`-remember-password` 会在当前目录生成或更新包含可复用登录信息的 `account.config`，不要把它上传到 GitHub，也不要发给别人。

如果想用 Steam Mobile 扫二维码登录，就使用下面这条命令。`-qr` 和 `-username` 不能同时出现：

```powershell
DepotDownloader `
  -app 2668080 `
  -depot 2668081 `
  -manifest 9127472641845878789 `
  -branch public `
  -qr `
  -remember-password `
  -dir "D:\Snowbreak_Archive\2026-02-27" `
  -validate `
  -max-downloads 2
```


### 第二步：固定到 MikuSB v1.7

**下面只使用我实际跑通的 v1.7。v1.9 和当前 main 的代理、Resources 结构已经变化，不要和本文步骤混用。**

在 `D:\Tools` 下克隆一份干净源码：

```powershell
Set-Location D:\Tools

git clone https://github.com/MikuLeaks/MikuSB.git MikuSB_1.7_clean
Set-Location D:\Tools\MikuSB_1.7_clean
git checkout v1.7

git describe --tags --exact-match
git status
```

我这里的输出是：

```text
v1.7
HEAD detached at v1.7
nothing to commit, working tree clean
```

### 第三步：关掉 v1.7 的自动更新

v1.7 的 `MikuSB\Update\UpdateService.cs` 里，`UpdateEnabled` 默认是 `true`。如果让它自动更新，就失去了固定旧版本的意义。

在 MikuSB 根目录运行：

```powershell
$path = ".\MikuSB\Update\UpdateService.cs"
$source = Get-Content $path -Raw
$source = $source.Replace(
  "private static readonly bool UpdateEnabled = true;",
  "private static readonly bool UpdateEnabled = false;"
)
Set-Content $path $source -Encoding UTF8

dotnet build .\MikuSB.sln
```

可以再确认一次改动是否生效：

```powershell
Select-String `
  -Path ".\MikuSB\Update\UpdateService.cs" `
  -Pattern "UpdateEnabled"
```

### 第四步：取 2026-05-02 的 Resources

旧客户端不能直接配今天的 Resources。我把资源仓库固定到了 `c16c6ecbc62cd09767d3a3ef4a4a72bafefd85eb`：

```powershell
Set-Location D:\Tools

git clone `
  https://github.com/MikuLeaks/MikuSB-Resource.git `
  MikuSB_Resource_2026-05-02

Set-Location D:\Tools\MikuSB_Resource_2026-05-02
git checkout c16c6ecbc62cd09767d3a3ef4a4a72bafefd85eb

git show -s --format="%H %ad" --date=short
```

然后把仓库里的 `ExcelOutput` 同时复制到源码目录和已经构建出来的 `bin` 目录：

```powershell
$source = "D:\Tools\MikuSB_Resource_2026-05-02\ExcelOutput"
$rootDestination = "D:\Tools\MikuSB_1.7_clean\Resources"
$binDestination = "D:\Tools\MikuSB_1.7_clean\MikuSB\bin\Debug\net10.0\Resources"

New-Item -ItemType Directory -Force $rootDestination | Out-Null
New-Item -ItemType Directory -Force $binDestination | Out-Null

Copy-Item $source $rootDestination -Recurse -Force
Copy-Item $source $binDestination -Recurse -Force
```

用几个实际文件检查，不要只看目录是否存在：

```powershell
Test-Path "$rootDestination\ExcelOutput\card.json"
Test-Path "$rootDestination\ExcelOutput\weapon.json"
Test-Path "$binDestination\ExcelOutput\card.json"
Test-Path "$binDestination\ExcelOutput\weapon.json"
```

四行都应该返回 `True`。

### 第五步：启动前检查 hosts 和 DNS

我在失败路线里曾经给 hosts 加过下面这行：

```text
127.0.0.1 xgsdk.xoyo.games
```

最终跑通时，这行必须不存在。先检查：

```powershell
Select-String `
  -Path "$env:SystemRoot\System32\drivers\etc\hosts" `
  -Pattern "xgsdk.xoyo.games"

Resolve-DnsName xgsdk.xoyo.games -Type A
```

第一条命令应该没有输出；第二条返回的外部 IP 以后可能变化，但不能是 `127.0.0.1`。

这也说明当前 v1.7 组合不是完全断网方案：GameServer 在本地运行，但游客登录仍会经过在线 XGSDK。我这次验证的是旧客户端和核心内容可以保存并运行，没有验证断网后重新登录。

另外，MikuSB v1.7 默认会管理 Windows 系统代理，并安装自己的 Proxy Root CA。第三方根证书会改变系统的 HTTPS 信任链，所以只从项目官方仓库获取源码，最好在测试环境里运行；调试期间也不要一边运行服务端，一边随意删它正在使用的证书。

### 第六步：启动 MikuSB

开一个 PowerShell 窗口运行服务端，这个窗口不要关：

```powershell
Set-Location D:\Tools\MikuSB_1.7_clean
dotnet run --project .\MikuSB\MikuSB.csproj
```

看到的输出是：

```text
Loaded 52 CardExcel(s)
Loaded 186 WeaponExcel(s)
Startup complete
```

如果数量是 0，或者提示找不到 `card.json`、`weapon.json`，先回到上一步查 Resources，别急着启动客户端。

### 第七步：只给旧客户端进程设置代理

再开一个 PowerShell。下面的代理变量只作用于这个窗口和它启动的子进程，不需要给所有软件永久写环境变量：

```powershell
$clientRoot = "D:\Snowbreak_Archive\2026-02-27"
$gameExe = "$clientRoot\Game\Binaries\Win64\Game.exe"

$env:HTTP_PROXY = "http://127.0.0.1:8888"
$env:HTTPS_PROXY = "http://127.0.0.1:8888"
$env:ALL_PROXY = "http://127.0.0.1:8888"
$env:SteamAppId = "2668080"
$env:SteamGameId = "2668080"

Start-Process `
  -FilePath $gameExe `
  -WorkingDirectory (Split-Path $gameExe) `
  -ArgumentList @(
    "-FeatureLevelES31",
    "-channelid=seasun",
    "-steamapp",
    "-NoSplash"
  )
```

这条路线参考了 MikuSB 的 [Issue #19](https://github.com/MikuLeaks/MikuSB/issues/19)：让游戏进程通过 `HTTP_PROXY`、`HTTPS_PROXY` 和 `ALL_PROXY` 连接 `127.0.0.1:8888`，然后直接启动 `Game.exe`。

最后，3.5.0.159 恢复了正常登录页：

![《尘白禁区》3.5.0.159 恢复正常登录页](/assets/posts/snowbreak-mikusb/normal-login.webp)

*左上角能看到校验号 `3.5.0.159`。从这里使用游客登录，之后进入了主界面。*


## 怎么判断是真的跑通

“窗口能打开”还不算成功。真正有用的是 MikuSB 控制台里的 GameServer 链路：

```text
[GameServer] New connection from 127.0.0.1:<port>
[GameServer] Recv: ReqLogin(1)
[RspLogin] RspLogin proto size: 55294 bytes (limit: 65535)
[GameServer] Send: RspLogin(2)
[GameServer] Accepted connection #1 from 127.0.0.1:<port>
```

这说明客户端已经发出 `ReqLogin`，MikuSB 返回了 `RspLogin`，响应大小也没有超过旧客户端的 `65535` 字节限制。后续我实际点过的页面包括：

| 功能 | 结果 |
| --- | --- |
| 游客登录、进入大厅 | 正常 |
| 角色、角色皮肤 | 正常 |
| 武器 | 正常 |
| 主线、普通副本 | 正常 |
| 基地、宿舍 | 还没测试 |
| 商店 | 无法正常加载 |

日志里可能会带完整的 `ReqLogin.token` 和 `uid`。截图或贴日志前一定要打码；排查登录流程只需要包名、端口、响应大小和错误类型，不需要公开真实 token。

## 商店打不开不是配置没做好

点击商店后，我这里出现的是：

```text
No handler for CallGS API: ShopLogic_GetGoodsList
```

这不是网络又坏了，而是 v1.7 没有实现这个 handler。MikuSB 仓库里也有对应的 [Issue #55](https://github.com/MikuLeaks/MikuSB/issues/55)，报告的就是 `ShopLogic_GetGoodsList` 缺失。

同一轮测试还见过这些未实现调用：

```text
OnlineAssaultOpsBattlePass_ClientRefresh
BattlePassLogic_ClientRefresh
ReqChangeWorldChannel
Activity_Flag
```

所以这次的结论是“核心存档目标完成”，不是“所有在线系统完整复刻”。角色、皮肤、武器和主线能看，已经满足我保存这份旧内容的需求；商店、活动、多人和基地之类的边缘系统，要继续补对应的服务端逻辑。

## 一些碎碎念

在换回 v1.7 前，我试过 MikuSB v1.9，并手动增加本地 `13443/31443` HTTPS endpoint，再用 hosts 把 `xgsdk.xoyo.games` 指到 `127.0.0.1`。当时抓到的连接是：

![旧客户端连接本地 8888，同时对外部 13443 和 31443 发起连接](/assets/posts/snowbreak-mikusb/proxy-connections.webp)

*两条到 `127.0.0.1:8888` 的连接已经建立，但对外部 `13443/31443` 的连接仍停在 `SynSent`。这张图帮我确认了代理链路只解决了一部分问题。*

最大的迷惑是：加了 hosts 后，客户端看上去反而更接近“能启动”，但那个页面没有有效账号和会话。删掉 hosts 行、恢复正常 DNS、按 Issue #19 给游戏进程设置代理之后，才重新出现正常登录页，并最终完成 `ReqLogin → RspLogin → Accepted connection`。

因此，如果目标也是复现 `3.5.0.159`，我不会再做下面几件事：

- 不拿最新版 MikuSB 直接替换 v1.7；
- 不手工增加 `13443/31443` endpoint；
- 不把 `xgsdk.xoyo.games` 写成 `127.0.0.1`；
- 不混用不同日期的 Resources。

## 最后保留哪些东西

我把成功状态固定成三份目录：

```text
D:\Snowbreak_Archive\2026-02-27
D:\Tools\MikuSB_1.7_clean
D:\Tools\MikuSB_Resource_2026-05-02
```

Resources 已经复制进 v1.7，但原始仓库仍值得留着。以后要省空间，可以把它压缩成 zip，而不是只留下来源不明的一份 `ExcelOutput`。

到这里，这份 2026 年 2 月的《尘白禁区》客户端已经不只是“文件还在”：游客登录、主界面、角色、皮肤、武器和主线/副本都实际验证过。以后再补功能，可以直接围绕缺失的 `CallGS handler` 做，不用重新折腾 DNS、证书和登录链路。

## 接下来的计划

**准备给尘白禁区接入DLSS5。咳咳，终于步入正题了**

先尝试使用Magpie试试效果，然后再尝试使用DLSS5 Bridge接入。
