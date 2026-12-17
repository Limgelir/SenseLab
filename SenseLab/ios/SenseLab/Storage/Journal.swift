import Foundation
import SwiftData

@Model final class AnswerEntry {
    @Attribute(.unique) var eventID: String
    @Attribute(.unique) var sequence: Int
    var payload: Data
    var confirmed: Bool
    init(_ step: SavedStep) throws {
        eventID = step.id
        sequence = step.request.sequence
        payload = try JSONEncoder().encode(step)
        confirmed = false
    }
}

@Model final class InstalledRelease {
    @Attribute(.unique) var version: Int
    @Attribute(.externalStorage) var bytes: Data
    init(version: Int, source: ReleaseBytes) throws {
        self.version = version
        bytes = try JSONEncoder().encode(source)
    }
}

// A single local classroom profile. Reconstruct rounds from the immutable log rather
// than saving a second, potentially stale copy of the review schedule.
@MainActor final class Journal {
    let container: ModelContainer
    private let context: ModelContext
    private var entries: [AnswerEntry] = []
    private(set) var rows: [SavedStep] = []
    private(set) var engine: StudyEngine
    private(set) var acknowledged = 0

    static func open(inMemory: Bool = false) throws -> ModelContainer {
        let schema = Schema([AnswerEntry.self,InstalledRelease.self])
        let config = ModelConfiguration(schema:schema, isStoredInMemoryOnly:inMemory, cloudKitDatabase:.none)
        return try ModelContainer(for:schema, configurations:[config])
    }

    init(container: ModelContainer, shelf: Shelf) throws {
        self.container = container
        context = ModelContext(container)
        context.autosaveEnabled = false
        engine = StudyEngine(shelf:shelf,demo:true)
        let packs = try context.fetch(FetchDescriptor<InstalledRelease>(sortBy:[SortDescriptor(\.version)]))
        for record in packs {
            let data = try JSONDecoder().decode(ReleaseBytes.self, from:record.bytes)
            let next = try Library(data)
            guard next.info.packVersion == record.version else { throw StudyError.inconsistent }
            try engine.shelf.install(next)
        }
        entries = try context.fetch(FetchDescriptor<AnswerEntry>(sortBy:[SortDescriptor(\.sequence)]))
        for entry in entries {
            let row = try JSONDecoder().decode(SavedStep.self, from:entry.payload)
            guard entry.sequence == row.request.sequence, row.id == entry.eventID,
                  try engine.apply(row.request) == row.expected else { throw StudyError.inconsistent }
            if entry.confirmed {
                guard acknowledged+1 == entry.sequence else { throw StudyError.inconsistent }
                acknowledged += 1
            }
            rows.append(row)
        }
    }

    private func persist() throws {
        do { try context.save() }
        catch { context.rollback(); throw error }
    }

    func install(_ release: ReleaseBytes, pack: Library) throws {
        var shelf = engine.shelf
        try shelf.install(pack)
        context.insert(try InstalledRelease(version:pack.info.packVersion,source:release))
        try persist()
        engine.shelf = shelf
    }

    func commit(_ request: Attempt) throws -> SavedStep {
        if let existing = rows.first(where: { $0.id == request.eventId }) {
            guard existing.request == request else { throw StudyError.inconsistent }
            return existing
        }
        var draft = engine
        let row = SavedStep(request:request, expected:try draft.apply(request))
        let entry = try AnswerEntry(row)
        context.insert(entry)
        try persist()
        entries.append(entry)
        rows.append(row)
        engine = draft
        return row
    }

    func acknowledge(_ row: SavedStep) throws {
        let n = row.request.sequence
        guard n > 0, entries.indices.contains(n-1), rows[n-1] == row else { throw StudyError.inconsistent }
        if n <= acknowledged { return }
        guard n == acknowledged+1 else { throw StudyError.inconsistent }
        entries[n-1].confirmed = true
        try persist()
        acknowledged = n
    }
}
