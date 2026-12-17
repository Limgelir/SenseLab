import Foundation

enum StudyClock {
    static func stamp(_ date: Date = Date()) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: date)
    }
    static func date(_ text: String) -> Date? {
        let f = ISO8601DateFormatter()
        if text.contains(".") { f.formatOptions.insert(.withFractionalSeconds) }
        return f.date(from: text)
    }
    static func due(_ date: Date, days: Int) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 8 * 3600)!
        let start = cal.startOfDay(for: date)
        return ISO8601DateFormatter().string(from: start.addingTimeInterval(Double(24 * days + 9) * 3600))
    }
    static func display(_ text: String) -> String {
        guard let date = date(text) else { return text }
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_Hans_CN")
        f.timeZone = TimeZone(secondsFromGMT: 8 * 3600)
        f.dateFormat = "M月d日 HH:mm"
        return f.string(from: date)
    }
}

struct Selection: Codable, Equatable {
    var mode = "smart"
    var wordLevel, wordId, targetSense, questionLevel, questionId: String?
    var selectedAt = StudyClock.stamp()
}
struct Card: Codable, Equatable {
    let roundId: String
    let packVersion: Int
    let ruleVersion, mode, wordId, wordLevel, targetSense, questionLevel: String
    var reason, role, questionId: String
    var hintUsed, repeated: Bool
    var notice: String?
}
struct Attempt: Codable, Equatable {
    let eventId: String
    let sequence, packVersion: Int
    let questionId, chosenSense: String
    let cueIndices: [Int]
    let hintUsed: Bool
    let answeredAt, roundId, ruleVersion: String
    let selection: Selection
}
struct Grade: Codable, Equatable {
    let ackSequence: Int
    let card: Card
    let correct, cueMatched, pass, firstTransfer: Bool
    let targetSense: String
    let nextQuestionId: String?
    let next: Card?
    let reason: String
    let reviewAt, reviewQuestionId: String?
    let stage: Int
}
struct SavedStep: Codable, Equatable, Identifiable {
    let request: Attempt
    let expected: Grade
    var id: String { request.eventId }
}
struct Review: Codable, Equatable, Identifiable {
    let wordId, wordLevel, targetSense: String
    let stage: Int
    let reviewAt, nextQuestionId, questionLevel: String
    let repeated: Bool
    let reason: String
    let notice: String?
    let packVersion: Int
    var id: String { targetSense }
}
struct Round: Codable, Equatable {
    let card: Card
    let used: [String]
    let updated: Int
}
struct ObservationItem: Codable, Equatable {
    let level: String
    let pass: Bool
    let mistake: String?
}
struct SenseProgress: Codable, Equatable {
    var stage = 0
    var reviewAt: String?
    var recent = [ObservationItem]()
    var lastSequence = 0
    var weakness: Int { recent.reduce(0) { $0 + ($1.mistake != nil ? 2 : ($1.pass ? 0 : 1)) } }

    var adaptive: (level: String, note: String) {
        guard recent.count >= 2 else { return ("Q1", "独立记录不足两次，从基础题开始") }
        let a = recent[recent.count - 2], b = recent[recent.count - 1]
        let i = Library.levels.firstIndex(of: b.level) ?? 0
        if a.level == b.level {
            if a.pass && b.pass && i < 2 { return (Library.levels[i+1], "同档连续两次独立通过，升一档") }
            if !a.pass && !b.pass {
                return i == 0 ? ("Q1","先巩固基础，按作答补充对照或提示") :
                    (Library.levels[i-1],"连续两次未独立通过，降一档")
            }
        }
        return (b.level, "沿用最近的独立题档")
    }

    func explain(_ pack: Library, _ id: String) -> String {
        let label = pack.label(id)
        guard let item = recent.last else { return "初练「\(label)」" }
        if let error = item.mistake { return "上次把「\(label)」选成「\(pack.label(error))」" }
        return item.pass ? "上次独立通过「\(label)」" : "上次选对「\(label)」，依据不足"
    }
}

struct StudyState: Codable, Equatable {
    var lastSequence = 0
    var lastAnsweredAt: String?
    var latestPack = 0
    var rounds = [String:Round]()
    var progress = [String:SenseProgress]()
    var seen = [String:Int]()
}

struct Exercise: Identifiable {
    let id = UUID()
    let selection: Selection
    let card: Card
    let question: Question
    let choices: [String]

    func answer(_ choice: String, indices: [Int], sequence: Int, at time: String = StudyClock.stamp()) -> Attempt {
        Attempt(eventId: UUID().uuidString.lowercased(), sequence: sequence, packVersion: card.packVersion,
                questionId: card.questionId, chosenSense: choice, cueIndices: indices.sorted(),
                hintUsed: card.hintUsed, answeredAt: time, roundId: card.roundId,
                ruleVersion: card.ruleVersion, selection: selection)
    }
}
