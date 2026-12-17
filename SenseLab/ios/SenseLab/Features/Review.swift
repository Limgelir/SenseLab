import SwiftUI
import Charts

private enum Metric: String, CaseIterable {
    case word = "单词难度", level = "题目难度", sense = "词义"
}
private struct Bucket: Identifiable {
    let id, label: String
    let rows: [SavedStep]
    var solo: [SavedStep] { rows.filter { !$0.request.hintUsed } }
    var correct: Int { solo.filter(\.expected.correct).count }
}

struct ReviewPage: View {
    @EnvironmentObject private var app: StudySession
    @State private var metric = Metric.word
    @State private var selected: String?
    private var groups: [Bucket] {
        let ids: [String]
        switch metric {
        case .word: ids = ["L1","L2","L3"]
        case .level: ids = Library.levels
        case .sense: ids = app.state.progress.keys.sorted()
        }
        return ids.map { id in
            let label = metric == .sense ? id.components(separatedBy:".")[0] + " · " + app.pack.label(id)
                : id + " " + levelName(id)
            return Bucket(id:id,label:label,rows:app.history(id))
        }
    }
    var body: some View {
        ScrollView {
            LazyVStack(alignment:.leading,spacing:17) {
                PageTitle("复习与进步","已练 \(app.practiced) 词　·　\(app.ready.count) 个词义待复习")
                if app.rows.isEmpty {
                    ContentUnavailableView("完成第一轮后可查看",systemImage:"book.closed",description:Text("从一张样图或词库中的一个词开始。"))
                    Button("去词库") { app.path.append(.library) }.buttonStyle(PineAction())
                } else {
                    summary
                    SectionTitle(title:"复习安排",note:"香港时间")
                    if app.due.isEmpty { Text("完成迁移题后会安排首次复习。").font(.subheadline).foregroundStyle(.secondary) }
                    ForEach(app.due) { item in
                        reviewItem(item)
                    }
                    breakdown
                    Button { app.path.append(.history("all")) } label: {
                        Label("查看全部作答记录",systemImage:"clock.arrow.circlepath")
                    }.frame(minHeight:44)
                }
            }.padding(20)
        }.bookPage()
    }
    private var summary: some View {
        let independent = app.rows.filter { !$0.request.hintUsed }
        let transfers = app.rows.filter(\.expected.firstTransfer)
        return VStack(spacing:12) {
            LabeledContent("无提示答对",value:"\(independent.filter(\.expected.correct).count) / \(independent.count)")
            LabeledContent("带提示练习",value:"\(app.rows.count - independent.count) 题")
            LabeledContent("首次迁移通过",value:"\(transfers.filter(\.expected.pass).count) / \(transfers.count)")
            Text("迁移通过要求在新句中独立选对词义并命中依据。").font(.caption).foregroundStyle(.secondary)
        }.monospacedDigit().panel()
    }
    private func reviewItem(_ item: Review) -> some View {
        let ready = app.ready.contains { $0.id == item.id }
        return VStack(alignment:.leading,spacing:10) {
            SectionTitle(title:item.wordId+" · "+app.pack.label(item.id),note:StudyClock.display(item.reviewAt))
            Text(item.reason).font(.subheadline)
            HStack {
                Button("作答记录") { app.path.append(.history(item.id)) }
                Spacer()
                if app.state.rounds[item.wordId] != nil {
                    Button("继续原轮") { app.begin(Selection(wordId:item.wordId)) }
                } else {
                    Button(ready ? "现在复习" : "提前练习") {
                        if ready { app.begin(Selection(targetSense:item.id)) }
                        else { app.begin(Selection(mode:"fixed",targetSense:item.id,questionLevel:item.questionLevel)) }
                    }
                }
            }.frame(minHeight:44).font(.subheadline.weight(.medium))
        }.panel()
    }
    private var breakdown: some View {
        let data = groups
        return VStack(alignment:.leading,spacing:14) {
            SectionTitle(title:"独立表现",note:"答对 / 作答")
            Picker("分组",selection:$metric) {
                ForEach(Metric.allCases,id:\.self) { Text($0.rawValue).tag($0) }
            }.pickerStyle(.segmented)
            Text("点柱子或下方的分组，回看原题。").font(.caption).foregroundStyle(.secondary)
            Chart(data) { b in
                BarMark(x:.value("作答",b.solo.count),y:.value("分组",b.label),height:.fixed(14))
                    .foregroundStyle(Color.mist).position(by:.value("位置","作答"))
                BarMark(x:.value("答对",b.correct),y:.value("分组",b.label),height:.fixed(8))
                    .foregroundStyle(Color.pine).position(by:.value("位置","答对"))
            }
            .chartLegend(.hidden)
            .chartYAxis { AxisMarks(position:.leading) }
            .chartYSelection(value:$selected)
            .frame(height:max(140,CGFloat(data.count)*47))
            .onChange(of:selected) { _, title in
                if let match = data.first(where: { $0.label == title }) {
                    selected = nil
                    app.path.append(.history(match.id))
                }
            }
            ForEach(data) { bucket in
                Button { app.path.append(.history(bucket.id)) } label: {
                    HStack {
                        Text(bucket.label)
                        Spacer()
                        Text("\(bucket.correct) / \(bucket.solo.count)").monospacedDigit()
                        Image(systemName:"chevron.right").font(.caption)
                    }.frame(minHeight:44).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        }.panel()
    }
}

struct HistoryPage: View {
    let filter: String
    @EnvironmentObject private var app: StudySession
    @State private var errorsOnly = false
    var body: some View {
        let all = app.history(filter)
        let list = all.filter { !errorsOnly || !$0.expected.correct }
        ScrollView {
            LazyVStack(alignment:.leading,spacing:14) {
                SectionTitle(title:filter == "all" ? "全部记录" : app.pack.labels[filter] ?? filter,note:"共 \(list.count) 条")
                Toggle("只看词义选错的题",isOn:$errorsOnly)
                if let recent = all.first(where: { !$0.request.hintUsed }) {
                    Text("最近一次独立作答 · \(recent.expected.correct ? "选对" : "选错")　\(StudyClock.display(recent.request.answeredAt))")
                        .font(.subheadline)
                }
                if list.isEmpty { Text(errorsOnly ? "没有选错词义的题。" : "尚未练习。").panel() }
                ForEach(list) { row in
                    if let q = app.question(row) { detail(row,q) }
                }
            }.padding(20)
        }.bookPage().navigationTitle("作答记录").navigationBarTitleDisplayMode(.inline)
    }
    private func detail(_ row: SavedStep, _ q: Question) -> some View {
        let card = row.expected.card
        let chosen = row.request.cueIndices.map { q.tokens[$0] }.joined(separator:"、")
        return VStack(alignment:.leading,spacing:10) {
            SectionTitle(title:"#\(row.request.sequence)　\(q.wordId)",
                         note:"\(card.wordLevel) / \(q.questionLevel) · \(row.request.hintUsed ? "带提示" : "无提示")")
            Text(q.sentence).font(.custom("Georgia",size:20,relativeTo:.body))
            Text("选择「\(app.pack.label(row.request.chosenSense))」　正确义「\(app.pack.label(q.correctSense))」")
                .foregroundStyle(row.expected.correct ? Color.pine : Color.bark)
            Text("所选 · "+(chosen.isEmpty ? "我说不准" : chosen))
            Text("参考 · "+q.cueWords.joined(separator:"、"))
            Text(q.explanation).font(.subheadline)
            Text("选题原因 · "+card.reason).font(.footnote).foregroundStyle(.secondary)
            if let at = row.expected.reviewAt { Text("当时安排 · "+StudyClock.display(at)).font(.footnote) }
            Button("再练这个词") { app.path.append(.word(q.wordId)) }.frame(minHeight:44)
        }.panel()
    }
}
