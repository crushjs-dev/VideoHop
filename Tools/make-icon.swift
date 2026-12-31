// Draws media/icon.png. Run from the project folder: swift Tools/make-icon.swift
import AppKit

func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let c = NSGraphicsContext.current!.cgContext
    c.scaleBy(x: CGFloat(px) / 1024, y: CGFloat(px) / 1024)
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    func rgb(_ hex: Int, _ a: CGFloat = 1) -> CGColor {
        CGColor(colorSpace: space, components: [CGFloat(hex >> 16 & 255) / 255, CGFloat(hex >> 8 & 255) / 255, CGFloat(hex & 255) / 255, a])!
    }
    func gradient(_ colors: [CGColor]) -> CGGradient { CGGradient(colorsSpace: space, colors: colors as CFArray, locations: nil)! }

    let tile = CGPath(roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824), cornerWidth: 186, cornerHeight: 186, transform: nil)
    c.saveGState()
    c.setShadow(offset: CGSize(width: 0, height: -10 * CGFloat(px) / 1024), blur: 24 * CGFloat(px) / 1024, color: rgb(0, 0.35))
    c.addPath(tile); c.setFillColor(rgb(0x1B4DFF)); c.fillPath()
    c.restoreGState()

    c.saveGState()
    c.addPath(tile); c.clip()
    c.drawLinearGradient(gradient([rgb(0x22C7F5), rgb(0x1F6BFF), rgb(0x1A2FB8)]), start: CGPoint(x: 220, y: 924), end: CGPoint(x: 800, y: 100), options: [])
    c.drawRadialGradient(gradient([rgb(0xFFFFFF, 0.28), rgb(0xFFFFFF, 0)]), startCenter: CGPoint(x: 330, y: 900), startRadius: 0,
                         endCenter: CGPoint(x: 330, y: 900), endRadius: 560, options: [])
    c.restoreGState()

    // A play button under the hop shared by the Hop icons.
    c.setLineCap(.round); c.setLineJoin(.round)
    c.setStrokeColor(rgb(0xFFFFFF, 0.7)); c.setLineWidth(46)
    c.addArc(center: CGPoint(x: 512, y: 440), radius: 270, startAngle: .pi * 0.94, endAngle: .pi * 0.06, clockwise: true); c.strokePath()
    let play = CGMutablePath()
    play.addLines(between: [CGPoint(x: 432, y: 560), CGPoint(x: 432, y: 300), CGPoint(x: 652, y: 430)])
    play.closeSubpath()
    c.setFillColor(rgb(0xFFFFFF)); c.setStrokeColor(rgb(0xFFFFFF)); c.setLineWidth(56)
    c.addPath(play); c.drawPath(using: .fillStroke)
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

try draw(256).write(to: URL(fileURLWithPath: "media/icon.png"))
