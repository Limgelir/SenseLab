import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct Totals: Decodable, Equatable {
    let lastSequence, total, correct, independentTotal, independentCorrect, hints: Int
    let firstTransfers, firstPassed, words, senses, questions: Int
    static func calculate(_ rows: [SavedStep], shelf: Shelf) throws -> Self {
        var words = Set<String>(), senses = Set<String>(), questions = Set<String>()
        var correct = 0, independent = 0, soloCorrect = 0, transfers = 0, passed = 0
        for row in rows {
            let r = row.request, g = row.expected
            guard let q = try shelf.pack(r.packVersion).byID[r.questionId] else { throw StudyError.inconsistent }
            words.insert(q.wordId)
            senses.insert(q.correctSense)
            questions.insert(q.id)
            if g.correct { correct += 1 }
            if !r.hintUsed {
                independent += 1
                if g.correct { soloCorrect += 1 }
            }
            if g.firstTransfer { transfers += 1; if g.pass { passed += 1 } }
        }
        return Self(lastSequence:rows.last?.request.sequence ?? 0, total:rows.count, correct:correct,
                    independentTotal:independent, independentCorrect:soloCorrect, hints:rows.count-independent,
                    firstTransfers:transfers, firstPassed:passed, words:words.count, senses:senses.count, questions:questions.count)
    }
}

struct ReviewSnapshot: Decodable, Equatable {
    let lastSequence: Int
    let items: [Review]
    let pending: [Card]
    init(_ engine: StudyEngine) throws {
        lastSequence = engine.state.lastSequence
        items = try engine.reviews()
        pending = engine.state.rounds.values.sorted { $0.updated > $1.updated }.map(\.card)
    }
}

struct HTTPClient {
    let base: URL
    let profile: String
    let session: URLSession
    init(base: URL, profile: String, session: URLSession = .shared) {
        self.base = base
        self.profile = profile
        self.session = session
    }
    private struct Failure: Decodable { let code: String; let lastSequence: Int? }

    private func fetch(_ path: String, body: Data? = nil) async throws -> Data {
        guard let url = URL(string: path, relativeTo: base)?.absoluteURL, url.host == "127.0.0.1" else {
            throw StudyError.invalid("服务地址必须为本机。")
        }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
        req.setValue(profile, forHTTPHeaderField:"X-Profile-ID")
        if let body {
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField:"Content-Type")
            req.httpBody = body
        }
        let (bytes, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            let reason = try? JSONDecoder().decode(Failure.self, from: bytes)
            if let n = reason?.lastSequence { throw StudyError.conflict(n) }
            throw StudyError.invalid("服务暂不可用 \(reason?.code ?? "")")
        }
        return bytes
    }
    func send(_ answer: Attempt) async throws -> Grade {
        let body = try JSONEncoder().encode(answer)
        let data = try await fetch("attempts", body: body)
        return try JSONDecoder().decode(Grade.self, from: data)
    }
    func summary() async throws -> Totals {
        try JSONDecoder().decode(Totals.self, from: await fetch("summary"))
    }
    func reviews() async throws -> ReviewSnapshot {
        try JSONDecoder().decode(ReviewSnapshot.self, from: await fetch("review"))
    }
    func update(after local: ReleaseInfo) async throws -> ReleaseBytes? {
        let bytes = try await fetch("manifest")
        let release = try JSONDecoder().decode(ReleaseInfo.self, from: bytes)
        guard release.packVersion >= local.packVersion, release.ruleVersion == local.ruleVersion,
              release.modelVersion == local.modelVersion,
              release.catalogSha256 == local.catalogSha256 else { throw StudyError.inconsistent }
        if release.packVersion == local.packVersion {
            guard release.packSha256 == local.packSha256 else { throw StudyError.inconsistent }
            return nil
        }
        let suffix = "?packVersion=\(release.packVersion)"
        async let catalog = fetch("catalog" + suffix)
        async let pack = fetch("pack" + suffix)
        return try await ReleaseBytes(manifest:bytes, catalog:catalog, practice:pack)
    }
}

// One actor per profile. The main actor owns SwiftData, and only advances the matching ACK.
actor SyncQueue {
    private var running = false
    func drain(_ steps: [SavedStep], after last: Int,
               send: @Sendable (Attempt) async throws -> Grade,
               acknowledge: @MainActor @Sendable (SavedStep) throws -> Void) async throws {
        guard !running else { throw StudyError.invalid("正在同步中。") }
        running = true
        defer { running = false }
        var confirmed = last
        for step in steps {
            try Task.checkCancellation()
            guard step.request.sequence == confirmed + 1 else { throw StudyError.conflict(confirmed) }
            let response = try await send(step.request)
            guard response == step.expected, response.ackSequence == step.request.sequence else {
                throw StudyError.inconsistent
            }
            try await acknowledge(step)
            confirmed = response.ackSequence
        }
    }
}
