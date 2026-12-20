import Foundation
import AurotroneKit
import SwiftUI

struct GatewayProxyLoginDestination: Identifiable {
    let url: URL
    let stableID: String
    var id: String {
        self.stableID + "\u{0}" + self.url.absoluteString
    }

    init?(url: URL, stableID: String) {
        guard let destination = try? GatewayBasicProxyLogin.destination(for: url) else { return nil }
        self.url = destination
        self.stableID = stableID
    }

    init?(link: GatewayConnectDeepLink) {
        guard let url = GatewayConnectEndpoint(
            host: link.host, port: link.port, tls: link.tls, contextPath: link.contextPath).websocketURL
        else { return nil }
        self.init(url: url, stableID: GatewayConnectionController.ManualAuthOverride.manualStableID(
            host: link.host, port: link.port, contextPath: link.contextPath))
    }
}

struct GatewayProxyLoginSettingsView: View {
    let destination: GatewayProxyLoginDestination
    var onSaved: () -> Void = {}

    @Environment(\.dismiss) private var dismiss
    @State private var enabled = false
    @State private var username = ""
    @State private var password = ""
    @State private var savedLogin: GatewayBasicProxyLogin?
    @State private var existingHeader: String?
    @State private var convertingHeader = false
    @State private var pendingLogin: GatewayBasicProxyLogin?
    @State private var showConfirmation = false
    @State private var errorMessage: String?
    @State private var loaded = false

    var body: some View {
        Form {
            Section {
                Text(verbatim: self.destination.url.absoluteString)
                    .font(AurotroneType.body)
                    .textSelection(.enabled)
                Toggle(isOn: self.$enabled) {
                    Text("Use Basic proxy login").font(AurotroneType.body)
                }
            } header: {
                Text("Destination").font(AurotroneType.captionSemiBold)
            } footer: {
                Text(
                    "iOS must trust the certificate and hostname. Saved certificate pins still apply.")
                    .font(AurotroneType.footnote)
            }

            if self.enabled {
                Section {
                    SettingsInputRow("Proxy username") {
                        TextField(text: self.$username, prompt: Text("Username").font(AurotroneType.body)) {
                            Text("Proxy username").font(AurotroneType.body)
                        }
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .disabled(self.savedLogin != nil)
                        .accessibilityIdentifier("GatewayProxyLogin.Username")
                    }
                    SettingsInputRow("Proxy password") {
                        SecureField(text: self.$password, prompt: Text("Password").font(AurotroneType.body)) {
                            Text("Proxy password").font(AurotroneType.body)
                        }
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("GatewayProxyLogin.Password")
                    }
                } header: {
                    Text("HTTP Basic").font(AurotroneType.captionSemiBold)
                } footer: {
                    Text("""
                    Password changes preserve pairing. To change usernames, forget and re-add this Gateway. \
                    If chat works but images do not load, update the Gateway and ask the administrator to \
                    forward X-Aurotrone-Gateway-Authorization.
                    """)
                    .font(AurotroneType.footnote)
                }
            }

            if let existingHeader, !self.convertingHeader {
                Section {
                    if GatewayBasicProxyLogin.decodeHeader(existingHeader) != nil {
                        Button {
                            guard let credential = GatewayBasicProxyLogin.decodeHeader(existingHeader) else { return }
                            self.username = credential.username
                            self.password = credential.password
                            self.enabled = true
                            self.convertingHeader = true
                        } label: {
                            Text("Convert existing Basic header").font(AurotroneType.subheadSemiBold)
                        }
                    } else {
                        Text("Remove the Authorization custom header before setting up proxy login.")
                            .font(AurotroneType.footnote)
                    }
                }
            }

            if let errorMessage {
                Section {
                    Text(verbatim: errorMessage)
                        .font(AurotroneType.footnote)
                        .foregroundStyle(AurotroneBrand.danger)
                        .accessibilityIdentifier("GatewayProxyLogin.Error")
                }
            }

            Section {
                Button(action: self.confirmSave) {
                    Text("Save proxy login").font(AurotroneType.subheadSemiBold)
                }
                .disabled(!self.enabled && self.savedLogin == nil)
                .accessibilityIdentifier("GatewayProxyLogin.Save")
            } footer: {
                Text("Proxy login is separate from the Gateway secret. Reconnect after saving.")
                    .font(AurotroneType.footnote)
            }
        }
        .navigationTitle("Proxy login")
        .onAppear(perform: self.loadOnce)
        .alert("Save proxy login?", isPresented: self.$showConfirmation) {
            Button(role: .cancel) {} label: { Text("Cancel").font(AurotroneType.body) }
            Button(action: self.save) {
                Text("Save").font(AurotroneType.subheadSemiBold)
            }
        } message: {
            Text(self.convertingHeader
                ? "Saving removes the existing Basic header and limits login to this HTTPS destination."
                : "The login will be limited to this HTTPS destination.")
                .font(AurotroneType.body)
        }
    }

    private func loadOnce() {
        guard !self.loaded else { return }
        self.savedLogin = GatewaySettingsStore.loadGatewayBasicProxyLogin(gatewayStableID: self.destination.stableID)
        self.enabled = self.savedLogin?.password != nil
        self.username = self.savedLogin?.username ?? ""
        self.password = self.savedLogin?.password ?? ""
        self.existingHeader = GatewaySettingsStore.loadGatewayCustomHeaders(gatewayStableID: self.destination.stableID)
            .first { $0.key.caseInsensitiveCompare("Authorization") == .orderedSame }?.value
        self.loaded = true
    }

    private func confirmSave() {
        do {
            self.pendingLogin = try GatewayBasicProxyLogin(
                url: self.destination.url, username: self.username, password: self.enabled ? self.password : nil)
            self.errorMessage = nil
            self.showConfirmation = true
        } catch {
            self.errorMessage = error.localizedDescription
        }
    }

    private func save() {
        guard let pendingLogin else { return }
        do {
            try GatewaySettingsStore.saveGatewayBasicProxyLogin(
                pendingLogin,
                gatewayStableID: self.destination.stableID,
                convertingExistingHeader: self.convertingHeader)
            self.pendingLogin = nil
            self.onSaved()
            self.dismiss()
        } catch {
            self.pendingLogin = nil
            self.errorMessage = error.localizedDescription
        }
    }
}
