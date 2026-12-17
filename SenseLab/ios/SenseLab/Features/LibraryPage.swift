import SwiftUI

struct LibraryPage: View {
    @EnvironmentObject private var app: StudySession
    @State private var search = ""
    @State private var level = ""
    @State private var difficulty = ""
    var body: some View {
        let words = app.pack.search(search,level:level.isEmpty ? nil : level)
        ScrollView {
            LazyVStack(alignment:.leading,spacing:16) {
                Picker("单词难度",selection:$level) {
                    Text("全部").tag("")
                    ForEach(["L1","L2","L3"],id:\.self) { Text(levelName($0)).tag($0) }
                }.pickerStyle(.segmented)
                if search.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
                    VStack(alignment:.leading,spacing:12) {
                        SectionTitle(title:"按题目难度练习",note:"\(words.count) 词")
                        DifficultyPicker(value:$difficulty)
                        Button {
                            app.begin(Selection(mode:difficulty.isEmpty ? "smart" : "fixed",
                                wordLevel:level.isEmpty ? nil : level,questionLevel:difficulty.isEmpty ? nil : difficulty))
                        } label: { Label("从当前词档选题",systemImage:"shuffle") }.buttonStyle(PineAction())
                    }.panel()
                }
                if words.isEmpty {
                    ContentUnavailableView("没有匹配的词",systemImage:"magnifyingglass",description:Text("试试其他单词、中文释义或切换难度。"))
                }
                ForEach(words) { w in
                    Button { app.path.append(.word(w.id,difficulty:difficulty)) } label: {
                        WordLine(word:w.id,title:w.wordLevel,note:w.senses.map(\.label).joined(separator:"  /  "))
                    }.buttonStyle(.plain)
                    Divider()
                }
            }.padding(20)
        }
        .bookPage().navigationTitle("分级词库")
        .searchable(text:$search,prompt:"搜索单词或中文释义")
    }
}

struct DifficultyPicker: View {
    @Binding var value: String
    var body: some View {
        Picker("题目难度",selection:$value) {
            Text("智能").tag("")
            ForEach(Library.levels,id:\.self) { Text(levelName($0)).tag($0) }
        }.pickerStyle(.segmented)
    }
}

struct WordPage: View {
    let id: String
    @EnvironmentObject private var app: StudySession
    @State private var difficulty = ""
    @State private var focus = ""
    init(id: String, difficulty: String) {
        self.id = id
        _difficulty = State(initialValue:difficulty)
    }
    var body: some View {
        ScrollView {
            if let w = app.pack.byWord[id] {
                VStack(alignment:.leading,spacing:18) {
                    PageTitle(id, "\(w.wordLevel) · \(levelName(w.wordLevel))词")
                    Text(w.distinction)
                    ForEach(w.senses) { sense in
                        VStack(alignment:.leading,spacing:9) {
                            SectionTitle(title:sense.label,note:sense.pos + ".")
                            Text(sense.pattern).font(.custom("Georgia",size:20,relativeTo:.body))
                            Button { app.path.append(.history(sense.id)) } label: {
                                let n = app.history(sense.id).count
                                Text(n == 0 ? "尚未练习" : "查看 \(n) 条作答  ›").font(.subheadline)
                            }
                        }.panel()
                    }
                    if let unfinished = app.state.rounds[id] {
                        Text("上次的\(levelName(unfinished.card.questionLevel))题还未完成。")
                        Button("继续这一轮") { app.begin(Selection(wordId:id)) }.buttonStyle(PineAction())
                    } else {
                        Picker("训练目标",selection:$focus) {
                            Text("两义均可").tag("")
                            ForEach(w.senses) { Text($0.label).tag($0.id) }
                        }.pickerStyle(.segmented)
                        DifficultyPicker(value:$difficulty)
                        Text(difficulty.isEmpty ? "根据无提示作答调节题档。未到期时可改用固定题档。" : "专项训练本轮保持选定题档。")
                            .font(.footnote).foregroundStyle(.secondary)
                        Button("开始练习") {
                            app.begin(Selection(mode:difficulty.isEmpty ? "smart" : "fixed",wordId:id,
                                    targetSense:focus.isEmpty ? nil : focus,questionLevel:difficulty.isEmpty ? nil : difficulty))
                        }.buttonStyle(PineAction())
                    }
                    Text("分档依据 · " + w.levelReason).font(.footnote)
                    Text("暂未覆盖 · " + w.exclude).font(.footnote).foregroundStyle(.secondary)
                }.padding(20)
            }
        }.bookPage().navigationTitle("单词详情").navigationBarTitleDisplayMode(.inline)
    }
}
