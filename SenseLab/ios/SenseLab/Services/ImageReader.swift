import Foundation
import UIKit
import Vision
import CoreImage
import ImageIO

struct ReadingLine: Identifiable {
    let id = UUID()
    let text: String
    // Vision uses the lower left corner of the normalized, upright image.
    let box: CGRect
    var confidence: Float? = nil
    func frame(image: CGSize, in canvas: CGSize) -> CGRect {
        guard image.width > 0, image.height > 0 else { return .zero }
        let scale = min(canvas.width/image.width, canvas.height/image.height)
        let width = image.width*scale, height = image.height*scale
        return CGRect(x:(canvas.width-width)/2 + box.minX*width,
                      y:(canvas.height-height)/2 + (1-box.maxY)*height,
                      width:box.width*width,height:box.height*height)
    }
}

struct ScanResult {
    let image: UIImage
    let lines: [ReadingLine]
}

enum ImageReader {
    private static let worker = DispatchQueue(label:"study.senselab.vision",qos:.userInitiated)
    static func recognize(_ data: Data, enhanced: Bool) async throws -> ScanResult {
        try await withCheckedThrowingContinuation { continuation in
            worker.async {
                do {
                    guard let source = CGImageSourceCreateWithData(data as CFData,nil) else {
                        throw StudyError.invalid("无法读取图片，请换一张试试。")
                    }
                    let options: [CFString:Any] = [
                        kCGImageSourceCreateThumbnailFromImageAlways:true,
                        kCGImageSourceCreateThumbnailWithTransform:true,
                        kCGImageSourceThumbnailMaxPixelSize:2400
                    ]
                    guard let upright = CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary)
                    else { throw StudyError.invalid("无法校正图片方向。") }
                    var input = CIImage(cgImage:upright)
                    if enhanced {
                        input = input.applyingFilter("CIColorControls",parameters:[kCIInputSaturationKey:0.0])
                        // Stretch light paper and faint print without shifting the image extent.
                        input = input.applyingFilter("CIColorMatrix",parameters:[
                            "inputRVector":CIVector(x:4,y:0,z:0,w:0),
                            "inputGVector":CIVector(x:0,y:4,z:0,w:0),
                            "inputBVector":CIVector(x:0,y:0,z:4,w:0),
                            "inputBiasVector":CIVector(x:-2.65,y:-2.65,z:-2.65,w:0)
                        ])
                    }
                    guard let cg = CIContext().createCGImage(input,from:input.extent) else {
                        throw StudyError.invalid("图片处理失败，可改用粘贴。")
                    }
                    let request = VNRecognizeTextRequest()
                    request.recognitionLevel = .accurate
                    request.recognitionLanguages = ["en-US"]
                    request.usesLanguageCorrection = true
                    try VNImageRequestHandler(cgImage:cg,orientation:.up,options:[:]).perform([request])
                    let lines = (request.results ?? []).compactMap { observation -> ReadingLine? in
                        guard let candidate = observation.topCandidates(1).first,
                              !English.tokens(candidate.string).isEmpty else { return nil }
                        return ReadingLine(text:candidate.string,box:observation.boundingBox,confidence:candidate.confidence)
                    }
                    continuation.resume(returning:ScanResult(image:UIImage(cgImage:cg),lines:lines))
                } catch { continuation.resume(throwing:error) }
            }
        }
    }
}
