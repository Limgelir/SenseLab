import SwiftUI

@main
struct SenseLabApp: App {
    var body: some Scene {
        WindowGroup { LaunchScreen() }
    }
}

struct LaunchScreen: View {
    @State private var session: StudySession?
    @State private var problem: String?
    @State private var loadID = 0
    var body: some View {
        Group {
            if let session { Workspace().environmentObject(session) }
            else if let problem {
                ContentUnavailableView {
                    Label("无法打开词境",systemImage:"exclamationmark.triangle")
                } description: {
                    Text(problem + "\n原有学习记录已保留。")
                } actions: { Button("重新加载") { loadID += 1 } }
            } else { ProgressView("正在打开词境…") }
        }
        .tint(Color.pine)
        .task(id:loadID) {
            guard session == nil else { return }
            problem = nil
            do {
                guard let folder = Bundle.main.resourceURL else { throw StudyError.invalid("未找到资源目录。") }
                let data = try await Task.detached(priority:.userInitiated) { try Resources.load(at:folder) }.value
                let journal = try Journal(container:Journal.open(),shelf:data.shelf)
                session = try StudySession(resources:data,journal:journal)
            } catch { problem = error.localizedDescription }
        }
    }
}

struct Workspace: View {
    @EnvironmentObject private var session: StudySession
    @Environment(\.scenePhase) private var phase
    var body: some View {
        NavigationStack(path:$session.path) {
            TabView(selection:$session.page) {
                TodayPage().tag(0).tabItem { Label("今天",systemImage:"house") }
                ReaderPage().tag(1).tabItem { Label("读图",systemImage:"text.viewfinder") }
                ReviewPage().tag(2).tabItem { Label("复习",systemImage:"chart.bar") }
            }
            .navigationDestination(for:Destination.self) { route in
                switch route {
                case .library: LibraryPage()
                case .word(let id,let difficulty): WordPage(id:id,difficulty:difficulty)
                case .practice:
                    if let ex = session.exercise { PracticePage(ex:ex).id(ex.id) }
                case .history(let id): HistoryPage(filter:id)
                case .sync: SyncPage()
                case .reader: ReaderPage(initialSample:true).navigationTitle("试一张样图").navigationBarTitleDisplayMode(.inline)
                }
            }
        }
        .task(id:phase) {
            guard phase == .active else { return }
            await session.sync()
            while !Task.isCancelled {
                do { try await Task.sleep(for:.seconds(16)) } catch { break }
                if session.pending > 0 { await session.sync() }
            }
        }
        .alert("词境",isPresented:Binding(get:{session.message != nil},set:{ if !$0 {session.message = nil} })) {
            Button("知道了") { session.message = nil }
        } message: { Text(session.message ?? "") }
    }
}
