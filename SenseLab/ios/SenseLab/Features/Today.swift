import SwiftUI

struct TodayPage: View {
    @EnvironmentObject private var app: StudySession
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:20) {
                HStack {
                    PageTitle("今日阅读","一词两义，慢慢读懂。")
                    Button { app.path.append(.sync) } label: {
                        Image(systemName:app.pending > 0 ? "icloud.and.arrow.up" : "slider.horizontal.3")
                            .frame(width:44,height:44).background(Color.sheet,in:Circle())
                    }.accessibilityLabel("同步与设置")
                }
                if app.pending > 0 {
                    Button("有 \(app.pending) 条待同步 · 查看详情") { app.path.append(.sync) }
                        .font(.subheadline).foregroundStyle(Color.bark)
                }
                hero
                if !app.rows.isEmpty, let card = app.preview() {
                    Label(suggestion(card),systemImage:"lightbulb")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                ViewThatFits(in:.horizontal) {
                    HStack(spacing:12) { library; reader }
                    VStack { library; reader }
                }
                if !app.state.rounds.isEmpty {
                    SectionTitle(title:"接着练",note:"保留原来的题档")
                    ForEach(app.state.rounds.values.sorted { $0.updated > $1.updated },id:\.card.roundId) { row in
                        Button { app.begin(Selection(wordId:row.card.wordId)) } label: {
                            WordLine(word:row.card.wordId,title:roleName(row.card.role),
                                     note:levelName(row.card.questionLevel)+"题 · "+row.card.wordLevel)
                        }.buttonStyle(.plain)
                    }
                }
                Button { app.page = 2 } label: {
                    SectionTitle(title:"待复习",note:"\(app.ready.count) 个词义  ›")
                }
                if app.ready.isEmpty {
                    Text(app.due.isEmpty ? "完成第一轮后，可在这里查看复习安排。" : "今天的复习已经完成。去「复习」查看下次安排。")
                        .font(.subheadline).foregroundStyle(.secondary).panel()
                }
                ForEach(app.ready.prefix(3)) { row in
                    Button { app.begin(Selection(targetSense:row.id)) } label: {
                        WordLine(word:row.wordId,title:app.pack.label(row.id),note:row.reason)
                    }.buttonStyle(.plain)
                }
                Button { app.path.append(.history("all")) } label: {
                    Label("查看作答记录",systemImage:"clock.arrow.circlepath").font(.footnote)
                }
            }.padding(20)
        }.bookPage()
    }

    private func suggestion(_ card: Card) -> String {
        switch card.role {
        case "contrast": return "上次混淆了两个意思，先读一句对照。"
        case "guided": return "上次选对了词义，再找一找判断依据。"
        case "transfer": return "换个句子，看看自己能否独立判断。"
        case "retry": return "复习时间到了，试着独立答一题。"
        default: return card.reason.components(separatedBy:" · ").last ?? "试试一个新词。"
        }
    }
    private var hero: some View {
        let next = app.preview()
        let first = app.rows.isEmpty
        let word = first ? "interest" : (next?.wordId ?? "Review")
        let action = first ? "试一张样图" : next == nil ? "查看复习" : app.newest == nil ? "开始练习" : "继续练习"
        return VStack(alignment:.leading,spacing:8) {
            Text(first ? "今日一词　/　01" : app.newest == nil ? "今日推荐" : "上次练习")
                .font(.caption.weight(.semibold)).tracking(1.5)
            Text(verbatim:word).font(.custom("Georgia-Bold",size:41,relativeTo:.largeTitle))
                .lineLimit(1).minimumScaleFactor(0.5)
            if let c = next, !first {
                Text(levelName(c.wordLevel)+"词　·　"+levelName(c.questionLevel)+"题").font(.subheadline.bold())
            } else {
                Text(first ? "从一句英文开始" : "暂时没有到期的练习").font(.subheadline)
            }
            Spacer(minLength:27)
            Button {
                if first { app.path.append(.reader) }
                else if next != nil { app.begin() }
                else { app.page = 2 }
            } label: { HStack { Text(action); Image(systemName:"arrow.right") } }
            .buttonStyle(PineAction(wide:false))
        }
        .foregroundStyle(Color(red:0.07,green:0.24,blue:0.19))
        .frame(maxWidth:.infinity,minHeight:177,alignment:.leading).padding(19)
        .background {
            Landscape().overlay(LinearGradient(colors:[Color.white.opacity(size.isAccessibilitySize ? 0.75 : 0.36),.clear],
                                                 startPoint:.leading,endPoint:.trailing))
        }.clipShape(RoundedRectangle(cornerRadius:18))
    }

    private var library: some View {
        Button { app.path.append(.library) } label: {
            HomeTile(symbol:"book",text:"分级词库",info:"已练 \(app.practiced) / 60 词",color:.pine)
        }.buttonStyle(.plain)
    }
    private var reader: some View {
        Button { app.page = 1 } label: {
            HomeTile(symbol:"text.viewfinder",text:"读图练习",info:"导入英文例句",color:.bark)
        }.buttonStyle(.plain)
    }
}

struct HomeTile: View {
    let symbol, text, info: String
    let color: Color
    var body: some View {
        VStack(alignment:.leading,spacing:6) {
            HStack { Image(systemName:symbol).font(.title2).foregroundStyle(color); Spacer(); Image(systemName:"chevron.right").font(.caption) }
            Text(text).font(.headline)
            Text(info).font(.caption).foregroundStyle(.secondary)
        }.panel(14).contentShape(Rectangle())
    }
}

struct WordLine: View {
    let word,title,note: String
    var body: some View {
        HStack(spacing:12) {
            Text(String(word.prefix(1)).uppercased()).font(.system(.title3,design:.serif,weight:.bold))
                .foregroundStyle(Color.pine).frame(width:42,height:42).background(Color.mist,in:RoundedRectangle(cornerRadius:12))
            VStack(alignment:.leading,spacing:4) {
                Text(verbatim:word).font(.custom("Georgia-Bold",size:19,relativeTo:.headline)) + Text("  \(title)").font(.subheadline)
                Text(note).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer(minLength:2)
            Image(systemName:"chevron.right").font(.caption)
        }.frame(minHeight:48).contentShape(Rectangle())
    }
}

struct SyncPage: View {
    @EnvironmentObject private var app: StudySession
    var body: some View {
        Form {
            Section("课堂演示 · MIX") {
                Toggle("与本机服务同步",isOn:$app.online)
                LabeledContent("已确认",value:"\(app.acknowledged) / \(app.rows.count)")
                Text(app.status).font(.subheadline)
                Button(app.syncing ? "正在同步…" : "立即重试") { app.retry() }
                    .disabled(!app.online || app.syncing)
            }
            Section("题库与模型") {
                LabeledContent("正式题库",value:"v\(app.pack.info.packVersion) · 1,800 题")
                LabeledContent("本地模型",value:app.pack.info.modelVersion)
                LabeledContent("选题规则",value:app.pack.info.ruleVersion)
            }
            Section("数据说明") {
                Text("标准练习的题号、选择、依据和时间会同步到 127.0.0.1:8787。开启演示服务后，MIX 档案会显示在电脑观察台。个人原图和校对文本不上传、不计分。")
                Text("没有网络也可以继续练习。重新打开、返回前台或手动重试时会按顺序补交。")
            }.font(.footnote)
        }.navigationTitle("同步与设置")
    }
}
