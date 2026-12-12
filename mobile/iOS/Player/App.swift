import UIKit
import WebKit
import ReplayKit

@main final class App: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.rootViewController = PlayerController()
        w.makeKeyAndVisible()
        window = w
        return true
    }
}

final class PlayerController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    let page = URL(string: "https://aayu-screen.vercel.app/player.html")!
    var web: WKWebView!
    let row = UIStackView()
    var ticket: String?
    var timer: Timer?
    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "player")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        view.backgroundColor = .systemBackground
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x:0,y:0,width:58,height:58))
        picker.preferredExtension = Shared.bundle + ".broadcast"
        picker.showsMicrophoneButton = false
        picker.widthAnchor.constraint(equalToConstant:58).isActive = true
        let label = UILabel()
        label.text = "Tap to start ANishare player →"
        label.adjustsFontSizeToFitWidth = true
        row.addArrangedSubview(label)
        row.addArrangedSubview(picker)
        row.heightAnchor.constraint(equalToConstant:60).isActive = true
        row.isHidden = true
        let stack = UIStackView(arrangedSubviews:[web,row])
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo:safe.topAnchor),stack.bottomAnchor.constraint(equalTo:safe.bottomAnchor),stack.leadingAnchor.constraint(equalTo:safe.leadingAnchor),stack.trailingAnchor.constraint(equalTo:safe.trailingAnchor)])
        web.load(URLRequest(url:page))
        timer = Timer.scheduledTimer(withTimeInterval:0.35,repeats:true) { [weak self] _ in self?.poll() }
    }
    func isPlayerURL(_ url: URL?) -> Bool {
        guard let url = url else { return false }
        return url.scheme == page.scheme && url.host == page.host && url.path == page.path
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if isPlayerURL(action.request.url), action.targetFrame?.isMainFrame == true {
            decisionHandler(.allow)
            return
        }
        if action.navigationType == .linkActivated, let url = action.request.url, url.scheme == "https" {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
    }
    func event(_ type: String, _ data: String = "") {
        guard isPlayerURL(web.url) else {return}
        web.callAsyncJavaScript("window.playerEvent(kind,value)",arguments:["kind":type,"value":data],in:nil,in:.page, completionHandler:nil)
    }
    func poll() {
        guard let id = ticket else {return}
        for key in ["answer","live","ended"] {
            if let value = Shared.take(id + key) {
                row.isHidden = true
                if key == "ended" {ticket = nil}
                event(key,value)
            }
        }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, isPlayerURL(web.url), isPlayerURL(message.frameInfo.request.url),
              let body = message.body as? [String:String] else {return}
        if body["type"] == "stop", let id = ticket {
            _ = Shared.take("pending")
            try? Shared.put(id+"stop","stop")
            ticket = nil
            row.isHidden = true
        } else if body["type"] == "offer", let sdp = body["sdp"], sdp.utf8.count < 45000, ticket == nil {
            let id = UUID().uuidString
            do {
                try Shared.put("pending",id+"\n"+String(Date().timeIntervalSince1970)+"\n"+sdp)
                ticket = id
                row.isHidden = false
                event("picker")
            } catch { event("ended","App Group unavailable. Check signing.") }
        }
    }
}
