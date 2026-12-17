import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif

enum StudyError: LocalizedError {
    case invalid(String)
    case unavailable
    case locked
    case conflict(Int)
    case inconsistent
    var errorDescription: String? {
        switch self {
        case .invalid(let message): return message
        case .unavailable: return "当前条件下暂无可练的题目，试试专项训练。"
        case .locked: return "这个词还有一轮未做完，请先继续原来的练习。"
        case .conflict(let n): return "服务器已确认至第 \(n) 条。请核对档案和数据库，待同步记录已保留。"
        case .inconsistent: return "本地与服务器记录不一致。已暂停同步，请核对版本与档案。"
        }
    }
}

enum English {
    // Matches the byte-oriented [a-z]+/gi tokenizer used by both Node pipelines.
    static func tokens(_ sentence: String) -> [String] {
        sentence.utf8.split { !((65...90).contains($0) || (97...122).contains($0)) }
            .map { String(decoding: $0, as: UTF8.self) }
    }
    static func normalized(_ text: String) -> String {
        let trimmed = text.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "[.!?。！？]+$", with: "", options: .regularExpression)
        return trimmed.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }
}

struct Meaning: Codable, Identifiable {
    let id, pos, label, pattern: String
}

struct Word: Codable, Identifiable {
    let wordId, wordLevel, distinction, levelReason, exclude: String
    let senses: [Meaning]
    var id: String { wordId }
}

struct Question: Codable, Identifiable {
    let questionId, wordId, correctSense, questionLevel, sentence, purpose: String
    let translation, explanation, scene: String
    let schemaVersion, catalogVersion, targetIndex: Int
    let choiceIds, roles, cueWords: [String]
    let cueIndices: [Int]
    let hint: String?
    var id: String { questionId }
    var tokens: [String] { English.tokens(sentence) }
}

struct ReleaseInfo: Codable {
    let apiVersion, packVersion, catalogVersion, schemaVersion, words, senses, questions: Int
    let ruleVersion, modelVersion, packSha256, catalogSha256: String
    let legacyMap: [String:String]
}

struct Catalog: Decodable {
    let catalogVersion: Int
    let words: [Word]
}

struct ReleaseBytes: Codable {
    let manifest, catalog, practice: Data
}

struct Library {
    let info: ReleaseInfo
    let words: [Word]
    let byWord: [String:Word]
    let owner: [String:Word]
    let labels: [String:String]
    let byID: [String:Question]
    let pools: [String:[Question]]
    static let levels = ["Q1","Q2","Q3"]

    init(_ source: ReleaseBytes) throws {
        let decoder = JSONDecoder()
        let m = try decoder.decode(ReleaseInfo.self, from: source.manifest)
        guard m.apiVersion == 2, m.schemaVersion == 1, m.catalogVersion == 1, m.packVersion >= 2,
              m.ruleVersion == "1.0.0", m.modelVersion == "1.0.0", m.words == 60,
              m.senses == 120, m.questions == 1800 else { throw StudyError.invalid("请检查题包版本。") }
        #if canImport(CryptoKit)
        try Resources.verify(source.catalog, m.catalogSha256)
        try Resources.verify(source.practice, m.packSha256)
        #endif
        let catalog = try decoder.decode(Catalog.self, from: source.catalog)
        let rows = try decoder.decode([Question].self, from: source.practice)
        let words = catalog.words
        var index = [String:Word](), senses = [String:Word](), names = [String:String]()
        guard catalog.catalogVersion == m.catalogVersion, words.count == m.words, rows.count == m.questions,
              ["L1","L2","L3"].allSatisfy({ level in words.filter { $0.wordLevel == level }.count == 20 })
        else { throw StudyError.invalid("词表或题量不完整。") }
        for word in words {
            guard index[word.id] == nil, word.senses.count == 2 else { throw StudyError.invalid("词表重复或缺义项。") }
            index[word.id] = word
            for sense in word.senses {
                guard senses[sense.id] == nil else { throw StudyError.invalid("发现重复义项。") }
                senses[sense.id] = word
                names[sense.id] = sense.label
            }
        }
        var questions = [String:Question](), groups = [String:[Question]]()
        for q in rows {
            let tokens = q.tokens
            guard q.schemaVersion == 1, q.catalogVersion == m.catalogVersion, q.purpose == "practice",
                  questions[q.id] == nil, let word = index[q.wordId], senses[q.correctSense]?.id == word.id,
                  q.choiceIds.count == 2, Set(q.choiceIds) == Set(word.senses.map(\.id)),
                  tokens.indices.contains(q.targetIndex), tokens[q.targetIndex].lowercased() == q.wordId,
                  !q.cueIndices.isEmpty, q.cueIndices.count == Set(q.cueIndices).count,
                  q.cueIndices.allSatisfy({tokens.indices.contains($0) && $0 != q.targetIndex}),
                  q.cueIndices.map({tokens[$0].lowercased()}) == q.cueWords.map({$0.lowercased()}),
                  Self.levels.contains(q.questionLevel), q.roles.contains("start"), q.roles.contains("contrast"),
                  q.roles.contains("guided") == (q.hint?.isEmpty == false),
                  q.hint == nil || (!q.roles.contains("transfer") && !q.roles.contains("retry"))
            else { throw StudyError.invalid("标准题校验失败 \(q.id)") }
            questions[q.id] = q
            groups[q.correctSense + "/" + q.questionLevel, default: []].append(q)
        }
        guard groups.count == 360, groups.values.allSatisfy({ group in
            group.count == 5 && group.filter { $0.roles.contains("guided") }.count >= 2 &&
            group.filter { $0.roles.contains("transfer") && $0.roles.contains("retry") }.count >= 3
        }), m.legacyMap.count == 6, Set(m.legacyMap.values).count == 6,
            (101...106).allSatisfy({ questions[m.legacyMap["Q\($0)"] ?? ""]?.wordId == "interest" })
        else { throw StudyError.invalid("练习路径或旧题映射不完整。") }
        self.info = m
        self.words = words
        byWord = index
        owner = senses
        labels = names
        byID = questions
        pools = groups
    }

    func label(_ sense: String) -> String { labels[sense] ?? sense }

    func search(_ query: String, level: String?) -> [Word] {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return words.filter { w in
            (level == nil || w.wordLevel == level) &&
            (text.isEmpty || w.id.contains(text) || w.senses.contains { $0.label.contains(text) })
        }
    }

    func sampleID(builtIn: Bool, text: String, position: Int) -> String? {
        guard builtIn, let id = info.legacyMap["Q101"], let q = byID[id],
              q.targetIndex == position, English.normalized(text) == English.normalized(q.sentence)
        else { return nil }
        return id
    }
}

struct Shelf {
    private(set) var current: Library
    private var archives: [Int:Library]
    init(_ base: Library) {
        current = base
        archives = [base.info.packVersion:base]
    }
    func pack(_ version: Int) throws -> Library {
        guard let pack = archives[version] else { throw StudyError.invalid("缺少题包 v\(version)。") }
        return pack
    }
    mutating func install(_ next: Library) throws {
        guard next.info.packVersion > current.info.packVersion,
              next.info.catalogSha256 == current.info.catalogSha256,
              next.info.legacyMap == current.info.legacyMap else { throw StudyError.invalid("不可替换同版本或切换词表。") }
        for previous in archives.values {
            for q in next.byID.values {
                if let old = previous.byID[q.id], old.sentence != q.sentence || old.correctSense != q.correctSense {
                    throw StudyError.invalid("新题包复用了旧题号。")
                }
            }
        }
        archives[next.info.packVersion] = next
        current = next
    }
}

struct Resources {
    let shelf: Shelf
    let model: SenseModel
    let samples: [String:Data]
    #if canImport(CryptoKit)
    static func verify(_ bytes: Data, _ expected: String) throws {
        let actual = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        guard actual == expected else { throw StudyError.invalid("资源校验失败，请重新复制工程。") }
    }
    #endif
    static func load(at folder: URL) throws -> Self {
        func data(_ file: String) throws -> Data { try Data(contentsOf: folder.appendingPathComponent(file)) }
        let hashes = try JSONDecoder().decode([String:String].self, from: data("checksums.json"))
        func checked(_ file: String) throws -> Data {
            let bytes = try data(file)
            guard let hash = hashes[file], hash.count == 64 else { throw StudyError.invalid("没有资源摘要 \(file)") }
            #if canImport(CryptoKit)
            try verify(bytes, hash)
            #endif
            return bytes
        }
        let base = try Library(ReleaseBytes(manifest: checked("release.json"), catalog: checked("words.v1.json"),
                                            practice: checked("practice.v2.json")))
        let model = try SenseModel(parameters: checked("model.json"), settings: checked("settings.json"), library: base)
        var images = [String:Data]()
        for name in ["normal","low-contrast","blank"] { images[name] = try checked(name + ".png") }
        return Self(shelf: Shelf(base), model: model, samples: images)
    }
}
