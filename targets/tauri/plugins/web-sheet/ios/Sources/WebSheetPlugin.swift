// A web page in Apple's sign-in sheet (ASWebAuthenticationSession), over
// the app: the reader signs in without leaving Lai Siangtho, and the sheet
// shares Safari's sign-ins (Google, Apple, GitHub already signed in stay so).
//
// open resolves when the sheet closes: on an address with the callback
// scheme (laisiangtho://…, the website's way to end it), or closed by the
// reader or by close (the app saw the sign-in finish on its own).
//
// The plugin also keeps the status bar out of the way on a phone on its side,
// as iOS does for an app of its own: the window's controller (Tao's) answers
// "show it" whatever the orientation, which costs a landscape screen a band
// of its least plentiful room. See load.
//
// And it keeps the web view itself from being scrolled. The page scrolls in
// boxes of its own and never as a whole; but when a field is focused and the
// keyboard comes up, iOS scrolls the web view to bring the field into what is
// left of the screen. On a phone on its side that is little, so it always
// does, and the field (held in place by the page) and the caret (drawn where
// the scrolled page would have it) part company: the caret is drawn under the
// field. Held at the top, the web view never moves, and the two stay together.
import AuthenticationServices
import ObjectiveC
import Tauri
import UIKit
import WebKit

class OpenArgs: Decodable {
    let url: String
    let callbackScheme: String
}

/// A clear view over the web view, its size, that touches pass through. It
/// asks UIKit for the reserved regions in its own layout passes, which is
/// where UIKit notes the asking and runs the pass again when they change.
private final class RegionWatch: UIView {
    var changed: (() -> Void)?

    override func layoutSubviews() {
        super.layoutSubviews()
        changed?()
    }

    override func updateConstraints() {
        changed?()
        super.updateConstraints()
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        changed?()
    }
}

class WebSheetPlugin: Plugin, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private var offsetWatch: NSKeyValueObservation?
    private var keyboardWatch: [NSObjectProtocol] = []
    private var loadingWatch: NSKeyValueObservation?
    private var regionsSent = ""

    override func load(webview: WKWebView) {
        DispatchQueue.main.async {
            self.statusBarFollowsHeight(webview)
            self.holdAtTop(webview)
            self.reportRegions(webview)
            #if targetEnvironment(simulator)
            self.turnForPicture(webview)
            #endif
        }
    }

    #if targetEnvironment(simulator)
    /// For the Simulator workflow's pictures only (scripts/sim/shots.sh), and
    /// built only for a simulator: launched with LAI_TURN, the app asks for
    /// its screen on its side, since a simulator run without its window has
    /// no command that turns the device.
    private func turnForPicture(_ webview: WKWebView) {
        guard let turn = ProcessInfo.processInfo.environment["LAI_TURN"], !turn.isEmpty else { return }
        guard #available(iOS 16.0, *) else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
            guard let scene = webview.window?.windowScene else { return }
            webview.window?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
            let mask: UIInterfaceOrientationMask = turn == "upright" ? .portrait : .landscapeRight
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { error in
                NSLog("LAI_TURN: %@", error.localizedDescription)
            }
        }
    }
    #endif

    /// What of the screen the system keeps for itself, told to the page: a
    /// camera or the system's own controls over part of it (an occlusion),
    /// and a fold across it (a division). On an iPhone Duo the safe areas do
    /// not say all of it: closed, the clock and the camera stand in a corner
    /// the page is drawn under. A web view is given none of this itself, so
    /// the page hears it as an event (app/shell/fold.js):
    ///
    ///   laisiangtho:regions  { width, height,
    ///                          occlusions: [{ x, y, width, height, active }],
    ///                          divisions:  [{ x, y, width, height, active }] }
    ///
    /// in the web view's points, which are the page's CSS pixels. Sent when
    /// the regions or the view's size change, and again when a page has
    /// loaded (it was not there to hear the last). Before iOS 27.1 there is
    /// nothing to ask, and nothing is sent.
    private func reportRegions(_ webview: WKWebView) {
        guard #available(iOS 27.1, *) else { return }
        let watch = RegionWatch(frame: webview.bounds)
        watch.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        watch.isUserInteractionEnabled = false
        watch.backgroundColor = .clear
        webview.addSubview(watch)
        let send: (Bool) -> Void = { [weak self, weak webview, weak watch] again in
            guard let self = self, let webview = webview, let watch = watch else { return }
            let list: ([UIView.ReservedRegion]) -> [[String: Any]] = { regions in
                regions.map { region in
                    ["x": region.frame.minX, "y": region.frame.minY, "width": region.frame.width, "height": region.frame.height, "active": region.isActive]
                }
            }
            let detail: [String: Any] = [
                "width": watch.bounds.width,
                "height": watch.bounds.height,
                "occlusions": list(watch.reservedRegions(kind: .occlusion, options: .includeInactive)),
                "divisions": list(watch.reservedRegions(kind: .division, options: .includeInactive)),
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: detail, options: [.sortedKeys]),
                  let json = String(data: data, encoding: .utf8) else { return }
            if !again && json == self.regionsSent { return }
            self.regionsSent = json
            webview.evaluateJavaScript("window.dispatchEvent(new CustomEvent('laisiangtho:regions',{detail:\(json)}))", completionHandler: nil)
        }
        watch.changed = { send(false) }
        loadingWatch = webview.observe(\.isLoading, options: [.new]) { view, _ in
            // The page's own scripts run a little after the load ends.
            if !view.isLoading {
                for delay in [0.3, 1.5, 4.0] { DispatchQueue.main.asyncAfter(deadline: .now() + delay) { send(true) } }
            }
        }
        watch.setNeedsUpdateConstraints()
        send(true)
    }

    /// The web view's own scroll held at zero: no bounce, no inset of its
    /// own, and any offset iOS gives it (a focused field brought into view)
    /// taken back at once, as the keyboard comes and as it goes.
    private func holdAtTop(_ webview: WKWebView) {
        let scroll = webview.scrollView
        scroll.isScrollEnabled = false
        scroll.bounces = false
        scroll.contentInsetAdjustmentBehavior = .never
        offsetWatch = scroll.observe(\.contentOffset, options: [.new]) { view, _ in
            if view.contentOffset != .zero { view.setContentOffset(.zero, animated: false) }
        }
        let center = NotificationCenter.default
        let names: [Notification.Name] = [
            UIResponder.keyboardWillShowNotification, UIResponder.keyboardDidShowNotification,
            UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidHideNotification,
        ]
        keyboardWatch = names.map { name in
            center.addObserver(forName: name, object: nil, queue: .main) { [weak scroll] _ in
                guard let scroll = scroll else { return }
                scroll.setContentOffset(.zero, animated: false)
                // iOS may scroll once more after the keyboard has settled.
                DispatchQueue.main.async { scroll.setContentOffset(.zero, animated: false) }
            }
        }
    }

    /// The status bar hidden while the height is compact (a phone on its
    /// side) and shown otherwise, which is UIKit's own default: Tao's
    /// controller overrides prefersStatusBarHidden with a fixed answer, so
    /// that answer is replaced with the default's.
    private func statusBarFollowsHeight(_ webview: WKWebView) {
        guard let controller = webview.window?.rootViewController ?? self.manager.viewController else { return }
        let getter = #selector(getter: UIViewController.prefersStatusBarHidden)
        guard let method = class_getInstanceMethod(type(of: controller), getter) else { return }
        let compact: @convention(block) (UIViewController) -> Bool = { vc in
            vc.traitCollection.verticalSizeClass == .compact
        }
        class_replaceMethod(type(of: controller), getter, imp_implementationWithBlock(compact), method_getTypeEncoding(method))
        controller.setNeedsStatusBarAppearanceUpdate()
        if #available(iOS 17.0, *) {
            controller.registerForTraitChanges([UITraitVerticalSizeClass.self]) { (vc: UIViewController, _: UITraitCollection) in
                vc.setNeedsStatusBarAppearanceUpdate()
            }
        } else {
            UIDevice.current.beginGeneratingDeviceOrientationNotifications()
            NotificationCenter.default.addObserver(forName: UIDevice.orientationDidChangeNotification, object: nil, queue: .main) { [weak controller] _ in
                // The new size class arrives with the layout after the turn.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { controller?.setNeedsStatusBarAppearanceUpdate() }
            }
        }
    }

    @objc public func open(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(OpenArgs.self)
        guard let url = URL(string: args.url), url.scheme == "https" else {
            invoke.reject("Not an https address: \(args.url)")
            return
        }
        DispatchQueue.main.async {
            self.session?.cancel()
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: args.callbackScheme) { callback, error in
                self.session = nil
                if let callback = callback {
                    let result: JsonObject = ["closed": "callback", "url": callback.absoluteString]
                    invoke.resolve(result)
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    let result: JsonObject = ["closed": "cancelled"]
                    invoke.resolve(result)
                } else {
                    invoke.reject(error?.localizedDescription ?? "The sign-in sheet closed unexpectedly")
                }
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                self.session = nil
                invoke.reject("The sign-in sheet could not open")
            }
        }
    }

    @objc public func close(_ invoke: Invoke) {
        DispatchQueue.main.async {
            self.session?.cancel()
            self.session = nil
            invoke.resolve()
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = self.manager.viewController?.view.window { return window }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap { $0.windows }.first { $0.isKeyWindow } ?? ASPresentationAnchor()
    }
}

@_cdecl("init_plugin_lai_web_sheet")
public func initPlugin() -> Plugin {
    return WebSheetPlugin()
}
