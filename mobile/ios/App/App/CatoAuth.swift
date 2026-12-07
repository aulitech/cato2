// SPDX-License-Identifier: MIT
//
// Sign in with GitHub or Google (Settings › Account) in the app: the site's
// sign-in pages open in Apple's sign-in sheet (ASWebAuthenticationSession),
// which shares Safari's sign-ins, and end on a mycato: address that the
// sheet hands back here, to this app only, carrying the account token.

import AuthenticationServices
import Capacitor
import Foundation

@objc(CatoAuthPlugin)
public class CatoAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "CatoAuthPlugin"
    public let jsName = "CatoAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise),
    ]

    private var session: ASWebAuthenticationSession?

    /// Opens url in the sign-in sheet; answers the mycato: address it ends on.
    @objc func signIn(_ call: CAPPluginCall) {
        guard let text = call.getString("url"), let url = URL(string: text), url.scheme == "https" else {
            call.reject("url must be an https address", "TypeError")
            return
        }
        DispatchQueue.main.async {
            self.session?.cancel()
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "mycato") { answer, error in
                DispatchQueue.main.async {
                    self.session = nil
                    if let answer {
                        call.resolve(["url": answer.absoluteString])
                    } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                        call.reject("Cancelled", "AbortError")
                    } else {
                        call.reject(error?.localizedDescription ?? "The sign-in did not finish", "NetworkError")
                    }
                }
            }

            session.presentationContextProvider = self
            // Signed in to GitHub or Google in Safari already: no need to again.
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("The sign-in sheet could not open", "NetworkError")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.webView?.window ?? ASPresentationAnchor()
    }
}
