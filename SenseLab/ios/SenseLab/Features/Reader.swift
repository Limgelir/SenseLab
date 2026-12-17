import SwiftUI
import PhotosUI

@MainActor final class ReadingDraft: ObservableObject {
    @Published private(set) var result: ScanResult?
    @Published private(set) var enhanced = false
    @Published private(set) var busy = false
    @Published private(set) var source: String?
    @Published private(set) var active: UUID?
    @Published var text = ""
    @Published var info = ""
    @Published var index: Int?
    @Published var prediction: Prediction?
    private var original: Data?
    private var ticket = UUID()
    private var work: Task<Void,Never>?

    func reset() {
        ticket = UUID()
        work?.cancel()
        work = nil
        original = nil
        source = nil
        result = nil
        active = nil
        text = ""
        prediction = nil
        index = nil
        enhanced = false
        busy = false
        info = ""
    }
    func load(_ item: PhotosPickerItem) {
        reset()
        busy = true
        let key = ticket
        work = Task {
            do {
                guard let bytes = try await item.loadTransferable(type:Data.self) else {
                    throw StudyError.invalid("未取到图像。")
                }
                guard key == ticket else { return }
                scan(bytes,name:"photo",enhance:false)
            } catch {
                if key == ticket { info = "图片加载失败，请重选或粘贴英文。"; busy = false }
            }
        }
    }
    func scan(_ bytes: Data, name: String, enhance: Bool) {
        reset()
        original = bytes
        source = name
        enhanced = enhance
        busy = true
        let key = ticket
        work = Task {
            do {
                let scan = try await ImageReader.recognize(bytes,enhanced:enhance)
                guard key == ticket else { return }
                result = scan
                if let first = scan.lines.first { select(first) }
                else { info = "没有找到英文文本。换一张图片，或在下方粘贴英文。" }
            } catch {
                if key == ticket { info = "无法识别这张图片。可换图或手动输入英文。" }
            }
            if key == ticket { busy = false }
        }
    }
    func changeMode(_ mode: Bool) {
        if let original, let source, mode != enhanced { scan(original,name:source,enhance:mode) }
    }
    func select(_ line: ReadingLine) {
        edit(line.text)
        active = line.id
    }
    func edit(_ newText: String) {
        active = nil
        index = nil
        prediction = nil
        text = String(newText.prefix(2000))
    }
}

struct ReaderPage: View {
    var initialSample = false
    @EnvironmentObject private var app: StudySession
    @StateObject private var draft = ReadingDraft()
    @StateObject private var voice = Speech()
    @State private var photo: PhotosPickerItem?
    @FocusState private var editing: Bool
    private var tokens: [String] { English.tokens(draft.text) }
    private var known: [Int] {
        let pieces = tokens
        return pieces.indices.filter { app.pack.byWord[pieces[$0].lowercased()] != nil }
    }
    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:17) {
                if !initialSample { PageTitle("读图练习","选一行英文，再点出想辨析的词。") }
                VStack(alignment:.leading,spacing:11) {
                    PhotosPicker(selection:$photo,matching:.images) {
                        Label("从相册选择图片",systemImage:"photo.on.rectangle").frame(maxWidth:.infinity)
                    }.buttonStyle(PineAction())
                    WordFlow {
                        ForEach(["normal","low-contrast","blank"],id:\.self) { name in
                            Button(name == "normal" ? "标准样图" : name == "blank" ? "空白图" : "浅色样图") { sample(name) }
                                .padding(.horizontal,10).frame(minHeight:44)
                                .background(draft.source == name ? Color.mist : Color.paper,in:Capsule()).font(.subheadline)
                        }
                    }
                    Text("图片与自选句只在设备上处理，离开本页即释放。").font(.caption).foregroundStyle(.secondary)
                }.panel()
                if draft.busy { ProgressView("正在识别英文…") }
                if let result = draft.result { preview(result) }
                if !draft.info.isEmpty { Text(draft.info).font(.subheadline).foregroundStyle(Color.bark) }
                if !draft.busy { editor }
                if let i = draft.index, tokens.indices.contains(i) { analysis(i) }
            }.padding(19)
        }
        .bookPage().scrollDismissesKeyboard(.interactively)
        .onAppear { if initialSample { sample("normal") } }
        .onChange(of:photo) { _, value in
            if let value { voice.stop(); draft.load(value); photo = nil }
        }
        .onDisappear { voice.stop(); draft.reset(); photo = nil }
    }

    private func sample(_ name: String) {
        voice.stop()
        editing = false
        if let bytes = app.resources.samples[name] { draft.scan(bytes,name:name,enhance:false) }
    }
    private func preview(_ result: ScanResult) -> some View {
        VStack(alignment:.leading,spacing:12) {
            Picker("处理模式",selection:Binding(get:{draft.enhanced},set:{ voice.stop(); draft.changeMode($0) })) {
                Text("原图").tag(false)
                Text("灰度增强").tag(true)
            }.pickerStyle(.segmented)
            GeometryReader { proxy in
                ZStack(alignment:.topLeading) {
                    Image(uiImage:result.image).resizable().scaledToFit()
                        .frame(width:proxy.size.width,height:proxy.size.height)
                    if let line = result.lines.first(where:{ $0.id == draft.active }) {
                        let rect = line.frame(image:result.image.size,in:proxy.size)
                        Rectangle().strokeBorder(Color.deepPine,lineWidth:2)
                            .frame(width:rect.width,height:rect.height).offset(x:rect.minX,y:rect.minY)
                    }
                }
            }.frame(height:160).background(Color.mist,in:RoundedRectangle(cornerRadius:10))
            if !result.lines.isEmpty {
                Text("识别到 \(result.lines.count) 行 · 点选后校对").font(.caption)
                ForEach(result.lines) { line in
                    Button {
                        voice.stop()
                        draft.select(line)
                    } label: {
                        HStack {
                            Image(systemName:line.id == draft.active ? "checkmark.circle.fill" : "circle")
                            VStack(alignment:.leading,spacing:3) {
                                Text(line.text).multilineTextAlignment(.leading)
                                if let score = line.confidence {
                                    Text("文字识别置信度 \(Int((score * 100).rounded()))%")
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }.frame(minHeight:44)
                    }
                }
                if result.lines.count > 1 {
                    Button("合并各行后校对") {
                        voice.stop()
                        draft.edit(result.lines.map(\.text).joined(separator:" "))
                    }
                }
            }
        }.panel()
    }

    private var editor: some View {
        VStack(alignment:.leading,spacing:10) {
            HStack {
                Text("校对或粘贴一句英文").font(.headline)
                Spacer()
                Button("清空") { voice.stop(); draft.reset() }
            }
            TextField("在这里输入英文…",text:Binding(get:{ draft.text },set:{ voice.stop(); draft.edit($0) }),axis:.vertical)
                .lineLimit(2...7).autocorrectionDisabled().focused($editing)
                .font(.custom("Georgia",size:19,relativeTo:.body)).padding(12).background(Color.paper,in:RoundedRectangle(cornerRadius:10))
            if !draft.text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
                if known.isEmpty { Text("没有找到词库中的原形词，可直接试试标准样图。").font(.subheadline) }
                else {
                    Text("确认整句后，选择目标词。").font(.subheadline)
                    WordFlow {
                        ForEach(known,id:\.self) { i in
                            Button {
                                draft.index = i
                                draft.prediction = nil
                                editing = false
                            } label: {
                                Text(tokens[i]).font(.custom("Georgia-Bold",size:18,relativeTo:.body))
                                    .padding(.horizontal,12).frame(minHeight:44)
                                    .foregroundStyle(draft.index == i ? Color.white : Color.ink)
                                    .background(draft.index == i ? Color.navyWord : Color.mist,in:RoundedRectangle(cornerRadius:10))
                            }.accessibilityLabel("\(tokens[i])，第 \(i+1) 个词")
                        }
                    }
                }
            }
        }.panel()
    }

    @ViewBuilder private func analysis(_ i: Int) -> some View {
        let key = tokens[i].lowercased()
        let builtIn = draft.source == "normal" || draft.source == "low-contrast"
        if let id = app.pack.sampleID(builtIn:builtIn,text:draft.text,position:i) {
            Button("确认校对，开始正式练习") { app.beginSample(id) }.buttonStyle(PineAction())
        } else if let word = app.pack.byWord[key] {
            VStack(alignment:.leading,spacing:10) {
                SectionTitle(title:"自由辨析",note:"不计分")
                if let result = draft.prediction {
                    if let sense = result.sense {
                        Text("模型建议 · "+app.pack.label(sense)).font(.title3.bold())
                        Text("支持词 · "+result.cues.map(\.word).joined(separator:"、"))
                    } else {
                        Text(result.explanation)
                        ForEach(word.senses) { s in Text(s.pattern+" · "+s.label).font(.subheadline) }
                    }
                    SpeechControls(speech:voice,sentence:draft.text)
                } else {
                    Button("查看本地模型建议") {
                        draft.prediction = app.resources.model.predict(draft.text,word:key)
                    }.buttonStyle(PineAction())
                }
                Button("打开 \(key) 的标准练习") { app.path.append(.word(key)) }
            }.panel()
        }
    }
}
