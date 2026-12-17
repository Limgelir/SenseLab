import Foundation

// Deterministic port of engine-v2.mjs. A preview never modifies the profile.
struct StudyEngine {
    var shelf: Shelf
    var state = StudyState()
    var demo = false

    private struct Candidate {
        let id: String
        let history: SenseProgress
        let due: Date?
        func precedes(_ b: Candidate) -> Bool {
            if due != b.due { return (due ?? .distantFuture) < (b.due ?? .distantFuture) }
            if history.weakness != b.history.weakness { return history.weakness > b.history.weakness }
            if history.lastSequence != b.history.lastSequence { return history.lastSequence < b.history.lastSequence }
            return id < b.id
        }
    }

    private func candidate(_ pack: Library, _ s: Selection, _ now: Date) -> Candidate? {
        var best: Candidate?
        for (id,word) in pack.owner {
            if let filter = s.wordId, word.id != filter { continue }
            if let level = s.wordLevel, level != word.wordLevel { continue }
            if let target = s.targetSense, target != id { continue }
            guard state.rounds[word.id] == nil else { continue }
            let p = state.progress[id] ?? SenseProgress()
            let due = p.reviewAt.flatMap(StudyClock.date)
            if s.mode == "smart", let due, due > now { continue }
            let option = Candidate(id: id, history: p, due: due.flatMap { $0 <= now ? $0 : nil })
            if let old = best, !option.precedes(old) { continue }
            best = option
        }
        return best
    }

    private func take(_ pack: Library, _ base: Card, role: String, used: [String] = [], forced: String? = nil) throws -> Card {
        var c = base
        let sense = role == "contrast" ?
            pack.owner[c.targetSense]?.senses.first(where: { $0.id != c.targetSense })?.id : c.targetSense
        guard let id = sense, let pool = pack.pools[id + "/" + c.questionLevel] else { throw StudyError.unavailable }
        var first: Question?
        var age = Int.max
        for q in pool where q.roles.contains(role) && !used.contains(q.id) {
            if let forced, forced != q.id { continue }
            let seen = state.seen[q.id] ?? 0
            if seen < age { first = q; age = seen }
        }
        guard let q = first else { throw StudyError.unavailable }
        c.role = role
        c.questionId = q.id
        c.hintUsed = role == "guided"
        c.repeated = age > 0
        c.notice = c.repeated && forced == nil ? "这组新题已练完" : nil
        return c
    }

    private func review(_ pack: Library, _ id: String, _ p: SenseProgress) throws -> Review {
        guard let word = pack.owner[id], let at = p.reviewAt else { throw StudyError.unavailable }
        let level = p.adaptive
        let stub = Card(roundId: "", packVersion: pack.info.packVersion, ruleVersion: pack.info.ruleVersion,
                        mode: "smart", wordId: word.id, wordLevel: word.wordLevel, targetSense: id,
                        questionLevel: level.level, reason: p.explain(pack,id) + " · " + level.note,
                        role: "retry", questionId: "", hintUsed: false, repeated: false)
        let c = try take(pack, stub, role: "retry")
        return Review(wordId: word.id, wordLevel: word.wordLevel, targetSense: id, stage: p.stage,
                      reviewAt: at, nextQuestionId: c.questionId, questionLevel: c.questionLevel,
                      repeated: c.repeated, reason: c.reason, notice: c.notice, packVersion: c.packVersion)
    }

    func reviews() throws -> [Review] {
        var items = [Review]()
        for (id,p) in state.progress where p.reviewAt != nil { items.append(try review(shelf.current,id,p)) }
        return items.sorted {
            let a = StudyClock.date($0.reviewAt), b = StudyClock.date($1.reviewAt)
            return a == b ? $0.id < $1.id : (a ?? .distantFuture) < (b ?? .distantFuture)
        }
    }

    func card(_ s: Selection, version: Int? = nil) throws -> Card {
        guard let now = StudyClock.date(s.selectedAt),
              now >= (state.lastAnsweredAt.flatMap(StudyClock.date) ?? .distantPast)
        else { throw StudyError.invalid("选题时间早于上次提交，请检查设备时钟。") }
        let pack = try shelf.pack(version ?? shelf.current.info.packVersion)
        guard ["smart","fixed","demo"].contains(s.mode),
              s.mode == "fixed" ? Library.levels.contains(s.questionLevel ?? "") : s.questionLevel == nil,
              s.mode == "demo" ? (demo && s.questionId != nil && s.wordId == nil && s.targetSense == nil && s.wordLevel == nil) : s.questionId == nil
        else { throw StudyError.invalid("请检查练习模式或档案。") }
        let forced = s.questionId.flatMap { pack.byID[$0] }
        if s.mode == "demo" && forced == nil { throw StudyError.unavailable }
        let word = s.wordId ?? forced?.wordId ?? s.targetSense.flatMap { pack.owner[$0]?.id }
        let open = state.rounds.values.filter { r in
            let c = r.card
            return (word == nil || c.wordId == word) && (s.wordLevel == nil || s.wordLevel == c.wordLevel)
                && (s.targetSense == nil || s.targetSense == c.targetSense)
                && (s.mode == "smart" || (s.mode == "fixed" && c.mode == "fixed" && s.questionLevel == c.questionLevel))
        }
        if let pending = open.max(by: { $0.updated < $1.updated }) { return pending.card }
        if let word, state.rounds[word] != nil { throw StudyError.locked }
        let m = pack.info
        guard m.packVersion >= state.latestPack else { throw StudyError.invalid("题包版本已过期。") }
        let pick = forced.map { Candidate(id: $0.correctSense, history: state.progress[$0.correctSense] ?? SenseProgress(), due: nil) }
            ?? candidate(pack,s,now)
        guard let chosen = pick, let w = pack.owner[chosen.id] else { throw StudyError.unavailable }
        let id = chosen.id, p = chosen.history, automatic = p.adaptive
        let level = s.questionLevel ?? forced?.questionLevel ?? automatic.level
        let role = chosen.due == nil ? "start" : "retry"
        let title = role == "retry" ? "到期复习" : s.mode == "demo" ? "指定首题" : s.mode == "fixed" ? "专项练习" : "智能推荐"
        let reason = [title, p.explain(pack,id), s.mode == "smart" ? automatic.note : "固定 " + level].joined(separator: " · ")
        let base = Card(roundId: "r\(state.lastSequence+1)-\(m.packVersion)-\(id)", packVersion: m.packVersion,
                        ruleVersion: m.ruleVersion, mode: s.mode, wordId: w.id, wordLevel: w.wordLevel, targetSense: id,
                        questionLevel: level, reason: reason, role: role, questionId: "", hintUsed: false, repeated: false)
        return try take(pack,base,role: role, forced: forced?.id)
    }

    func exercise(_ s: Selection) throws -> Exercise {
        let c = try card(s)
        guard let q = try shelf.pack(c.packVersion).byID[c.questionId] else { throw StudyError.unavailable }
        return Exercise(selection: s, card: c, question: q, choices: q.choiceIds.shuffled())
    }

    // Compute on a value copy. Publish to the UI only after durable local save.
    mutating func apply(_ r: Attempt) throws -> Grade {
        var candidate = self
        let result = try candidate.advance(r)
        self = candidate
        return result
    }

    private mutating func advance(_ r: Attempt) throws -> Grade {
        let pack = try shelf.pack(r.packVersion)
        let c = try card(r.selection, version: r.packVersion)
        guard r.sequence == state.lastSequence + 1, UUID(uuidString:r.eventId) != nil,
              let when = StudyClock.date(r.answeredAt), let start = StudyClock.date(r.selection.selectedAt), when >= start,
              c.packVersion == r.packVersion, c.ruleVersion == r.ruleVersion, c.roundId == r.roundId,
              c.questionId == r.questionId, c.hintUsed == r.hintUsed, let q = pack.byID[c.questionId],
              q.choiceIds.contains(r.chosenSense), r.cueIndices.count <= 2, Set(r.cueIndices).count == r.cueIndices.count,
              r.cueIndices.allSatisfy({ $0 != q.targetIndex && q.tokens.indices.contains($0) })
        else { throw StudyError.invalid("本次作答与当前题目不一致，请重新进入。") }
        let correct = q.correctSense == r.chosenSense
        let matched = r.cueIndices.contains(where: q.cueIndices.contains)
        let pass = correct && matched && !r.hintUsed
        let used = (state.rounds[c.wordId]?.used ?? []) + [q.id]
        state.lastSequence = r.sequence
        state.lastAnsweredAt = r.answeredAt
        state.seen[q.id] = r.sequence
        state.latestPack = max(state.latestPack,r.packVersion)
        var observed = state.progress[q.correctSense] ?? SenseProgress()
        if !r.hintUsed {
            observed.lastSequence = r.sequence
            observed.recent.append(.init(level:q.questionLevel, pass:pass, mistake:correct ? nil : r.chosenSense))
            observed.recent = Array(observed.recent.suffix(3))
        }
        state.progress[q.correctSense] = observed
        var p = state.progress[c.targetSense] ?? SenseProgress()
        let reason: String
        var next: Card?, at: String?, reviewID: String?
        if c.role == "transfer" || c.role == "retry" {
            state.rounds[c.wordId] = nil
            if !pass {
                p.stage = 0
                p.reviewAt = r.answeredAt
                reason = "today"
            } else if let due = p.reviewAt.flatMap(StudyClock.date), when < due {
                reason = "keep_due"
            } else {
                p.stage = min(p.stage + 1, 3)
                p.reviewAt = StudyClock.due(when, days:[0,1,3,7][p.stage])
                reason = ["","tomorrow","review_3d","review_7d"][p.stage]
            }
            state.progress[c.targetSense] = p
            at = p.reviewAt
            reviewID = try review(pack,c.targetSense,p).nextQuestionId
        } else {
            reason = c.role != "start" ? "transfer" : !correct ? "contrast" : !matched ? "guided" : "transfer"
            var newCard = try take(pack,c,role:reason,used:used)
            let label = pack.label(c.targetSense)
            switch reason {
            case "contrast": newCard.reason = "刚把「\(label)」选成「\(pack.label(r.chosenSense))」，对照另一义"
            case "guided": newCard.reason = "词义正确，依据不足，先看提示"
            default: newCard.reason = (c.role == "start" ? "已找到依据" : "回到「\(label)」") + "，换句独立判断"
            }
            next = newCard
            state.rounds[c.wordId] = Round(card:newCard, used:used, updated:r.sequence)
        }
        return Grade(ackSequence:r.sequence, card:c, correct:correct, cueMatched:matched, pass:pass,
                     firstTransfer:c.role == "transfer" && !c.repeated, targetSense:c.targetSense,
                     nextQuestionId:next?.questionId, next:next, reason:reason, reviewAt:at,
                     reviewQuestionId:reviewID, stage:p.stage)
    }
}
