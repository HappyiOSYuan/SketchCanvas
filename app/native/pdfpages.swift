import Foundation
import PDFKit
import AppKit

// 用法：pdfpages <PDF> <输出目录> [倍数 | auto，默认 auto] [最多页数，默认 20]
// 每页渲染成白底 PNG。auto：裁到内容所在区域（四周留 1% 白边），让它的长边约 4800px（2–12 倍；PDF 是矢量，放大不糊）；指定倍数：整页按 倍数×72dpi。长边不超过 6000px。写成 <输出目录>/page-<n>.png；
// 输出 JSON：{"pages":[路径…],"total":总页数}；读不了输出 {"error":"…"} 并以 1 退出。
let args = CommandLine.arguments
guard args.count >= 3 else { print("{\"error\":\"usage\"}"); exit(1) }
let scaleArg: Double? = args.count >= 4 ? Double(args[3]) : nil // nil = auto
let maxPages = args.count >= 5 ? (Int(args[4]) ?? 20) : 20
guard let doc = PDFDocument(url: URL(fileURLWithPath: args[1])) else { print("{\"error\":\"cannot read\"}"); exit(1) }
if doc.isLocked { print("{\"error\":\"locked\"}"); exit(1) }

/// 在 1 倍下找出页面里非白内容的范围（PDF 坐标，原点左下）；全白返回 nil
func contentRect(_ page: PDFPage, _ box: CGRect) -> CGRect? {
  let w = Int(box.width.rounded()), h = Int(box.height.rounded())
  guard w > 0, h > 0,
        let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
        let buf = ctx.data?.assumingMemoryBound(to: UInt8.self)
  else { return nil }
  ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  page.draw(with: .cropBox, to: ctx)
  var x0 = w, x1 = -1, y0 = h, y1 = -1 // 位图坐标，行 0 在上
  for y in 0..<h {
    for x in 0..<w {
      let i = (y * w + x) * 4
      if Int(buf[i]) + Int(buf[i + 1]) + Int(buf[i + 2]) < 735 {
        if x < x0 { x0 = x }; if x > x1 { x1 = x }; if y < y0 { y0 = y }; if y > y1 { y1 = y }
      }
    }
  }
  if x1 < 0 { return nil }
  let m = max(box.width, box.height) * 0.01 // 留 1% 白边
  // 位图行 y 对应 PDF 的 box.maxY - y
  let r = CGRect(x: box.minX + CGFloat(x0) - m, y: box.maxY - CGFloat(y1 + 1) - m,
                 width: CGFloat(x1 - x0 + 1) + 2 * m, height: CGFloat(y1 - y0 + 1) + 2 * m)
  return r.intersection(box)
}

var paths: [String] = []
let n = min(doc.pageCount, maxPages)
for i in 0..<n {
  guard let page = doc.page(at: i) else { continue }
  let box = page.bounds(for: .cropBox)
  // auto：只渲染内容所在的区域，让它的长边约 4800px（2–12 倍）；指定倍数时渲染整页
  let area = scaleArg == nil ? (contentRect(page, box) ?? box) : box
  var scale = CGFloat(scaleArg ?? min(12, max(2, 4800 / Double(max(area.width, area.height)))))
  let longSide = max(area.width, area.height) * scale
  if longSide > 6000 { scale *= 6000 / longSide }
  let w = Int((area.width * scale).rounded()), h = Int((area.height * scale).rounded())
  guard w > 0, h > 0,
        let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
  else { continue }
  ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  ctx.interpolationQuality = .high
  ctx.scaleBy(x: scale, y: scale)
  ctx.translateBy(x: box.minX - area.minX, y: box.minY - area.minY)
  page.draw(with: .cropBox, to: ctx)
  guard let cg = ctx.makeImage(),
        let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:]) else { continue }
  let out = URL(fileURLWithPath: args[2]).appendingPathComponent("page-\(i + 1).png")
  do { try png.write(to: out); paths.append(out.path) } catch { continue }
}
let result: [String: Any] = ["pages": paths, "total": doc.pageCount]
print(String(data: try JSONSerialization.data(withJSONObject: result), encoding: .utf8)!)
