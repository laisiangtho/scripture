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
import AuthenticationServices
import ObjectiveC
import Tauri
import UIKit
import WebKit

class OpenArgs: Decodable {
    let url: String
    let callbackScheme: String
}

class WebSheetPlugin: Plugin, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    override func load(webview: WKWebView) {
        DispatchQueue.main.async { self.statusBarFollowsHeight(webview) }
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
