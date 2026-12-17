import AVFoundation
import SwiftUI

@MainActor final class Speech: ObservableObject {
    private let speaker = AVSpeechSynthesizer()
    func read(_ text: String, slow: Bool) {
        stop()
        let utterance = AVSpeechUtterance(string:text)
        utterance.voice = AVSpeechSynthesisVoice(language:"en-US")
        utterance.rate = slow ? 0.36 : AVSpeechUtteranceDefaultSpeechRate
        speaker.speak(utterance)
    }
    func stop() { speaker.stopSpeaking(at:.immediate) }
}

struct SpeechControls: View {
    @ObservedObject var speech: Speech
    let sentence: String
    var body: some View {
        HStack(spacing:16) {
            Button { speech.read(sentence,slow:false) } label: { Label("朗读",systemImage:"speaker.wave.2") }
            Button("慢读") { speech.read(sentence,slow:true) }
            Button("停止") { speech.stop() }
        }.font(.subheadline.weight(.medium)).frame(minHeight:44)
    }
}
