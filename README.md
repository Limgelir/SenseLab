# 词境 SenseLab

一款面向大学英语四级阅读的 iPhone 熟词多义练习应用。看一句英文，选出词义，再点出判断依据。选错时读一组对照句，依据不足时先看提示，能独立判断后就换句再试。

**当前进度**　Windows 开发侧与 Swift 共用核心已验收。第 5 阶段在 Mac 上进行首次 Xcode 编译、模拟器运行和联网验收。

## 在 Mac 上接手

给 Mac 上的 Codex 打开一个空工作目录，粘贴下面这段即可。详细指令见 [MAC_CODEX.md](MAC_CODEX.md)。

```text
请把 https://github.com/Limgelir/SenseLab.git 克隆到当前目录下新的 SenseLab-Mac 文件夹。如果已经打开这个仓库，直接使用当前仓库。先阅读根目录 MAC_CODEX.md 和 SenseLab/docs/Mac交接.md，然后实际执行第 5 阶段。在 iPhone 模拟器上构建、测试、修复、运行并联调，留下可交回 Windows 的修复补丁和中文实测报告。只在本地工作，不向 GitHub 发布。未验证的项目明确列出。
```

也可以自己在终端操作，以下命令从准备存放项目的目录开始。

```bash
git clone https://github.com/Limgelir/SenseLab.git SenseLab-Mac
cd SenseLab-Mac
git switch -c mac/phase5
xcodebuild -version
xcrun simctl list devices available
```

从列表中选一台可用的 iOS 17 或更高版本 iPhone 模拟器，复制括号中的 UDID。用实际值替换下方引号内的文字。建议准备 Node.js 26.4.0，后端使用内置 SQLite。

```bash
bash scripts/check-mac.sh '替换成模拟器的UDID'
open SenseLab/ios/SenseLab.xcodeproj
```

[Mac 检查脚本](scripts/check-mac.sh)运行项目检查、Swift 核心对照、模拟器构建和 XCTest。日志保存在本地 `.mac-check/`。接着按照[实测清单](SenseLab/docs/Mac交接.md)先离线练习，再启动同机服务验证补发。使用模拟器无需在仓库填写个人 Team、证书或 API 密钥。

## 项目入口

| 需要做什么 | 从这里开始 |
|---|---|
| 在 Windows 上立即体验 | 下载后双击[青岚书房体验页](SenseLab/docs/4-青岚书房体验.html)，样图文字已预置，作答留在浏览器 |
| 看选题、架构、答辩与验收计划 | [项目计划书](词境-项目计划书.md) · [第四阶段验收单](SenseLab/docs/第四阶段验收单.md) |
| 看原生客户端 | [SwiftUI 入口](SenseLab/ios/SenseLab/SenseLabApp.swift) · [练习与模型](SenseLab/ios/SenseLab/Domain) · [自动测试](SenseLab/ios/SenseLabTests) |
| 看题库和模型结果 | [60 词、120 义、1,800 题](SenseLab/docs/3.2-质量报告.md) · [独立评估报告](SenseLab/docs/3.4-模型评估报告.md) |
| 看服务端和多词选题 | [服务端代码](SenseLab/server/src) · [接口与规则](SenseLab/docs/3.5-接口与选题规则.md) · [演示命令](SenseLab/README.md) |

## 复测与协作

在**仓库根目录**运行 `node SenseLab/tools/check-handoff.mjs --full`。当前基准是 160 项测试、两版回放和重复提交检查。此命令使用临时库。手机演示使用单独的 MIX 数据库，不能与脚本回放混用。

仓库公开可读。同学可以把本地补丁和去除个人信息的报告私下交还项目负责人，也可经授权后通过自己的 Fork 发起合并请求。数据库、原始日志、签名材料、个人截图和录屏请留在本机。

## 青岚书房 · Windows 交互预览

下图展示选错词义后，怎样对照自己的依据和题库线索。iPhone 原生截图待实测。

![青岚书房的练习反馈与选题原因](SenseLab/docs/preview/studio-feedback.png)
