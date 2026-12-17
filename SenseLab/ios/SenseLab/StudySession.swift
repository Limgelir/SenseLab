import SwiftUI
import Foundation

enum Destination: Hashable {
    case library, word(String, difficulty: String = ""), practice, history(String), sync, reader
}

@MainActor final class StudySession: ObservableObject {
    let resources: Resources
    let journal: Journal
    private let queue = SyncQueue()
    private let api = HTTPClient(base:URL(string:"http://127.0.0.1:8787/v2/")!,profile:"MIX")
    @Published var page = 0
    @Published var path: [Destination] = []
    @Published private(set) var exercise: Exercise?
    @Published private(set) var result: SavedStep?
    @Published private(set) var rows: [SavedStep]
    @Published private(set) var due: [Review] = []
    @Published private(set) var acknowledged: Int
    @Published private(set) var syncing = false
    @Published var message: String?
    @Published var status = "本地记录已就绪"
    @Published var online: Bool {
        didSet {
            UserDefaults.standard.set(online,forKey:"enableLocalService")
            if online { retry() } else { status = "已暂停联网，继续保存在设备上" }
        }
    }

    init(resources: Resources, journal: Journal) throws {
        self.resources = resources
        self.journal = journal
        rows = journal.rows
        acknowledged = journal.acknowledged
        due = try journal.engine.reviews()
        online = (UserDefaults.standard.object(forKey:"enableLocalService") as? Bool) ?? true
    }
    var pack: Library { journal.engine.shelf.current }
    var state: StudyState { journal.engine.state }
    var pending: Int { rows.count - acknowledged }
    var newest: Card? { state.rounds.values.max { $0.updated < $1.updated }?.card }
    var ready: [Review] { due.filter { (StudyClock.date($0.reviewAt) ?? .distantFuture) <= Date() } }
    var practiced: Int { Set(rows.map(\.expected.card.wordId)).count }

    func question(_ row: SavedStep) -> Question? {
        (try? journal.engine.shelf.pack(row.request.packVersion))?.byID[row.request.questionId]
    }
    func history(_ id: String) -> [SavedStep] {
        rows.reversed().filter { row in
            let card = row.expected.card
            return id == "all" || card.wordId == id || card.wordLevel == id || card.questionLevel == id ||
                question(row)?.correctSense == id
        }
    }
    func preview() -> Card? { try? journal.engine.card(Selection()) }
    func home(_ tab: Int = 0) {
        path.removeAll()
        page = tab
    }
    func begin(_ selection: Selection = Selection()) {
        do {
            let ex = try journal.engine.exercise(selection)
            exercise = ex
            result = nil
            if path.last != .practice { path.append(.practice) }
        } catch { message = error.localizedDescription }
    }
    func beginSample(_ id: String) {
        if state.rounds["interest"] != nil {
            message = "interest 尚有未完成练习。请在「今天」或词库先完成这一轮。"
            return
        }
        begin(Selection(mode:"demo",questionId:id))
    }
    func submit(_ ex: Exercise, choice: String, cues: [Int]) {
        guard result == nil, exercise?.id == ex.id else { return }
        do {
            let answer = ex.answer(choice,indices:cues,sequence:state.lastSequence+1)
            result = try journal.commit(answer)
            rows = journal.rows
            due = try journal.engine.reviews()
            retry()
        } catch { message = error.localizedDescription }
    }

    func retry() { Task { await sync() } }
    func sync() async {
        guard online, !syncing else { return }
        syncing = true
        defer { syncing = false }
        do {
            while online && pending > 0 {
                let batch = Array(journal.rows.dropFirst(acknowledged))
                let server = api
                try await queue.drain(batch,after:acknowledged,send:{ request in
                    try await server.send(request)
                },acknowledge:{ [weak self] step in
                    guard let self else { throw CancellationError() }
                    try self.journal.acknowledge(step)
                    self.acknowledged = self.journal.acknowledged
                    if !self.online { throw CancellationError() }
                })
            }
            guard online else { return }
            let totals = try await api.summary()
            guard pending == 0 else { return }
            guard try Totals.calculate(rows,shelf:journal.engine.shelf) == totals else {
                throw StudyError.conflict(totals.lastSequence)
            }
            if let source = try await api.update(after:pack.info) {
                let library = try await Task.detached(priority:.utility) { try Library(source) }.value
                try journal.install(source,pack:library)
                due = try journal.engine.reviews()
            }
            guard online, pending == 0 else { return }
            let remote = try await api.reviews()
            guard online, pending == 0 else { return }
            guard try ReviewSnapshot(journal.engine) == remote else { throw StudyError.conflict(remote.lastSequence) }
            status = "已同步 · \(acknowledged) 条成绩和复习安排一致"
        } catch is CancellationError {
            return
        } catch let e as URLError {
            if online && e.code != .cancelled { status = "未连接同机服务，作答已保存在设备上。" }
        } catch {
            if online { status = error.localizedDescription }
        }
    }
}
