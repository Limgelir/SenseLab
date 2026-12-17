import Foundation
#if canImport(SenseLab)
@testable import SenseLab
#endif

struct ReferenceChecks {
    struct ModelCases: Decodable {
        struct Item: Decodable {
            struct Input: Decodable { let sentence, word: String }
            let id: String
            let input: Input
            let expected: Prediction
        }
        let tolerance: Double
        let rows: [Item]
    }
    struct Paths: Decodable {
        struct Profile: Decodable {
            let profileId: String
            let steps: [SavedStep]
            let reviews: [Review]
        }
        let profiles: [Profile]
    }
    let resources: Resources
    let folder: URL
    func paths() throws -> Paths {
        try JSONDecoder().decode(Paths.self, from: Data(contentsOf:folder.appendingPathComponent("paths.v2.json")))
    }
    func checkPredictions() throws -> Int {
        let data = try Data(contentsOf:folder.appendingPathComponent("swift-cases.v1.json"))
        let suite = try JSONDecoder().decode(ModelCases.self, from:data)
        func near(_ a: Double?, _ b: Double?) -> Bool {
            if let a, let b { return abs(a-b) <= suite.tolerance }
            return a == nil && b == nil
        }
        for item in suite.rows {
            let a = resources.model.predict(item.input.sentence,word:item.input.word), b = item.expected
            let error = StudyError.invalid("模型对照不一致 \(item.id)")
            guard a.status == b.status, a.sense == b.sense, a.reason == b.reason,
                  near(a.floor,b.floor), near(a.gap,b.gap), a.cues.count == b.cues.count,
                  a.scores?.count == b.scores?.count else { throw error }
            for (x,y) in zip(a.scores ?? [],b.scores ?? []) where !near(x,y) { throw error }
            for (x,y) in zip(a.cues,b.cues) {
                guard x.index == y.index, x.word == y.word, near(x.delta,y.delta) else { throw error }
            }
        }
        return suite.rows.count
    }
    func checkSteps() throws -> Int {
        var count = 0
        for profile in try paths().profiles {
            var engine = StudyEngine(shelf:resources.shelf)
            for step in profile.steps {
                let response = try engine.apply(step.request)
                guard response == step.expected else { throw StudyError.invalid("\(profile.profileId) 第 \(step.request.sequence) 条响应有差异 \(response)") }
                let bytes = try JSONEncoder().encode(engine.state)
                engine.state = try JSONDecoder().decode(StudyState.self, from: bytes)
                count += 1
            }
            guard try engine.reviews() == profile.reviews else { throw StudyError.invalid("复习安排有差异") }
        }
        return count
    }
    func checkBranches() throws -> Int {
        let pack = resources.shelf.current
        var count = 0
        let time = "2026-12-15T00:00:00Z"
        for q in pack.byID.values {
            if let advice = resources.model.approved(for:q), advice.sense != q.correctSense {
                throw StudyError.inconsistent
            }
            for branch in ["contrast","guided","transfer"] {
                var e = StudyEngine(shelf:resources.shelf,demo:true)
                let first = try e.exercise(Selection(mode:"demo",questionId:q.id,selectedAt:time))
                let opposite = q.choiceIds.first { $0 != q.correctSense } ?? ""
                let a = try e.apply(first.answer(branch == "contrast" ? opposite : q.correctSense,
                                     indices:branch == "transfer" ? [q.cueIndices[0]] : [],sequence:1,at:time))
                guard a.reason == branch, a.next?.role == branch, a.next?.questionLevel == q.questionLevel,
                      a.correct == (branch != "contrast") else { throw StudyError.inconsistent }
                var r = a
                while r.next != nil {
                    guard e.state.lastSequence < 3 else { throw StudyError.inconsistent }
                    let next = try e.exercise(Selection(selectedAt:time))
                    let item = next.question
                    guard next.card.targetSense == q.correctSense, item.id != q.id, next.card.roundId == first.card.roundId,
                          (item.correctSense != q.correctSense) == (next.card.role == "contrast"),
                          next.card.hintUsed == (next.card.role == "guided") else { throw StudyError.inconsistent }
                    let answer = next.answer(item.correctSense,indices:[item.cueIndices[0]],sequence:e.state.lastSequence+1,at:time)
                    r = try e.apply(answer)
                }
                guard r.reviewAt == "2026-12-16T01:00:00Z", r.firstTransfer, r.pass, r.stage == 1,
                      e.state.lastSequence == (branch == "transfer" ? 2 : 3) else { throw StudyError.inconsistent }
                count += 1
            }
        }
        return count
    }
}
