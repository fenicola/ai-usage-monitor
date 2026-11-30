// AI Usage Monitor: app nativa per macOS.
// Una finestra con WebKit che mostra la dashboard servita da server.js su questo Mac.
// Se il server non risponde prova ad avviarlo (servizio di login o, in alternativa, node direttamente).
import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var serverProcess: Process?
    var retryTimer: Timer?
    var attempts = 0

    let info = Bundle.main.infoDictionary ?? [:]
    lazy var port: Int = (info["AIUDPort"] as? Int) ?? 4317
    lazy var serverDir: String = (info["AIUDServerPath"] as? String) ?? ""
    lazy var dashboardURL = URL(string: "http://localhost:\(port)/")!

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()          // tema, layout e preferenze restano salvati
        config.mediaTypesRequiringUserActionForPlayback = []
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.setValue(false, forKey: "drawsBackground")

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "AI Usage Monitor"
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(red: 0.043, green: 0.043, blue: 0.051, alpha: 1)
        window.minSize = NSSize(width: 820, height: 560)
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("AIUsageMonitorMain")   // ricorda posizione e dimensione
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        showLoading("Avvio della dashboard…")
        connect()
    }

    // ------------------------------------------------------------ connessione al server
    func connect() {
        var req = URLRequest(url: dashboardURL.appendingPathComponent("logo.svg"))
        req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: req) { [weak self] _, resp, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if let http = resp as? HTTPURLResponse, http.statusCode == 200 {
                    self.retryTimer?.invalidate()
                    self.webView.load(URLRequest(url: self.dashboardURL))
                } else {
                    self.startServerIfNeeded()
                    self.attempts += 1
                    if self.attempts > 40 {
                        self.showLoading("Il server non risponde. Controlla che Node.js sia installato e riapri l'app.<br><small>Cartella: \(self.serverDir)</small>")
                        return
                    }
                    self.retryTimer?.invalidate()
                    self.retryTimer = Timer.scheduledTimer(withTimeInterval: 0.75, repeats: false) { _ in self.connect() }
                }
            }
        }.resume()
    }

    func startServerIfNeeded() {
        guard attempts == 1 || attempts == 6 else { return }
        // 1) servizio di login installato da scripts/autostart-macos.sh
        let kick = Process()
        kick.launchPath = "/bin/launchctl"
        kick.arguments = ["kickstart", "gui/\(getuid())/local.ai-usage-monitor"]
        try? kick.run()
        kick.waitUntilExit()
        if kick.terminationStatus == 0 || attempts == 1 { return }
        // 2) in alternativa avvia node direttamente (si chiude con l'app)
        guard serverProcess == nil, !serverDir.isEmpty else { return }
        let nodeCandidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
        guard let node = nodeCandidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else { return }
        let p = Process()
        p.launchPath = node
        p.arguments = [serverDir + "/server.js"]
        p.currentDirectoryPath = serverDir
        p.environment = ProcessInfo.processInfo.environment.merging(["PORT": String(port)]) { $1 }
        try? p.run()
        serverProcess = p
    }

    func showLoading(_ message: String) {
        let html = """
        <html><body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#9c9c9c;font:15px -apple-system,system-ui">
        <div style="text-align:center"><div style="width:46px;height:46px;margin:0 auto 16px;border-radius:50%;border:3px solid #2a2a30;border-top-color:#e76624;border-right-color:#00a888;animation:s 1s linear infinite"></div>\(message)</div>
        <style>@keyframes s{to{transform:rotate(360deg)}}</style></body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // ------------------------------------------------------------ navigazione
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, let host = url.host, host != "localhost" && host != "127.0.0.1" {
            NSWorkspace.shared.open(url)              // i link esterni si aprono nel browser
            decisionHandler(.cancel); return
        }
        decisionHandler(action.shouldPerformDownload ? .download : .allow)
    }
    // CSV ed esportazioni: si scelgono nome e cartella
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        panel.begin { r in
            guard r == .OK, let url = panel.url else { completionHandler(nil); return }
            try? FileManager.default.removeItem(at: url)   // il pannello ha già chiesto conferma
            completionHandler(url)
        }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { NSWorkspace.shared.open(url) }
        return nil
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { retryLater() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { retryLater() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    func retryLater() {
        showLoading("Riconnessione…")
        attempts = 0
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.connect() }
    }
    // pannello di scelta file per l'import degli export
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.begin { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    // ------------------------------------------------------------ ciclo di vita
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { serverProcess?.terminate() }

    @objc func reloadPage() { webView.reload() }
    @objc func openInBrowser() { NSWorkspace.shared.open(dashboardURL) }
    @objc func openDataFolder() {
        let data = URL(fileURLWithPath: serverDir).deletingLastPathComponent().appendingPathComponent("dati-personali")
        NSWorkspace.shared.open(FileManager.default.fileExists(atPath: data.path) ? data : URL(fileURLWithPath: serverDir))
    }

    // ------------------------------------------------------------ menu
    func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem(); main.addItem(appItem)
        let app = NSMenu()
        app.addItem(withTitle: "Informazioni su AI Usage Monitor", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Nascondi AI Usage Monitor", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(.separator())
        app.addItem(withTitle: "Esci da AI Usage Monitor", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = app

        let editItem = NSMenuItem(); main.addItem(editItem)
        let edit = NSMenu(title: "Modifica")
        edit.addItem(withTitle: "Annulla", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Ripeti", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Taglia", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copia", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Incolla", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Seleziona tutto", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit

        let viewItem = NSMenuItem(); main.addItem(viewItem)
        let view = NSMenu(title: "Vista")
        view.addItem(withTitle: "Ricarica", action: #selector(reloadPage), keyEquivalent: "r")
        view.addItem(withTitle: "Apri nel browser", action: #selector(openInBrowser), keyEquivalent: "b")
        view.addItem(withTitle: "Apri cartella dati personali", action: #selector(openDataFolder), keyEquivalent: "")
        view.addItem(.separator())
        let fs = view.addItem(withTitle: "Schermo intero", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fs.keyEquivalentModifierMask = [.command, .control]
        viewItem.submenu = view

        let winItem = NSMenuItem(); main.addItem(winItem)
        let win = NSMenu(title: "Finestra")
        win.addItem(withTitle: "Riduci a icona", action: #selector(NSWindow.miniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "Ingrandisci", action: #selector(NSWindow.zoom(_:)), keyEquivalent: "")
        win.addItem(withTitle: "Chiudi", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        winItem.submenu = win
        NSApp.windowsMenu = win
        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
