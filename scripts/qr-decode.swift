// Decodes QR codes with Apple CoreImage (independent of our encoder). Local verification only.
// Usage: swift scripts/qr-decode.swift <png>...   → prints "<file>\t<decoded text or !NONE>"
import CoreImage
import Foundation

let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil,
                          options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
for path in CommandLine.arguments.dropFirst() {
    guard let image = CIImage(contentsOf: URL(fileURLWithPath: path)) else {
        print("\(path)\t!UNREADABLE"); continue
    }
    let features = detector.features(in: image).compactMap { $0 as? CIQRCodeFeature }
    let text = features.first?.messageString ?? "!NONE"
    print("\(path)\t\(text.replacingOccurrences(of: "\n", with: "\\n"))")
}
