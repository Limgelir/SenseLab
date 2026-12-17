import XCTest
import SwiftData
import UIKit
@testable import SenseLab

final class SenseLabTests: XCTestCase {
    private func references() throws -> ReferenceChecks {
        let data = try Resources.load(at:XCTUnwrap(Bundle.main.resourceURL))
        let fixtures = try XCTUnwrap(Bundle(for:SenseLabTests.self).resourceURL)
        return ReferenceChecks(resources:data,folder:fixtures)
    }
    func testModelAndCueOrder() throws {
        XCTAssertEqual(try references().checkPredictions(),197)
    }
    func testAllThreeBranches() throws {
        XCTAssertEqual(try references().checkBranches(),5400)
    }
    func testEveryStepAndSchedule() throws {
        XCTAssertEqual(try references().checkSteps(),12)
    }
    func testSourcesAndGuardrails() throws {
        let data = try references().resources
        let pack = data.shelf.current
        let id = try XCTUnwrap(pack.info.legacyMap["Q101"])
        let q = try XCTUnwrap(pack.byID[id])
        XCTAssertEqual(pack.sampleID(builtIn:true,text:"  THE bank  charges interest on student loans! ",position:3),id)
        XCTAssertNil(pack.sampleID(builtIn:false,text:q.sentence,position:3))
        XCTAssertNil(pack.sampleID(builtIn:true,text:q.sentence,position:2))
        XCTAssertNil(pack.sampleID(builtIn:true,text:"The bank charges interest on private loans.",position:3))
        XCTAssertNil(data.model.approved(for:q))
        XCTAssertEqual(data.model.predict("There was interest.",word:"interest").status,"abstain")
        XCTAssertEqual(pack.search("利息",level:"L1").first?.id,"interest")
        XCTAssertTrue(pack.search("zzzzunknown",level:nil).isEmpty)
    }
    func testAllLevelCombinations() throws {
        let engine = StudyEngine(shelf:try references().resources.shelf)
        for level in ["L1","L2","L3"] {
            for q in Library.levels {
                let c = try engine.card(Selection(mode:"fixed",wordLevel:level,questionLevel:q))
                XCTAssertEqual(c.wordLevel,level)
                XCTAssertEqual(c.questionLevel,q)
            }
        }
    }
    func testBadIndicesAndDuplicateSequenceAreAtomic() throws {
        let ref = try references()
        var engine = StudyEngine(shelf:ref.resources.shelf)
        let sample = try ref.paths().profiles[0].steps[0]
        let ex = try engine.exercise(sample.request.selection)
        for invalid in [[ex.question.targetIndex],[999],[0,0],[0,1,2]] {
            XCTAssertThrowsError(try engine.apply(ex.answer(ex.question.correctSense,indices:invalid,sequence:1)))
            XCTAssertEqual(engine.state,StudyState())
        }
        _ = try engine.apply(sample.request)
        let original = engine.state
        XCTAssertThrowsError(try engine.apply(sample.request))
        XCTAssertEqual(original,engine.state)
    }
    func testOlderRoundSurvivesNewPackage() throws {
        let ref = try references()
        let steps = try ref.paths().profiles[0].steps
        var engine = StudyEngine(shelf:ref.resources.shelf)
        _ = try engine.apply(steps[0].request)
        func read(_ name: String) throws -> Data {
            try Data(contentsOf:XCTUnwrap(Bundle.main.url(forResource:name,withExtension:"json")))
        }
        var release = try XCTUnwrap(JSONSerialization.jsonObject(with:read("release")) as? [String:Any])
        release["packVersion"] = 3
        let bytes = try ReleaseBytes(manifest:JSONSerialization.data(withJSONObject:release),
                                     catalog:read("words.v1"),practice:read("practice.v2"))
        try engine.shelf.install(Library(bytes))
        XCTAssertEqual(try engine.card(steps[1].request.selection).packVersion,3)
        XCTAssertEqual(try engine.card(steps[2].request.selection).packVersion,2)
        XCTAssertThrowsError(try engine.shelf.install(Library(bytes)))
        XCTAssertThrowsError(try Library(ReleaseBytes(manifest:bytes.manifest,catalog:bytes.catalog,practice:Data())))
    }
    @MainActor func testDurableProjectionAndDuplicateAck() async throws {
        let ref = try references()
        let container = try Journal.open(inMemory:true)
        let steps = try ref.paths().profiles[0].steps
        let j = try Journal(container:container,shelf:ref.resources.shelf)
        for step in steps { XCTAssertEqual(try j.commit(step.request),step) }
        XCTAssertEqual(try j.commit(steps[0].request),steps[0])
        XCTAssertEqual(j.rows.count,6)
        XCTAssertThrowsError(try j.acknowledge(steps[1]))
        try j.acknowledge(steps[0])
        try j.acknowledge(steps[0])
        let next = try Journal(container:container,shelf:ref.resources.shelf)
        XCTAssertEqual(next.acknowledged,1)
        let queue = SyncQueue()
        let snapshot = next.engine.state
        try await queue.drain(Array(steps.dropFirst()),after:1,
             send:{ r in steps[r.sequence-1].expected },acknowledge:{ try next.acknowledge($0) })
        XCTAssertEqual(next.acknowledged,6)
        XCTAssertEqual(next.engine.state,snapshot)
        XCTAssertEqual(next.rows,steps)
    }
    func testBadReplyCannotConfirm() async throws {
        let steps = try references().paths().profiles[0].steps
        do {
            try await SyncQueue().drain(steps,after:0,send:{ _ in steps[1].expected },
                                        acknowledge:{ _ in XCTFail("确认了错误响应") })
            XCTFail("应中断队列")
        } catch StudyError.inconsistent { }
    }
    func testVisionCoordinateConversion() {
        let line = ReadingLine(text:"read",box:CGRect(x:0.25,y:0.2,width:0.5,height:0.3))
        let rect = line.frame(image:CGSize(width:1600,height:400),in:CGSize(width:320,height:160))
        XCTAssertEqual(rect.minX,80,accuracy:0.01)
        XCTAssertEqual(rect.minY,80,accuracy:0.01)
        XCTAssertEqual(rect.width,160,accuracy:0.01)
        XCTAssertEqual(rect.height,24,accuracy:0.01)
    }
    func testStandardAndBlankVision() async throws {
        let images = try references().resources.samples
        let normal = try await ImageReader.recognize(XCTUnwrap(images["normal"]),enhanced:false)
        let text = normal.lines.map(\.text).joined(separator:" ")
        XCTAssertEqual(English.normalized(text),"the bank charges interest on student loans")
        let blank = try await ImageReader.recognize(XCTUnwrap(images["blank"]),enhanced:false)
        XCTAssertTrue(blank.lines.isEmpty)
        let weak = try await ImageReader.recognize(XCTUnwrap(images["low-contrast"]),enhanced:true)
        XCTAssertEqual(weak.image.size,normal.image.size)
        let sample = XCTAttachment(image:weak.image)
        sample.name = "增强样图 · "+weak.lines.map(\.text).joined(separator:" ")
        sample.lifetime = .keepAlways
        add(sample)
    }
}
