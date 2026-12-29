// Real glass for the page. CSS can only blur what is behind an element. WebKit keeps each blur in a layer inside this
// window, so the app swaps that blur for a lens: the rim bends the live picture and splits it into colours, like a prism.
// The curve comes from the owner's Fishbot. These filters are not public API: when they are missing, the page keeps its blur.
import Cocoa
import WebKit

@MainActor final class Lens {
    private let web: WKWebView
    private var made: [ObjectIdentifier: (size: CGSize, radius: CGFloat, filters: [NSObject], calm: CALayer)] = [:]
    private var watch: CFRunLoopObserver?
    private static let ready = !NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
        && ["displacementMap", "chromaticAberrationMap"].allSatisfy { filter($0, ["inputAmount": 0]) != nil } && filter("variableBlur", ["inputRadius": 0]) != nil

    init(_ web: WKWebView) {
        self.web = web
        guard Lens.ready else { return }
        web.configuration.userContentController.addUserScript(WKUserScript(source: "document.documentElement.classList.add('lens')", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // runs after WebKit has placed its layers and before they reach the screen, and never while the app is idle
        watch = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, true, 1_000_000) { [weak self] _, _ in MainActor.assumeIsolated { self?.polish() } }
        CFRunLoopAddObserver(CFRunLoopGetMain(), watch, .commonModes)
    }

    private func polish() {
        var seen = Set<ObjectIdentifier>()
        func look(_ l: CALayer) {
            if l.name == "backdrop", NSStringFromClass(type(of: l)) == "CABackdropLayer", l.bounds.width > 8, l.bounds.height > 8 { seen.insert(ObjectIdentifier(l)); fit(l) }
            l.sublayers?.forEach(look)
        }
        if let l = web.layer { look(l) }
        for (k, m) in made where !seen.contains(k) { m.calm.removeFromSuperlayer(); made[k] = nil }
    }

    private func fit(_ l: CALayer) {
        let id = ObjectIdentifier(l), z = l.bounds.size, now = l.filters as? [NSObject] ?? []
        if let m = made[id], m.size == z, now.first === m.filters.first, m.calm.superlayer === l.superlayer, m.calm.frame == l.frame { return }
        CATransaction.begin(); CATransaction.setDisableActions(true); defer { CATransaction.commit() }
        // the page writes blur(radius), so a corner and its lens always agree
        let blur = now.first { ($0.value(forKey: "type") as? String) == "gaussianBlur" }?.value(forKey: "inputRadius") as? CGFloat
        let radius = blur ?? made[id]?.radius ?? 20
        if made[id]?.size != z || made[id]?.radius != radius {
            // the softening needs a layer of its own: one layer doing both lets the sharp page show through
            let calm = made[id]?.calm ?? (type(of: l) as CALayer.Type).init(), (bend, soften) = Lens.optics(z, min(radius, min(z.width, z.height) / 2))
            calm.name = "calm"; calm.filters = soften
            made[id] = (z, radius, bend, calm)
        }
        let calm = made[id]!.calm
        calm.frame = l.frame; calm.cornerRadius = l.cornerRadius; calm.masksToBounds = true
        if calm.superlayer !== l.superlayer { l.superlayer?.insertSublayer(calm, above: l) }
        l.setValue(NSScreen.main?.backingScaleFactor ?? 2, forKey: "scale")
        l.filters = made[id]!.filters
    }

    private static func optics(_ z: CGSize, _ r: CGFloat) -> ([NSObject], [NSObject]) {
        let small = min(z.width, z.height), bezel = min(34, small * 0.42), bend = min(56, small * 0.62), prism = min(11, small * 0.14), corner = max(r, bezel) + 2
        let bent = image(z, corner) { x, y in
            let (d, nx, ny) = edge(x, y, z, r), t = max(0, min(1, d / bezel)), slope = (1 - t) * (1 - t)
            let v = { (n: CGFloat) in UInt8(max(0, min(255, 127.5 + n * slope * 127.5))) }
            return (v(-nx), v(-ny), 255, 255)
        }
        let split = image(z, corner) { x, y in  // the colour split fades out at the very edge: past it there is no picture to split
            let (d, nx, ny) = edge(x, y, z, r), t = max(0, min(1, d / bezel)), far = min(max(0, d - 0.5), prism * (1 - t)) / prism
            let v = { (n: CGFloat) in UInt8(max(0, min(255, 127.5 + n * far * 127.5))) }
            return (v(-nx), v(-ny), 255, 255)
        }
        let soft = image(z, corner) { x, y in  // clear at the rim, calm behind the words
            let t = max(0, min(1, (edge(x, y, z, r).0 - 4) / (bezel * 0.8))), a = UInt8(255 * t * t * (3 - 2 * t))
            return (0, 0, 0, a)
        }
        guard let bent, let split, let soft else { return ([], []) }
        let mid = NSValue(point: NSPoint(x: 0.5, y: 0.5))
        return ([filter("displacementMap", ["inputMaskImage": bent, "inputAmount": bend, "inputOffset": mid]),
                filter("chromaticAberrationMap", ["inputMaskImage": split, "inputAmount": prism, "inputOffset": mid])].compactMap { $0 },
                [filter("variableBlur", ["inputMaskImage": soft, "inputRadius": 7]),
                filter("colorSaturate", ["inputAmount": 1.35])].compactMap { $0 })
    }

    private static func filter(_ type: String, _ values: [String: Any]) -> NSObject? {
        let make = NSSelectorFromString("filterWithType:")
        guard let c = NSClassFromString("CAFilter") as? NSObject.Type, c.responds(to: make), let f = c.perform(make, with: type)?.takeUnretainedValue() as? NSObject else { return nil }
        let known = (f.perform(NSSelectorFromString("inputKeys"))?.takeUnretainedValue() as? [String]) ?? []
        guard values.keys.allSatisfy(known.contains) else { return nil }
        values.forEach { f.setValue($1, forKey: $0) }
        return f
    }

    /// Distance in from the edge of a rounded box, and the direction out of it.
    private static func edge(_ x: CGFloat, _ y: CGFloat, _ z: CGSize, _ r: CGFloat) -> (CGFloat, CGFloat, CGFloat) {
        let px = x - z.width / 2, py = y - z.height / 2, qx = abs(px) - z.width / 2 + r, qy = abs(py) - z.height / 2 + r
        if qx > 0, qy > 0 { let d = hypot(qx, qy); return (r - d, qx / d * (px < 0 ? -1 : 1), qy / d * (py < 0 ? -1 : 1)) }
        return qx > qy ? (r - qx, px < 0 ? -1 : 1, 0) : (r - qy, 0, py < 0 ? -1 : 1)
    }

    /// Fills an image from a function. Rows between the corners are alike, so they are worked out once and copied.
    private static func image(_ z: CGSize, _ corner: CGFloat, _ f: (CGFloat, CGFloat) -> (UInt8, UInt8, UInt8, UInt8)) -> CGImage? {
        let w = Int(z.width.rounded(.up)), h = Int(z.height.rounded(.up)), row = w * 4, top = min(h, Int(corner)), low = max(top, h - Int(corner))
        var px = [UInt8](repeating: 0, count: row * h)
        for y in 0..<h {
            if y > top, y < low { px.withUnsafeMutableBufferPointer { p in _ = memcpy(p.baseAddress! + y * row, p.baseAddress! + top * row, row) }; continue }
            for x in 0..<w { let i = y * row + x * 4; (px[i], px[i + 1], px[i + 2], px[i + 3]) = f(CGFloat(x) + 0.5, CGFloat(y) + 0.5) }
        }
        guard let p = CGDataProvider(data: Data(px) as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: row, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: p, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}
