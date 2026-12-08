// SPDX-License-Identifier: MIT
//
// The web view, with the app's own plugins: Bluetooth (CatoBle.swift) and
// sign-in (CatoAuth.swift).

import Capacitor
import UIKit

class MyCatoViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(CatoBlePlugin())
        bridge?.registerPluginInstance(CatoAuthPlugin())
    }
}
