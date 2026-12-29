// The Dock app: one window onto the local engine. It starts the engine when it is not running.
import Cocoa
import WebKit

let root = Bundle.main.object(forInfoDictionaryKey: "PixeltreeRoot") as! String
let home = URL(string: "http://127.0.0.1:7788/")!

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    let web = WKWebView()
    var lens: Lens?
    var engine: Process?

    func applicationDidFinishLaunching(_ n: Notification) {
        let back = NSColor.white
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Pixeltree"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.toolbar = NSToolbar()  // a taller title bar, so the window buttons sit inside the glass sidebar
        window.toolbarStyle = .unified
        window.backgroundColor = back
        window.appearance = NSAppearance(named: .aqua)
        window.minSize = NSSize(width: 1020, height: 660)
        window.isReleasedWhenClosed = false
        web.navigationDelegate = self
        web.uiDelegate = self
        web.configuration.userContentController.add(self, name: "drag")
        lens = Lens(web)
        web.underPageBackgroundColor = back
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
        connect(tries: 0)
    }

    func connect(tries: Int) {
        var request = URLRequest(url: home.appendingPathComponent("api/state"))
        request.timeoutInterval = 3
        URLSession.shared.dataTask(with: request) { _, response, _ in
            DispatchQueue.main.async {
                if (response as? HTTPURLResponse)?.statusCode == 200 { self.web.load(URLRequest(url: home)); return }
                if tries == 0, let problem = self.startEngine() { self.explain(problem); return }
                if tries > 4, self.engine?.isRunning != true { self.explain("The engine did not start. Details are in \(root)/server.log"); return }
                if tries == 12 { self.explain("Starting the engine. If macOS asks, allow Pixeltree to use your Documents folder: the models and your art are kept there.") }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.connect(tries: tries + 1) }
            }
        }.resume()
    }

    func startEngine() -> String? {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: root + "/.venv/bin/python")
        p.arguments = [root + "/server.py"]
        p.currentDirectoryURL = URL(fileURLWithPath: root)
        let log = root + "/server.log"
        if !FileManager.default.fileExists(atPath: log) { FileManager.default.createFile(atPath: log, contents: nil) }
        if let out = FileHandle(forWritingAtPath: log) { out.seekToEndOfFile(); p.standardOutput = out; p.standardError = out }
        do { try p.run(); engine = p; return nil } catch { return "Could not start the engine in \(root): \(error.localizedDescription)" }
    }

    func explain(_ text: String) {
        let safe = text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        web.loadHTMLString("<body style='background:#fff;color:#1d1d1f;font:15px -apple-system;padding:60px'>\(safe)</body>", baseURL: nil)
    }

    // keep the window on the local engine only
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let u = a.request.url
        decisionHandler(u?.scheme == "about" || (u?.host == home.host && u?.port == home.port) ? .allow : .cancel)
    }

    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = p.allowsMultipleSelection
        panel.allowedContentTypes = [.image]
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    // the page's top bar works as the title bar: drag to move, double-click to zoom
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        if (m.body as? Int) == 2 { window.performZoom(nil) } else if let e = NSApp.currentEvent { window.performDrag(with: e) }
    }

    @objc func reload() { connect(tries: 0) }
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }
}

func menu(_ title: String, _ items: [(String, Selector, String)]) -> NSMenuItem {
    let top = NSMenuItem(), m = NSMenu(title: title)
    for (name, action, key) in items { m.addItem(withTitle: name, action: action, keyEquivalent: key) }
    top.submenu = m
    return top
}

let app = NSApplication.shared, delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.mainMenu = NSMenu()
app.mainMenu!.items = [
    menu("Pixeltree", [("Hide Pixeltree", #selector(NSApplication.hide(_:)), "h"), ("Quit Pixeltree", #selector(NSApplication.terminate(_:)), "q")]),
    menu("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), ("Cut", #selector(NSText.cut(_:)), "x"),
                  ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")]),
    menu("Window", [("Reload", #selector(App.reload), "r"), ("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close", #selector(NSWindow.performClose(_:)), "w")]),
]
app.run()
