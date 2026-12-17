import Foundation

@main struct Runner {
    @MainActor static func main() async {
        do {
            let app = URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("ios")
            let data = try Resources.load(at:app.appendingPathComponent("SenseLab/Resources"))
            let reference = ReferenceChecks(resources:data, folder:app.appendingPathComponent("SenseLabTests/Fixtures"))
            print("Swift · 模型对照", try reference.checkPredictions())
            print("Swift · 逐条响应与复习", try reference.checkSteps())
            print("Swift · 题库路径", try reference.checkBranches())
            if let base = ProcessInfo.processInfo.environment["SENSELAB_TEST_URL"], let url = URL(string:base) {
                for profile in try reference.paths().profiles {
                    let client = HTTPClient(base:url,profile:profile.profileId)
                    let queue = SyncQueue()
                    var engine = StudyEngine(shelf:data.shelf)
                    for step in profile.steps {
                        let n = step.request.sequence
                        try await queue.drain([step],after:n-1,send:{ try await client.send($0) },acknowledge:{ _ in })
                        _ = try engine.apply(step.request)
                        guard try await client.reviews() == ReviewSnapshot(engine) else { throw StudyError.inconsistent }
                    }
                    try await queue.drain(profile.steps,after:0,send:{ try await client.send($0) },acknowledge:{ _ in })
                    guard try await client.summary() == Totals.calculate(profile.steps,shelf:data.shelf),
                          try await client.reviews() == ReviewSnapshot(engine),
                          try await client.update(after:data.shelf.current.info) == nil else { throw StudyError.inconsistent }
                    print("Swift · HTTP 重发核对",profile.profileId)
                }
            }
        } catch { print("FAIL",error); exit(1) }
    }
}
