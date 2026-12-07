// SPDX-License-Identifier: MIT
//
// MyCato's Bluetooth on iOS, where the web view has no Web Bluetooth. It does
// only what web/native.js needs to stand in for Web Bluetooth: look for
// Catos, connect to one, find a characteristic, take its notifications, and
// write to it without a reply, and say when the Cato goes.
//
// Writes without a reply are paced: iOS drops one sent while it has no room
// (canSendWriteWithoutResponse false), and a dropped frame ends the Control
// channel's session. So each write waits in a queue until iOS has room, and
// its call is answered only then: the page sends the next one after that.
//
// Everything here runs on the main queue: the central manager's delegate
// calls come there, and each plugin call is moved there first.

import Capacitor
import CoreBluetooth
import Foundation

@objc(CatoBlePlugin)
public class CatoBlePlugin: CAPPlugin, CAPBridgedPlugin, CBCentralManagerDelegate, CBPeripheralDelegate {
    public let identifier = "CatoBlePlugin"
    public let jsName = "CatoBle"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "known", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discover", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
    ]

    private static let connectTimeout: TimeInterval = 15

    private var central: CBCentralManager?
    // Calls waiting for Bluetooth to be on (or known to be off).
    private var waitingForPower: [(Bool) -> Void] = []
    // Every peripheral seen or connected: CoreBluetooth needs them held.
    private var peripherals: [UUID: CBPeripheral] = [:]
    private var connecting: [UUID: (call: CAPPluginCall, timer: Timer)] = [:]
    // Discovery under way, by "id|service": the calls waiting for it.
    private var discovering: [String: [() -> Void]] = [:]
    // Notifications being switched, by "id|service|characteristic".
    private var switching: [String: CAPPluginCall] = [:]
    private var reading: [String: CAPPluginCall] = [:]
    // Writes waiting for room, in order, by peripheral.
    private var writes: [UUID: [(data: Data, characteristic: CBCharacteristic, call: CAPPluginCall)]] = [:]

    // MARK: Bluetooth on

    /// Runs then(on) once the central manager knows whether Bluetooth is on;
    /// the first use asks the user for Bluetooth (NSBluetoothAlwaysUsageDescription).
    private func whenPowered(_ then: @escaping (Bool) -> Void) {
        if central == nil {
            central = CBCentralManager(delegate: self, queue: nil)
        }
        switch central!.state {
        case .poweredOn:
            then(true)
        case .unknown, .resetting:
            waitingForPower.append(then)
        default:
            then(false)
        }
    }

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        let state = central.state

        if state == .unknown || state == .resetting {
            return
        }
        let waiting = waitingForPower
        waitingForPower = []
        waiting.forEach { $0(state == .poweredOn) }
        if state != .poweredOn {
            // Off: every connection is gone.
            for id in Array(peripherals.keys) where peripherals[id]?.state != .disconnected {
                gone(id, "Bluetooth is off")
            }
        }
        notifyListeners("availability", data: ["value": state == .poweredOn])
    }

    private func powered(_ call: CAPPluginCall, _ then: @escaping () -> Void) {
        DispatchQueue.main.async {
            self.whenPowered { on in
                if on {
                    then()
                } else {
                    call.reject(self.offReason(), "NotAvailable")
                }
            }
        }
    }

    private func offReason() -> String {
        switch central?.state {
        case .unauthorized:
            return "MyCato is not allowed to use Bluetooth: allow it in Settings › MyCato."
        case .unsupported:
            return "This device has no Bluetooth Low Energy."
        default:
            return "Bluetooth is off: turn it on in Settings or Control Centre."
        }
    }

    @objc func available(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.whenPowered { on in
                call.resolve(["value": on, "reason": on ? "" : self.offReason()])
            }
        }
    }

    // MARK: Looking for Catos

    @objc func scan(_ call: CAPPluginCall) {
        let services = (call.getArray("services", String.self) ?? []).map { CBUUID(string: $0) }

        powered(call) {
            self.central!.scanForPeripherals(withServices: services.isEmpty ? nil : services,
                                             options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
            call.resolve()
        }
    }

    @objc func stopScan(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.central?.stopScan()
            call.resolve()
        }
    }

    public func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                               advertisementData: [String: Any], rssi RSSI: NSNumber) {
        peripherals[peripheral.identifier] = peripheral
        let name = advertisementData[CBAdvertisementDataLocalNameKey] as? String ?? peripheral.name ?? ""

        notifyListeners("found", data: ["id": peripheral.identifier.uuidString, "name": name, "rssi": RSSI])
    }

    /// The peripherals with these ids that iOS still knows, as getDevices() gives them.
    @objc func known(_ call: CAPPluginCall) {
        let ids = (call.getArray("ids", String.self) ?? []).compactMap { UUID(uuidString: $0) }

        powered(call) {
            let found = self.central!.retrievePeripherals(withIdentifiers: ids)

            found.forEach { self.peripherals[$0.identifier] = $0 }
            call.resolve(["devices": found.map { ["id": $0.identifier.uuidString, "name": $0.name ?? ""] }])
        }
    }

    private func peripheral(_ call: CAPPluginCall) -> CBPeripheral? {
        guard let text = call.getString("id"), let id = UUID(uuidString: text) else {
            call.reject("No such Cato", "NotFoundError")
            return nil
        }
        if let known = peripherals[id] {
            return known
        }
        if let found = central?.retrievePeripherals(withIdentifiers: [id]).first {
            peripherals[id] = found
            return found
        }
        call.reject("This device no longer knows that Cato", "NotFoundError")
        return nil
    }

    // MARK: Connecting

    @objc func connect(_ call: CAPPluginCall) {
        powered(call) {
            guard let peripheral = self.peripheral(call) else { return }
            let id = peripheral.identifier

            if peripheral.state == .connected {
                call.resolve()
                return
            }
            if let earlier = self.connecting.removeValue(forKey: id) {
                earlier.timer.invalidate()
                earlier.call.reject("Replaced by another connect", "NetworkError")
            }
            peripheral.delegate = self
            let timer = Timer.scheduledTimer(withTimeInterval: Self.connectTimeout, repeats: false) { _ in
                guard let waiting = self.connecting.removeValue(forKey: id) else { return }
                self.central?.cancelPeripheralConnection(peripheral)
                waiting.call.reject("The Cato did not answer", "NetworkError")
            }
            self.connecting[id] = (call, timer)
            self.central!.connect(peripheral, options: nil)
        }
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard let waiting = connecting.removeValue(forKey: peripheral.identifier) else {
            // Given up on meanwhile.
            central.cancelPeripheralConnection(peripheral)
            return
        }
        waiting.timer.invalidate()
        waiting.call.resolve(["name": peripheral.name ?? ""])
    }

    public func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        guard let waiting = connecting.removeValue(forKey: peripheral.identifier) else { return }
        waiting.timer.invalidate()
        waiting.call.reject(error?.localizedDescription ?? "Could not connect", "NetworkError")
    }

    public func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral,
                               error: Error?) {
        gone(peripheral.identifier, error?.localizedDescription ?? "Disconnected")
    }

    /// The connection is gone: everything waiting on it fails, and the page is told.
    private func gone(_ id: UUID, _ reason: String) {
        if let waiting = connecting.removeValue(forKey: id) {
            waiting.timer.invalidate()
            waiting.call.reject(reason, "NetworkError")
        }
        let prefix = id.uuidString + "|"

        for key in discovering.keys where key.hasPrefix(prefix) {
            discovering.removeValue(forKey: key)?.forEach { $0() }
        }
        for key in switching.keys where key.hasPrefix(prefix) {
            switching.removeValue(forKey: key)?.reject(reason, "NetworkError")
        }
        for key in reading.keys where key.hasPrefix(prefix) {
            reading.removeValue(forKey: key)?.reject(reason, "NetworkError")
        }
        writes.removeValue(forKey: id)?.forEach { $0.call.reject(reason, "NetworkError") }
        notifyListeners("disconnected", data: ["id": id.uuidString])
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let text = call.getString("id"), let id = UUID(uuidString: text),
                  let peripheral = self.peripherals[id] else {
                call.resolve()
                return
            }
            if let waiting = self.connecting.removeValue(forKey: id) {
                waiting.timer.invalidate()
                waiting.call.reject("Cancelled", "AbortError")
            }
            if peripheral.state != .disconnected {
                // didDisconnectPeripheral follows, and with it "disconnected".
                self.central?.cancelPeripheralConnection(peripheral)
            }
            call.resolve()
        }
    }

    // MARK: Services and characteristics

    private func key(_ peripheral: CBPeripheral, _ parts: CBUUID...) -> String {
        ([peripheral.identifier.uuidString] + parts.map { $0.uuidString.lowercased() }).joined(separator: "|")
    }

    private func connected(_ call: CAPPluginCall, _ then: @escaping (CBPeripheral) -> Void) {
        DispatchQueue.main.async {
            guard let peripheral = self.peripheral(call) else { return }
            guard peripheral.state == .connected else {
                call.reject("Not connected", "NetworkError")
                return
            }
            then(peripheral)
        }
    }

    /// The service's characteristics, discovered first if need be; nil if it has none or is not there.
    private func withService(_ peripheral: CBPeripheral, _ uuid: CBUUID, _ then: @escaping (CBService?) -> Void) {
        if let service = peripheral.services?.first(where: { $0.uuid == uuid }), service.characteristics != nil {
            then(service)
            return
        }
        let waitKey = key(peripheral, uuid)
        let first = discovering[waitKey] == nil

        discovering[waitKey, default: []].append {
            then(peripheral.services?.first(where: { $0.uuid == uuid && $0.characteristics != nil }))
        }
        if first {
            if let service = peripheral.services?.first(where: { $0.uuid == uuid }) {
                peripheral.discoverCharacteristics(nil, for: service)
            } else {
                peripheral.discoverServices([uuid])
            }
        }
    }

    private func discovered(_ peripheral: CBPeripheral, _ uuid: CBUUID) {
        discovering.removeValue(forKey: key(peripheral, uuid))?.forEach { $0() }
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        let pending = discovering.keys.filter { $0.hasPrefix(peripheral.identifier.uuidString + "|") }

        for waitKey in pending {
            let uuid = CBUUID(string: String(waitKey.split(separator: "|")[1]))

            if error == nil, let service = peripheral.services?.first(where: { $0.uuid == uuid }) {
                peripheral.discoverCharacteristics(nil, for: service)
            } else {
                discovered(peripheral, uuid)
            }
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService,
                           error: Error?) {
        discovered(peripheral, service.uuid)
    }

    /// Not found, unless the connection went meanwhile: that is not the Cato lacking it.
    private func missing(_ call: CAPPluginCall, _ peripheral: CBPeripheral, _ what: String) {
        if peripheral.state == .connected {
            call.reject(what, "NotFoundError")
        } else {
            call.reject("Not connected", "NetworkError")
        }
    }

    private func characteristic(_ call: CAPPluginCall, _ then: @escaping (CBPeripheral, CBCharacteristic) -> Void) {
        guard let serviceText = call.getString("service"), let charText = call.getString("characteristic") else {
            call.reject("service and characteristic must be given", "TypeError")
            return
        }
        connected(call) { peripheral in
            self.withService(peripheral, CBUUID(string: serviceText)) { service in
                guard let service else {
                    self.missing(call, peripheral, "No such service")
                    return
                }
                guard let found = service.characteristics?.first(where: { $0.uuid == CBUUID(string: charText) }) else {
                    self.missing(call, peripheral, "No such characteristic")
                    return
                }
                then(peripheral, found)
            }
        }
    }

    /// A service, or one of its characteristics, is there (NotFoundError if not).
    @objc func discover(_ call: CAPPluginCall) {
        guard let serviceText = call.getString("service") else {
            call.reject("service must be given", "TypeError")
            return
        }
        if call.getString("characteristic") != nil {
            characteristic(call) { _, found in
                let p = found.properties

                call.resolve(["properties": [
                    "read": p.contains(.read), "write": p.contains(.write),
                    "writeWithoutResponse": p.contains(.writeWithoutResponse),
                    "notify": p.contains(.notify), "indicate": p.contains(.indicate),
                ]])
            }
            return
        }
        connected(call) { peripheral in
            self.withService(peripheral, CBUUID(string: serviceText)) { service in
                if service == nil {
                    self.missing(call, peripheral, "No such service")
                } else {
                    call.resolve()
                }
            }
        }
    }

    // MARK: Notifications

    @objc func notifications(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? true

        characteristic(call) { peripheral, found in
            let waitKey = self.key(peripheral, found.service?.uuid ?? CBUUID(), found.uuid)

            if found.isNotifying == on {
                call.resolve()
                return
            }
            self.switching.removeValue(forKey: waitKey)?.reject("Replaced", "AbortError")
            self.switching[waitKey] = call
            peripheral.setNotifyValue(on, for: found)
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic,
                           error: Error?) {
        let waitKey = key(peripheral, characteristic.service?.uuid ?? CBUUID(), characteristic.uuid)

        guard let call = switching.removeValue(forKey: waitKey) else { return }
        if let error {
            call.reject(error.localizedDescription, "NetworkError")
        } else {
            call.resolve()
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic,
                           error: Error?) {
        let value = characteristic.value ?? Data()
        let readKey = key(peripheral, characteristic.service?.uuid ?? CBUUID(), characteristic.uuid)

        if let call = reading.removeValue(forKey: readKey) {
            if let error {
                call.reject(error.localizedDescription, "NetworkError")
            } else {
                call.resolve(["value": value.base64EncodedString()])
            }
            if !characteristic.isNotifying {
                return
            }
        }
        guard error == nil else { return }
        notifyListeners("value", data: [
            "id": peripheral.identifier.uuidString,
            "service": characteristic.service?.uuid.uuidString.lowercased() ?? "",
            "characteristic": characteristic.uuid.uuidString.lowercased(),
            "value": value.base64EncodedString(),
        ])
    }

    @objc func read(_ call: CAPPluginCall) {
        characteristic(call) { peripheral, found in
            let readKey = self.key(peripheral, found.service?.uuid ?? CBUUID(), found.uuid)

            self.reading.removeValue(forKey: readKey)?.reject("Replaced", "AbortError")
            self.reading[readKey] = call
            peripheral.readValue(for: found)
        }
    }

    // MARK: Writing, without a reply, paced

    @objc func write(_ call: CAPPluginCall) {
        guard let text = call.getString("value"), let data = Data(base64Encoded: text) else {
            call.reject("value must be base64", "TypeError")
            return
        }
        characteristic(call) { peripheral, found in
            self.writes[peripheral.identifier, default: []].append((data, found, call))
            self.pump(peripheral)
        }
    }

    /// Sends the writes waiting while iOS has room, answering each as it goes.
    private func pump(_ peripheral: CBPeripheral) {
        while var queue = writes[peripheral.identifier], !queue.isEmpty, peripheral.canSendWriteWithoutResponse {
            let next = queue.removeFirst()

            writes[peripheral.identifier] = queue
            peripheral.writeValue(next.data, for: next.characteristic, type: .withoutResponse)
            next.call.resolve()
        }
    }

    public func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
        pump(peripheral)
    }
}
