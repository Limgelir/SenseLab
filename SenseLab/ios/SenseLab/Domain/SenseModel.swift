import Foundation

struct Prediction: Decodable {
    struct Clue: Decodable {
        let index: Int
        let word: String
        let delta: Double
    }
    let status: String
    let reason, sense: String?
    let cues: [Clue]
    let scores: [Double]?
    let gap, floor: Double?
    var explanation: String {
        switch reason {
        case "missing-target": return "句子中没有找到这个词。"
        case "ambiguous-target": return "句子里有多个同形词，请拆成短句再试。"
        case "outside-senses": return "可能涉及第三种用法，超出当前两义范围。"
        case "unsupported": return "当前词库还未收录这个词。"
        default: return "这句话的线索还不够，试试补充上下文。"
        }
    }
}

struct SenseModel {
    private struct Parameters: Decodable {
        struct Entry: Decodable {
            let senses: [String]
            let logPrior: [Double]
            let weights: [String:[Double]]
        }
        let version, algorithm: String
        let words: [String:Entry]
    }
    private struct Config: Decodable {
        struct Thresholds: Decodable { let margin, structure: Double }
        let version: String
        let radius: Int
        let stopWords, structureWords: Set<String>
        let outOfScope: [String:[String]]
        let thresholds: Thresholds
        let practiceHints: [String:Bool]
    }
    private let parameters: Parameters
    private let config: Config

    init(parameters: Data, settings: Data, library: Library) throws {
        let decoder = JSONDecoder()
        self.parameters = try decoder.decode(Parameters.self, from: parameters)
        config = try decoder.decode(Config.self, from: settings)
        guard self.parameters.algorithm == "multinomial-naive-bayes",
              self.parameters.version == library.info.modelVersion, config.version == self.parameters.version,
              self.parameters.words.count == library.words.count else { throw StudyError.invalid("模型版本不匹配。") }
        for word in library.words {
            guard let entry = self.parameters.words[word.id], entry.senses == word.senses.map(\.id),
                  entry.logPrior.count == 2, entry.weights.values.allSatisfy({ $0.count == 2 }),
                  config.outOfScope[word.id] != nil, config.practiceHints[word.id] != nil
            else { throw StudyError.invalid("模型参数不完整 \(word.id)") }
        }
    }

    func approved(for q: Question) -> Prediction? {
        let result = predict(q.sentence, word: q.wordId)
        return config.practiceHints[q.wordId] == true && result.sense == q.correctSense ? result : nil
    }

    func predict(_ sentence: String, word: String) -> Prediction {
        func round12(_ x: Double) -> Double { (x * 1e12 + 0.5).rounded(.down) / 1e12 }
        func abstain(_ why: String, _ scores: [Double]? = nil, _ gap: Double? = nil, _ floor: Double? = nil) -> Prediction {
            Prediction(status: "abstain", reason: why, sense: nil, cues: [], scores: scores, gap: gap, floor: floor)
        }
        let id = word.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let entry = parameters.words[id] else { return abstain("unsupported") }
        let surface = English.tokens(sentence)
        let pieces = surface.map { $0.lowercased() }
        guard let target = pieces.firstIndex(of: id) else { return abstain("missing-target") }
        guard pieces.lastIndex(of: id) == target else { return abstain("ambiguous-target") }
        let joined = " " + pieces.joined(separator: " ") + " "
        if config.outOfScope[id]?.contains(where: { joined.contains(" " + $0 + " ") }) == true {
            return abstain("outside-senses")
        }
        let active = pieces.indices.filter { $0 != target && !config.stopWords.contains(pieces[$0]) }
        guard active.contains(where: { !config.structureWords.contains(pieces[$0]) }) else { return abstain("no-context") }
        var scores = entry.logPrior
        var matches = [Prediction.Clue]()
        for index in active {
            let token = pieces[index], distance = index - target
            var keys = [token]
            if abs(distance) <= config.radius { keys.append("\(distance)|\(token)") }
            let weights = keys.compactMap { entry.weights[$0] }
            guard !weights.isEmpty else { continue }
            var delta = 0.0
            for pair in weights {
                scores[0] += pair[0]
                scores[1] += pair[1]
                delta += pair[0] - pair[1]
            }
            matches.append(.init(index: index, word: surface[index], delta: round12(delta)))
        }
        let gap = round12(scores[0] - scores[1])
        scores = scores.map(round12)
        guard !matches.isEmpty else { return abstain("no-match", scores, gap) }
        let support = matches.filter { $0.delta * gap > 0 }.sorted {
            abs($0.delta) == abs($1.delta) ? $0.index < $1.index : abs($0.delta) > abs($1.delta)
        }
        let hasContext = support.contains { !config.structureWords.contains(pieces[$0.index]) }
        let floor = hasContext ? config.thresholds.margin : config.thresholds.structure
        guard !support.isEmpty, abs(gap) >= floor else { return abstain("low-margin", scores, gap, floor) }
        return Prediction(status: "answer", reason: nil, sense: entry.senses[gap > 0 ? 0 : 1],
                          cues: Array(support.prefix(2)), scores: scores, gap: gap, floor: floor)
    }
}
