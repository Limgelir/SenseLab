import SwiftUI

private struct CueWord: View {
    let title: String
    let target, mine, reference: Bool
    var body: some View {
        Text(verbatim:title)
            .font(.custom(target ? "Georgia-Bold" : "Georgia",size:23,relativeTo:.title3))
            .foregroundStyle(target ? Color.white : Color.ink)
            .padding(.horizontal,target ? 5 : 2).padding(.vertical,3)
            .background(target ? Color.navyWord : reference ? Color.mist : Color.clear,
                        in:RoundedRectangle(cornerRadius:6))
            .overlay(alignment:.bottom) {
                VStack(spacing:1) {
                    if mine {
                        Line().stroke(Color.bark,style:StrokeStyle(lineWidth:2,dash:[4,3])).frame(height:2)
                    }
                    if reference { Rectangle().fill(Color.pine).frame(height:2) }
                }.offset(y:4)
            }
            .overlay(alignment:.topTrailing) {
                if mine && reference { Image(systemName:"checkmark.circle.fill").font(.caption).foregroundStyle(Color.pine).offset(x:5,y:-8) }
            }
            .frame(minWidth:30,minHeight:44).contentShape(Rectangle())
    }
}
private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to:CGPoint(x:0,y:rect.midY))
        p.addLine(to:CGPoint(x:rect.maxX,y:rect.midY))
        return p
    }
}

struct PracticePage: View {
    let ex: Exercise
    @EnvironmentObject private var app: StudySession
    @StateObject private var speech = Speech()
    @State private var choice: String?
    @State private var cues = [Int]()
    @State private var unsure = false
    @State private var modelLayer = false
    @State private var limit = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var q: Question { ex.question }
    private var result: Grade? { app.result?.expected }
    private var advice: Prediction? { result == nil ? nil : app.resources.model.approved(for:q) }
    private var ready: Bool { choice != nil && (unsure || !cues.isEmpty) }

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:17) {
                VStack(alignment:.leading,spacing:7) {
                    SectionTitle(title:levelName(ex.card.wordLevel)+"词 · "+levelName(q.questionLevel)+"题",note:ex.card.wordLevel+" / "+q.questionLevel)
                    if let text = ex.card.notice { Text(text).font(.caption).foregroundStyle(Color.bark) }
                    if ex.card.hintUsed, let hint = q.hint { Label(hint,systemImage:"lightbulb").font(.subheadline) }
                    sentence
                    SpeechControls(speech:speech,sentence:q.sentence)
                    if result != nil {
                        Text(modelLayer ? "虚线为你的依据，实线为模型线索" : "虚线为你的依据，实线为题库依据")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }.panel()
                if let grade = result { feedback(grade) }
                else { input }
            }.padding(19)
        }
        .safeAreaInset(edge:.bottom) { footer.padding(.horizontal,19).padding(.vertical,10).background(.ultraThinMaterial) }
        .bookPage().navigationTitle(roleName(ex.card.role)).navigationBarTitleDisplayMode(.inline)
        .onDisappear { speech.stop() }
    }

    private var sentence: some View {
        let display = q.sentence.matches(of: #/[A-Za-z]+[^A-Za-z\s]*/#).map { String($0.output) }
        let reference = result == nil ? [] : modelLayer ? (advice?.cues.map(\.index) ?? []) : q.cueIndices
        return WordFlow(gap:5,lineGap:4) {
            ForEach(display.indices,id:\.self) { i in
                let target = i == q.targetIndex
                let selected = cues.contains(i)
                let marked = reference.contains(i)
                Button { toggle(i) } label: {
                    CueWord(title:display[i],target:target,mine:selected,reference:marked)
                }.buttonStyle(.plain).disabled(target || result != nil)
                 .accessibilityLabel("\(display[i])，第 \(i+1) 个词")
                 .accessibilityValue(target ? "目标词" : (selected ? "已选" : "未选") + (marked ? "，支持线索" : ""))
            }
        }
    }
    private func toggle(_ index: Int) {
        guard result == nil, index != q.targetIndex else { return }
        limit = false
        if cues.contains(index) { cues.removeAll { $0 == index } }
        else if cues.count < 2 { cues.append(index); unsure = false }
        else { limit = true }
    }

    private var input: some View {
        VStack(alignment:.leading,spacing:14) {
            Text("这里的 \(q.wordId) 是什么意思？").font(.headline)
            HStack(alignment:.top,spacing:10) {
                ForEach(ex.choices,id:\.self) { id in
                    Button { choice = id } label: {
                        HStack {
                            if choice == id { Image(systemName:"checkmark.circle.fill") }
                            Text(app.pack.label(id)).fontWeight(.semibold)
                        }.frame(maxWidth:.infinity,minHeight:52)
                            .background(choice == id ? Color.mist : Color.sheet,in:RoundedRectangle(cornerRadius:13))
                            .overlay(RoundedRectangle(cornerRadius:13).stroke(choice == id ? Color.pine : Color.hairline,lineWidth:2))
                    }.buttonStyle(.plain).accessibilityValue(choice == id ? "已选" : "未选")
                }
            }
            SectionTitle(title:"哪些词帮你做了判断？",note:"\(cues.count) / 2")
            Text("点上面英文原句中的 1～2 个词，再点一次可撤销。").font(.subheadline).foregroundStyle(.secondary)
            WordFlow {
                ForEach(cues,id:\.self) { i in
                    Button { toggle(i) } label: {
                        Label(q.tokens[i],systemImage:"xmark.circle").padding(9).background(Color.mist,in:Capsule())
                    }.accessibilityLabel("撤销 \(q.tokens[i])")
                }
                Button {
                    unsure.toggle()
                    if unsure { cues.removeAll() }
                    limit = false
                } label: {
                    Label("我说不准",systemImage:unsure ? "checkmark.circle.fill" : "circle")
                        .padding(10).background(unsure ? Color.mist : Color.clear,in:Capsule())
                }
            }
            if limit { Text("最多选两个依据。先点一个已选词取消。").font(.footnote).foregroundStyle(Color.bark) }
        }
    }

    @ViewBuilder private func feedback(_ grade: Grade) -> some View {
        let user = app.result?.request.chosenSense ?? ""
        let reference = q.cueWords.joined(separator:"、")
        let selected = cues.map { q.tokens[$0] }.joined(separator:"、")
        VStack(alignment:.leading,spacing:11) {
            Label(grade.correct ? "词义判断正确" : "这里是「\(app.pack.label(q.correctSense))」",
                  systemImage:grade.correct ? "checkmark.circle.fill" : "arrow.triangle.swap")
                .font(.title3.bold()).foregroundStyle(grade.correct ? Color.pine : Color.bark)
            Text("你的选择 · \(app.pack.label(user))　\(grade.card.hintUsed ? "带提示" : "无提示")").font(.subheadline)
            Text(q.translation).font(.subheadline)
            Divider()
            if advice != nil {
                Picker("线索来源",selection:$modelLayer) {
                    Text("我的依据与参考").tag(false)
                    Text("模型线索").tag(true)
                }.pickerStyle(.segmented)
            }
            Text("我的依据 · "+(selected.isEmpty ? "我说不准" : selected))
            if modelLayer, let advice {
                Text("模型线索 · "+advice.cues.map(\.word).joined(separator:"、"))
                Text("统计模型提供的语境提示不参与评分。").font(.caption)
            } else {
                Text("题库依据 · "+reference)
                if grade.correct && !grade.cueMatched { Text("词义仍然得分。再看一下支持这个意思的词。").foregroundStyle(Color.bark) }
                Text("题库讲解").font(.caption.bold()).foregroundStyle(Color.pine)
                Text(q.explanation)
            }
            if let next = grade.next {
                Text(next.reason).font(.subheadline.bold())
            } else if let at = grade.reviewAt {
                Text(grade.pass ? "换句独立通过" : "这个词义今天再练一次").font(.headline)
                Text("下次复习 · \(StudyClock.display(at))（香港）").font(.subheadline)
                Text("当前有 \(app.pending) 条待同步").font(.caption).foregroundStyle(.secondary)
            }
        }.panel().transition(reduceMotion ? .identity : .opacity)
        if grade.card.role == "contrast", let start = app.rows.first(where:{ $0.expected.card.roundId == grade.card.roundId }),
           let original = app.question(start) {
            VStack(alignment:.leading,spacing:9) {
                SectionTitle(title:"回听最初的句子")
                Text(original.sentence).font(.custom("Georgia",size:19,relativeTo:.body))
                SpeechControls(speech:speech,sentence:original.sentence)
            }.panel()
        }
    }
    @ViewBuilder private var footer: some View {
        if let grade = result {
            Button {
                speech.stop()
                if grade.next == nil { app.home(2) }
                else { app.begin(Selection(wordId:ex.card.wordId)) }
            } label: { Label(grade.next == nil ? "查看复习安排" : "换一句试试",systemImage:"arrow.right") }.buttonStyle(PineAction())
        } else {
            VStack(spacing:7) {
                if !ready { Text(choice == nil ? "请先选一个词义" : "还需点选英文依据，或选「我说不准」").font(.footnote) }
                Button("确认判断") {
                    if ready, let choice {
                        withAnimation(reduceMotion ? nil : .easeOut(duration:0.18)) {
                            app.submit(ex,choice:choice,cues:cues)
                        }
                    }
                }.buttonStyle(PineAction()).disabled(!ready)
            }
        }
    }
}
