# 给 Mac 上 Codex 的任务 · 词境第 5 阶段

目标是在这台 Mac 上把仓库里的 SwiftUI 工程编译并运行起来，修复发现的问题，验证「样图选词 → 判断依据 → 对照或提示 → 换句练习 → 复习 → 离线补交」，把可复现的结果交还 Windows 端。请直接执行能执行的工作。文字建议或 HTML 原型不能代替模拟器验收。

## 1　认清目录并保护原有工作

仓库为 [Limgelir/SenseLab](https://github.com/Limgelir/SenseLab)。若尚未克隆，在空目录中运行 `git clone https://github.com/Limgelir/SenseLab.git SenseLab-Mac`。下文的根目录指同时含 `MAC_CODEX.md`、`SenseLab/` 和 `词境-项目计划书.md` 的目录。已有克隆时先看 `git status -sb`、`git remote -v` 与当前分支，保留已有修改。有无关改动时可另选新目录做干净克隆，不要清空或强制重置。

读[同机联调与手动验收步骤](SenseLab/docs/Mac交接.md)、[三条分流与预期数值](SenseLab/docs/第四阶段验收单.md)和[工程说明](SenseLab/README.md)。在全新的克隆中执行以下命令。若是续接已有的修复分支，请沿用原始基准和分支。

```bash
git switch -c mac/phase5
mkdir -p .mac-check
git rev-parse HEAD > .mac-check/base.txt
sw_vers
xcodebuild -version
xcrun simctl list devices available
node --version
```

项目最低 iOS 17。选一台可用且没有旧词境记录的 iPhone 模拟器，记下机型、系统版本和实际 UDID。不要抹除或重置已有设备。确认 `127.0.0.1:8787` 上没有会与本次档案混用的服务，不要结束他人的进程。

## 2　先做真实构建和自动测试

从仓库根运行 `bash scripts/check-mac.sh '实际模拟器UDID'`。它会在 `.mac-check/run.*/` 下保存每次的状态、日志与测试结果。开始前确认完整 Xcode 与模拟器运行时可用。若没有 Node.js，先继续做 Xcode 检查。需要安装软件、使用管理员权限或接受许可时再请电脑主人处理相关步骤。使用现有签名设置跑模拟器，不导入个人证书，不上传 App Store。

- 复测使用 Node.js 26.4.0。`node SenseLab/tools/check-handoff.mjs --full` 应有 160 项通过且两版回放都成功。`node SenseLab/tools/check-swift.mjs` 应通过 197 条模型对照、12 条逐步响应、5,400 条路径和两份档案的本机 HTTP 重发。
- `SenseLab/ios/SenseLab.xcodeproj` 的共享 Scheme 为 `SenseLab`，测试目标为 `SenseLabTests`。在 Xcode 结果中确认原有 11 个 XCTest 真正执行、无失败和跳过。若命令行摘要与脚本识别不同，打开 `Tests.xcresult` 逐项核对并记录。
- 失败时从日志的第一条有效错误入手，做最小修复，再跑失败项及完整回归。若命令行工具路径不对，可仅为本次终端选择这台 Mac 已安装的 Xcode。一个工具缺失时继续其他独立检查。
- 保留「青岚书房」风格、60 词和 1,800 题、端侧模型、SwiftData、Vision、音频、离线队列和 v2 接口。不要删测试、放宽阈值、伪造识别结果或切换到演示网页来通过验收。
- 工程配置由 `SenseLab/tools/xcode.mjs` 生成。若需修配置，先检查并保存当前差异，再同步修改生成逻辑与工程。只有确认不会冲掉已有修复时才能在内层 `SenseLab/` 执行 `node tools/xcode.mjs --build`。如新增源文件，更新 `tools/handoff-files.json` 和相关工程检查，保留对资源隔离与文件完整性的验证。训练和封存集不能加入 App 目标。

## 3　在模拟器中实测

用 Xcode 打开工程，选同一台模拟器并运行。命令行操作时也可将脚本构建的 `.mac-check/DerivedData/Build/Products/Debug-iphonesimulator/SenseLab.app` 安装到选定模拟器，Bundle ID 为 `edu.senselab.study`。没有模拟器交互权限时，在可执行的检查结束后告诉电脑主人还须点哪些按钮、预期看到什么。听感、录音与未观察到的交互保留为待确认。

1. **先离线。** 暂不开演示服务。从标准样图识别学生贷款句，校对并点 `interest`，首题选「兴趣」和 `student`。返回首页，强制结束本次 App 再打开，确认待同步 1 条，仍能继续原轮。
2. **验证教学过程。** 音乐对照句选「兴趣」和 `music`，贷款新句选「利息」和 `lender`。检查无提示答对 2/3，首次迁移通过 1/1，利息安排香港时间次日 09:00。点图表回看原题。另用独立的干净演示环境复核依据不足和直接迁移分支，避免与这三条作答混用。
3. **再联网。** 另开终端，在仓库根执行下面的命令。数据库要用本次独有的新文件名，记录路径，重启时沿用同一文件。此库只接收模拟器的 MIX，不要向它运行任何回放脚本。

```bash
cd SenseLab
node server/src/main.mjs --demo --port 8787 --db server/var/ios-stage5-01.sqlite
```

在浏览器查看 [MIX 观察台](http://127.0.0.1:8787/demo/v2)。回前台或立即重试，确认待同步为 0，已确认 3/3，观察台 3 条、答对 2 条。重复重试并重启后端，仍然只有 3 条。暂停本次服务，跨词再交两题，重连原库后应共 5 条。发现冲突要记录双方序号并保留数据。

4. **验证课程亮点。** 实测正常、浅色、空白图片与框选，核对增强效果、快切不串图、朗读、慢读、停止。自由输入金融句、音乐句、缺上下文的句子，分别观察利息、兴趣与拒答，确认不计分。`interest` 正式题按设定隐藏模型提示，`charge` 可用充电句演示模型线索。检查困难词配基础题、简单词配干扰题，重启后切词进度独立。
5. **留证。** 优先保存原生首页、答题反馈、复习图表、断网与补发前后这几张截图。若获电脑主人许可再录模拟器演示，回放确认是否有声音。只使用示例内容，不录私人窗口或相册。只关闭本次启动且不再需要的服务。

## 4　将成果交还 Windows

请在本地 `.mac-check/` 生成一份 `Mac验收报告.md`。用中文逐项写明基准提交、系统和工具版本、机型、实际运行命令、通过及失败数量、首个错误、修复文件、复测结果、真实交互证据、未测项目和复现步骤。区分已通过、失败、未执行及待人工确认。不要填入个人账号、设备序列号、UDID、签名信息和用户目录。

在干净的工作分支核对 `git status --short` 和 `git diff`，只选择本次修复。若有新增源码，先对明确的文件逐个 `git add -N -- 路径`，让补丁包含新文件。以下命令从根目录运行，涵盖已提交和未提交的修改。若没有代码改动，只交回报告和必要截图，不创建空补丁。

```bash
base="$(cat .mac-check/base.txt)"
git diff --check "$base" --
git diff --stat "$base" --
git diff --binary --full-index "$base" -- > .mac-check/phase5.patch
git apply --reverse --check .mac-check/phase5.patch
```

检查补丁只含项目变更，再在同一基准的干净副本里用 `git apply --check` 验证能应用。最后列出交付文件的路径。请电脑主人将报告、有效补丁及已检查的演示证据私下交回。不要把整个 `.mac-check`、数据库、构建缓存、未经处理的日志、个人信息或密钥发出去。未经单独授权，不要向公开仓库推送、发起 PR 或发布视频。
