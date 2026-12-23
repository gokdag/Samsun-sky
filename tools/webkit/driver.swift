// Runs a script inside a page in the WebKit of macOS, the engine of Safari, with real mouse and key events.
//   driver <url> <script.js> <width>x<height> <seconds> [visible]
// The window is off screen, or on screen but transparent (`visible`), where it gets the full frame rate. It never takes the focus.
import Cocoa
import WebKit

let args = CommandLine.arguments
let size = args[3].split(separator: "x").map { Double($0)! }
let visible = args.count > 5
let app = NSApplication.shared
app.setActivationPolicy(visible ? .accessory : .prohibited)

/// Tells WebKit that it is the active window without being it, as WebKit's own tests do.
final class Window: NSWindow {
  override var isKeyWindow: Bool { true }
  override var isMainWindow: Bool { true }
}

/// A mouse movement over a distance of our choice.
final class Move: NSEvent {
  static var by = (0.0, 0.0)
  override var deltaX: CGFloat { Move.by.0 }
  override var deltaY: CGFloat { Move.by.1 }
}

func megabytes(_ pid: Int32) -> Int {
  var r = rusage_info_v4()
  let e = withUnsafeMutablePointer(to: &r) { $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) } }
  return e == 0 ? Int(r.ri_phys_footprint / 1_048_576) : -1
}

func say(_ s: String) { print(s); fflush(stdout) }

final class Host: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
  var web: WKWebView!
  var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  func mouse(_ type: NSEvent.EventType, _ x: Double, _ y: Double) -> NSEvent {
    NSEvent.mouseEvent(with: type, location: NSPoint(x: x, y: size[1] - y), modifierFlags: [], timestamp: now, windowNumber: web.window!.windowNumber, context: nil, eventNumber: 0, clickCount: type == .mouseMoved ? 0 : 1, pressure: type == .leftMouseDown ? 1 : 0)!
  }

  func key(_ type: NSEvent.EventType, _ code: Int, _ text: String, _ flags: NSEvent.ModifierFlags = []) -> NSEvent {
    NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags, timestamp: now, windowNumber: web.window!.windowNumber, context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: UInt16(code))!
  }

  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
    let d = m.body as? [String: Any] ?? [:]
    let n = { (k: String) in (d[k] as? NSNumber)?.doubleValue ?? 0 }
    let (code, text, way) = (Int(n("code")), d["text"] as? String ?? "", d["way"] as? String)
    switch d["do"] as? String {
    case "error": say("page error: \(text.prefix(600))")
    case "click":
      web.mouseDown(with: mouse(.leftMouseDown, n("x"), n("y")))
      web.mouseUp(with: mouse(.leftMouseUp, n("x"), n("y")))
    case "move":
      // WebKit listens through the owner of its tracking area, not through the view
      let event = mouse(.mouseMoved, size[0] / 2, size[1] / 2)
      Move.by = (n("dx"), n("dy"))
      object_setClass(event, Move.self)
      let moved = #selector(NSResponder.mouseMoved(with:))
      _ = web.trackingAreas.compactMap { $0.owner as? NSObject }.first { $0.responds(to: moved) }?.perform(moved, with: event)
    case "key":
      if way != "up" { web.keyDown(with: key(.keyDown, code, text)) }
      if way != "down" { web.keyUp(with: key(.keyUp, code, text)) }
    case "shift": web.flagsChanged(with: key(.flagsChanged, 56, "", way == "down" ? .shift : []))
    case "memory":
      let of = { (k: String) in megabytes((self.web.value(forKey: k) as? NSNumber)?.int32Value ?? 0) }
      return reply(["page": of("_webProcessIdentifier"), "graphics": of("_gpuProcessIdentifier")], nil)
    default: return reply(nil, "unknown command")
    }
    reply(true, nil)
  }

  @objc(_webViewDidRequestPointerLock:completionHandler:) func lock(_ w: WKWebView, completionHandler done: @escaping (Bool) -> Void) { done(true) }
  @objc(_webViewDidLosePointerLock:) func unlock(_ w: WKWebView) {}
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { say("page error: \(e.localizedDescription)"); exit(2) }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { say("page error: the page process was killed"); exit(2) }
}

let host = Host()
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.mediaTypesRequiringUserActionForPlayback = .all // sound needs a click, as in Safari
config.userContentController.addScriptMessageHandler(host, contentWorld: .page, name: "host")
let helpers = """
globalThis.host = (what, o = {}) => webkit.messageHandlers.host.postMessage({ do: what, ...o });
globalThis.nap = (ms) => new Promise((r) => setTimeout(r, ms));
{ const tell = (x) => host('error', { text: String(x?.stack ? `${x} ${x.stack}` : x) }); const old = console.error; console.error = (...x) => { x.forEach(tell); old(...x); };
  addEventListener('error', (e) => tell(e.error ?? e.message)); addEventListener('unhandledrejection', (e) => tell(e.reason)); }
globalThis.ready = async () => { while (document.body?.dataset.ready !== '1') { if (globalThis.__skyError || performance.now() > 45000) throw new Error('the app did not start'); await nap(50); } return globalThis.__sky.app; };
"""
config.userContentController.addUserScript(WKUserScript(source: helpers, injectionTime: .atDocumentStart, forMainFrameOnly: true))
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: size[0], height: size[1]), configuration: config)
web.navigationDelegate = host
web.uiDelegate = host
web.setValue(false, forKey: "windowOcclusionDetectionEnabled")
host.web = web
let window = Window(contentRect: NSRect(x: visible ? 0 : -9000, y: 0, width: size[0], height: size[1]), styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = web
window.ignoresMouseEvents = true
window.hasShadow = false
window.alphaValue = 0.01
window.level = visible ? .floating : .normal
window.orderFrontRegardless()
window.makeFirstResponder(web)
web.load(URLRequest(url: URL(string: args[1])!))
let script = try! String(contentsOfFile: args[2], encoding: .utf8)
DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
  web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { r in
    switch r {
    case .success(let v): say("result: \(v)")
    case .failure(let e): say("page error: \((e as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? e)")
    }
    exit(0)
  }
}
DispatchQueue.main.asyncAfter(deadline: .now() + Double(args[4])!) { say("page error: not finished after \(args[4]) s"); exit(1) }
app.run()
