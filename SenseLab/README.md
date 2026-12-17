# 词境 SenseLab

大学英语四级阅读中的熟词多义练习。**第 1～4 阶段已通过 Windows 开发侧验收。下一步在 Mac 上用 Xcode 首次编译和联调。** 正式题库 60 词、120 义、1,800 题，保留六题版和多词版回放。

## 4　先看界面，再交接给 Mac

1. 直接用 Edge 打开[青岚书房体验页](docs/4-青岚书房体验.html)。从样图点 `interest`，选「兴趣」和 `student`，看系统怎样插入另一义的对照题。使用本地规则、题库和模型，样图文字预置，记录独立于 App。
2. 在完整解压后的 `SenseLab` 目录执行 `node tools/check-handoff.mjs --full`。核对 160 项测试和两版回放。复测三条路径、交接包和失败条件见[第四阶段验收单](docs/第四阶段验收单.md)。
3. 到 Mac 后按[首次运行清单](docs/Mac交接.md)打开 `ios/SenseLab.xcodeproj`，先选 iPhone 模拟器跑 11 项 XCTest，再启动同机服务。正式联调用 `127.0.0.1:8787/demo/v2` 和独立的 MIX 数据库。下方的 3.5 回放脚本请使用另外的库。

正式界面采用[方案 A](docs/4-界面风格对比.html)。[SwiftUI 入口](ios/SenseLab/SenseLabApp.swift)加载内置资源，[会话](ios/SenseLab/StudySession.swift)协调本地提交与补发。`node tools/check-swift.mjs` 可在带 Swift 编译器的 Mac 或 Linux 上单独核对模型、分流与 HTTP，iPhone 的显示、持久化和媒体效果仍需模拟器验证。

## 3.5　看两个词交替练习

打开两个 PowerShell 窗口，均进入 `SenseLab` 目录。快速演示请使用新的 `quick35.sqlite` 文件名。若已完成过，换一个新文件名从零回放，或只在窗口二运行 `node .\tools\replay-v2.mjs --port 8795 --check`。要测试重启、升级和离线补交，请从[严格验收单](docs/3.5-验收单.md)开始，它使用独立文件库。

**窗口一**　启动服务，在浏览器打开[多词观察台](http://127.0.0.1:8795/demo/v2)。网页只展示 MIX，答题由第二个窗口发出。

```powershell
node .\server\src\main.mjs --demo --port 8795 --db .\server\var\quick35.sqlite
```

**窗口二**　逐行执行。看完每一步再继续。

```powershell
node .\tools\replay-v2.mjs --port 8795 --first
node .\tools\replay-v2.mjs --port 8795 --delay 400
node .\tools\replay-v2.mjs --port 8795 --gap
```

首次看到 `interest` 的干扰题转入对照，`assume` 的基础题转入提示。完成后应有 6 条，词义答对 5 题，无提示答对 4/5，提示 1 次。点“利息 → 兴趣”查看原句和依据。最后一行故意跳号，预期 409，统计不变。见[预期画面](docs/preview/multi-mistake.png)。

## 3.4　试试离线模型

双击 [词义实验室](docs/3.4-词义实验室.html)。在「实时判义」切换 `interest` 的例句，点击「线索不足」，再手改句子试一次。到「判分核验」选择“假定”，观察模型误判时题库如何保护成绩。页面不需要网络，不写入学习记录。

600 句独立测试中，答对 437 句、答错 48 句、拒答 115 句。判断覆盖率 80.83%，已判断正确率 90.10%，全集答对比例 72.83%。分档结果、失败原因和使用限制见[评估报告](docs/3.4-模型评估报告.md)。按[验收单](docs/3.4-验收单.md)在 Windows 手动复测。

在 `SenseLab` 目录执行以下命令。`prepare` 从审核材料重建并核对题包、模型、阈值和对照样本，检查三张 PNG，不读取封存测试。`evaluate --check` 复算已保存的预测。显式的 `--replay` 才会重跑本轮冻结测试，不能作为新成绩。若要重新生成 Windows 实验页，运行 `node .\tools\build-model-lab.mjs --build`。

```powershell
node .\tools\prepare.mjs --check
node .\tools\model.mjs --predict interest "My cousins showed interest in jazz music."
node .\tools\evaluate.mjs --check
node .\tools\build-model-lab.mjs --check
```

模型只辅助解释。多词版按标准题包评分，复习和离线同步由[多词规则](docs/3.5-接口与选题规则.md)决定。

## 3.3　验收 4,800 句独立语料

在 `SenseLab` 目录打开 PowerShell。先核对[发布清单](data/corpus/v1/manifest.json)和一个单词的配额，再盲读第 01 批。独立写下词义和英文依据后再运行最后一行。

```powershell
node .\tools\corpus.mjs --check
node .\tools\corpus.mjs --word interest
node .\tools\corpus.mjs --sample 01
node .\tools\corpus.mjs --answers 01
```

每个词义 30 句训练、5 句验证和 5 句测试。共 960 组，按语境整组分开。语料检查只核对封存测试的摘要。[3.3 验收单](docs/3.3-验收单.md)包含独立计数、负例、恢复和复测步骤。[语料报告](docs/3.3-语料报告.md)记录了 20 批的修订与分组依据。

## 3.2　验收 1,800 道正式练习

双击 [离线人工抽查页](docs/3.2-人工抽查.html)，先选词义，再点一两个依据词，核对后独立评审题目。每批 9 题，共 180 题。支持记录返工原因和导出进度。首次使用建议先看 [3.2 验收单](docs/3.2-验收单.md)，完成盲题后再看[质量报告](docs/3.2-质量报告.md)。

在 `SenseLab` 目录打开 PowerShell。第一行核对[正式题包](data/packs/practice.v2.json)和[发布清单](data/packs/practice.v2.manifest.json)，后两行分别为第 01 批的题面和答案。请先作答再运行最后一行。

```powershell
node .\tools\practice.mjs --check
node .\tools\practice.mjs --review 01
node .\tools\practice.mjs --answers 01
```

## 3.1　查阅正式词表

[60 词辨析表](docs/3.1-分级词表.md) 含 120 个核心义项，每档 20 个词。点击单词查词典，点击页码查大纲。在 `SenseLab` 目录打开 PowerShell，无需启动服务。

```powershell
node .\tools\check-catalog.mjs
node .\tools\check-catalog.mjs --batch 01
node .\tools\check-catalog.mjs --question Q101
```

详细用法见 [3.1 验收单](docs/3.1-验收单.md) 和 [数据规范](docs/3.1-数据规范.md)。上方命令使用开发样例，不单独计入正式交付量。第 4 阶段在 Windows 编写 SwiftUI 与 Xcode 工程，第 5 阶段起用 Mac 编译、联调和录屏。

## 第二阶段　看后端如何选题、记分和排复习

在 `SenseLab` 目录打开两个 PowerShell 窗口。本机验证版本为 Node.js 26.4.0。服务、回放和命令行测试只用 Node 内置模块。

**窗口一**　启动演示服务，保持运行。浏览器打开 [练习观察台](http://127.0.0.1:8787/demo)，等右上角显示「实时连接」。

```powershell
node .\server\src\main.mjs --demo
```

**窗口二**　逐行运行，每行之后看一次面板。脚本用第一阶段样例模拟三份作答，只通过 HTTP 与服务交互。

```powershell
node .\tools\replay.mjs --first
node .\tools\replay.mjs --delay 400
node .\tools\replay.mjs
node .\tools\replay.mjs --check
```

空库会依次出现 [首题分流](docs/preview/server-first.png) 和 [三人完整结果](docs/preview/server-complete.png)。第三条命令重发全部 8 次，新增应为 0。最后一条只读核对，应为 8 条、答对 7 题。按 `Ctrl+C` 停服务，重新启动会保留数据。需要从零开始、测试断线或提交错误数据时，请按 [第二阶段验收单](docs/第二阶段验收单.md) 用独立数据库。

默认仅本机可访问。`--demo` 使用 `server/var/demo.sqlite`，面板只展示 A、B、C。省略 `--demo` 时使用 `server/var/senselab.sqlite`，关闭面板及推送。两个模式都可用 `--db 路径` 指定文件，`--port 8788` 可更换端口，回放命令和浏览器地址要同步更改。

## 第一阶段　自己点一轮

双击 [词境-交互原型.html](词境-交互原型.html)，用 Edge 或 Chrome 打开即可。可以单独复制这个文件，不需要安装依赖或启动服务。若编辑器显示的是源码，请在资源管理器中打开同名文件。

1. 点「试一张样图」和「开始辨析」。在英文原句中点 `student`，选“兴趣”，提交。
2. 看橙色虚线与绿色实线分别标出了哪些词。点「换一句试试」，在 Q102 中选“兴趣”和 `music`。
3. 到 Q103 后选“利息”和 `savings`，提交后点「查看复习安排」。预期显示 2 / 3，明天复习。展开第一条即可回看错误的依据。
4. 从桌面右侧切到 B 或 C，或在窄屏首页点字母头像。三份记录只保留到本页刷新为止，切换档案不会丢失进度。使用「重置当前」可以只重做一份。

这个离线原型使用预置样图文字、人工标注和浏览器内存。它没有调用相册、OCR、模型、后端、语音或系统提醒。原型里的点击不会写入 SQLite。要看服务端记录，请使用上方回放命令和观察台。

## 交付与验收

| 找什么 | 在哪里 |
|---|---|
| 3.2 题包与复核 | [验收单](docs/3.2-验收单.md)　[人工抽查](docs/3.2-人工抽查.html)　[批次报告](docs/3.2-质量报告.md)　[候选和复核记录](data/batches/practice/) |
| 3.3 语料与隔离 | [验收单](docs/3.3-验收单.md)　[语料报告](docs/3.3-语料报告.md)　[发布清单](data/corpus/v1/manifest.json)　[查重和批次记录](data/corpus/v1/audit.json) |
| 3.4 模型与评估 | [验收单](docs/3.4-验收单.md)　[词义实验室](docs/3.4-词义实验室.html)　[评估报告](docs/3.4-模型评估报告.md)　[模型摘要](data/models/v1/freeze.json)　[Swift 对照](data/fixtures/3.4/swift-cases.v1.json)　[样图](data/samples/manifest.v1.json) |
| 3.5 多词后端 | [手动验收](docs/3.5-验收单.md)　[接口与选题规则](docs/3.5-接口与选题规则.md)　[HTTP 样例](data/fixtures/3.5/http.v2.json)　[Swift 回放](data/fixtures/3.5/paths.v2.json) |
| 人工复测步骤、判定标准、已执行测试 | [3.1 验收单](docs/3.1-验收单.md)　[第二阶段验收单](docs/第二阶段验收单.md)　[第一阶段验收单](docs/第一阶段验收单.md) |
| 正式词表、字段和计数规则 | [词表 JSON](data/catalog/words.v1.json)　[格式及配额](data/catalog/format.v1.json)　[数据规范](docs/3.1-数据规范.md) |
| 核心界面、交互细节、答题分支 | [产品与交互设计](docs/产品与交互设计.md) |
| 项目架构、数据边界、请求响应 | [架构与接口约定](docs/架构与接口约定.md) |
| 六句原始题包、三条完整作答序列 | [题包](data/packs/interest.v1.json)　[作答样例](data/fixtures/paths.v1.json)　[接口样例](data/fixtures/http.v1.json) |
| 六个阶段、课程要求和分批验收办法 | [项目计划书](../词境-项目计划书.md)　[第三阶段执行清单](docs/第三阶段执行清单.md) |

## 开发与验证

在 `SenseLab` 目录打开 PowerShell。使用本机已验证的 Node.js 26.4.0，下面的检查无需下载依赖。

```powershell
node .\tools\check-handoff.mjs --full
```

开发侧验收共 160 项，含第一阶段 19 项、第二阶段 22 项、3.1 新增 17 项、3.2 新增 18 项、3.3 新增 19 项、3.4 新增 24 项、3.5 新增 31 项和第四阶段 10 项。后端测试自动启动独立服务，使用内存或临时库，不会改动演示记录。仅在修改 `prototype/` 或原有 v1 题包之后，用下面的命令重建并复测原型。

```powershell
node .\tools\build-prototype.mjs
node --test --test-reporter=spec .\tests\phase1.test.mjs
```

另用 `node tools/check-handoff.mjs --browser` 运行 [原型测试](tests/browser.cjs)、[观察台测试](tests/dashboard.cjs)、[抽查页测试](tests/practice-sheet.cjs)、[模型实验室测试](tests/model-lab.cjs)、[多词观察台测试](tests/dashboard-v2.cjs)、[风格对比测试](tests/styles.cjs) 和 [青岚体验测试](tests/ios-preview.cjs)。这一步需要本地 Playwright 及浏览器。
