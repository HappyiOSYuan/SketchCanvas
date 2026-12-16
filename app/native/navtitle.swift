import Foundation
import Vision
import AppKit

// 用法：navtitle <图片>  → 输出 JSON：识别出的所有行（文字、置信度、框），以及猜测的导航标题
let path = CommandLine.arguments[1]
guard let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print("{\"error\":\"cannot read\"}"); exit(1) }
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.recognitionLanguages = ["zh-Hans", "en-US"]
req.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
var lines: [[String: Any]] = []
for o in req.results ?? [] {
  guard let t = o.topCandidates(1).first else { continue }
  let b = o.boundingBox // 归一化，原点左下
  lines.append(["text": t.string, "conf": Double(t.confidence), "x": Double(b.midX), "top": Double(1 - b.maxY), "h": Double(b.height)])
}
// 导航标题：图片顶部 15% 内、水平居中（0.3–0.7）的行里，字最大的那行
let cands = lines.filter { ($0["top"] as! Double) < 0.15 && abs(($0["x"] as! Double) - 0.5) < 0.2 }
  .sorted { ($0["h"] as! Double) > ($1["h"] as! Double) }
let title = (cands.first?["text"] as? String) ?? ""
let out: [String: Any] = ["title": title, "lines": lines]
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
