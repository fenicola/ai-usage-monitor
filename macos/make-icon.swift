// Disegna l'icona dell'app (stile macOS: quadrato arrotondato scuro con il logo a indicatore)
// e salva le PNG di un .iconset. Uso: swift make-icon.swift <cartella.iconset>
import Cocoa

let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "AppIcon.iconset"
try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)

func color(_ hex: UInt32, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: a)
}

func render(_ px: Int) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let ctx = NSGraphicsContext.current!.cgContext
    let s = CGFloat(px) / 1024
    ctx.scaleBy(x: s, y: s)

    // base: quadrato arrotondato (griglia icone macOS: 824 pt con margine 100)
    let base = CGRect(x: 100, y: 100, width: 824, height: 824)
    let path = CGPath(roundedRect: base, cornerWidth: 185, cornerHeight: 185, transform: nil)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -12), blur: 28, color: NSColor.black.withAlphaComponent(0.35).cgColor)
    ctx.addPath(path); ctx.setFillColor(color(0x0b0b0d).cgColor); ctx.fillPath()
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(path); ctx.clip()
    let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [color(0x24242c).cgColor, color(0x0d0d10).cgColor] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(grad, start: CGPoint(x: 512, y: 924), end: CGPoint(x: 512, y: 100), options: [])
    // bagliori caldi e freddi, come lo sfondo della dashboard
    let glow1 = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [color(0xf47230, 0.28).cgColor, color(0xf47230, 0).cgColor] as CFArray, locations: [0, 1])!
    ctx.drawRadialGradient(glow1, startCenter: CGPoint(x: 300, y: 760), startRadius: 0, endCenter: CGPoint(x: 300, y: 760), endRadius: 520, options: [])
    let glow2 = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [color(0x00b894, 0.22).cgColor, color(0x00b894, 0).cgColor] as CFArray, locations: [0, 1])!
    ctx.drawRadialGradient(glow2, startCenter: CGPoint(x: 760, y: 280), startRadius: 0, endCenter: CGPoint(x: 760, y: 280), endRadius: 520, options: [])
    ctx.restoreGState()
    // bordo sottile
    ctx.addPath(path); ctx.setStrokeColor(NSColor.white.withAlphaComponent(0.10).cgColor); ctx.setLineWidth(4); ctx.strokePath()

    // logo: due archi a indicatore (stessa geometria di public/logo.svg)
    let c = CGPoint(x: 512, y: 500)
    let unit: CGFloat = 824 / 64 * 0.82
    func arc(radius: CGFloat, from: CGFloat, to: CGFloat, col: NSColor, width: CGFloat) {
        ctx.saveGState()
        ctx.setShadow(offset: .zero, blur: 40, color: col.withAlphaComponent(0.55).cgColor)
        ctx.setStrokeColor(col.cgColor); ctx.setLineWidth(width); ctx.setLineCap(.round)
        ctx.addArc(center: c, radius: radius, startAngle: from * .pi / 180, endAngle: to * .pi / 180, clockwise: true)
        ctx.strokePath()
        ctx.restoreGState()
    }
    arc(radius: 25.5 * unit, from: 218, to: -38, col: color(0xf47230), width: 5.4 * unit)
    arc(radius: 15.5 * unit, from: 227.6, to: -47.6, col: color(0x00b894), width: 5.4 * unit)
    ctx.setFillColor(color(0xc9cedb).cgColor)
    ctx.fillEllipse(in: CGRect(x: c.x - 3.6 * unit, y: c.y - 3.6 * unit, width: 7.2 * unit, height: 7.2 * unit))

    NSGraphicsContext.restoreGraphicsState()
    return rep
}

for (name, px) in [("16x16", 16), ("16x16@2x", 32), ("32x32", 32), ("32x32@2x", 64), ("128x128", 128), ("128x128@2x", 256),
                   ("256x256", 256), ("256x256@2x", 512), ("512x512", 512), ("512x512@2x", 1024)] {
    let data = render(px).representation(using: .png, properties: [:])!
    try! data.write(to: URL(fileURLWithPath: "\(out)/icon_\(name).png"))
}
print("ok")
