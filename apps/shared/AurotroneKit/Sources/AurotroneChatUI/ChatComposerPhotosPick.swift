import CoreTransferable
import Foundation
import SwiftUI
import UniformTypeIdentifiers

#if !os(macOS) && canImport(UIKit)
import PhotosUI

private struct AurotroneVideoTransfer: Sendable, Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { video in
            SentTransferredFile(video.url)
        } importing: { received in
            let fileExtension = received.file.pathExtension
            let destination = FileManager.default.temporaryDirectory
                .appendingPathComponent("aurotrone-picker-video-\(UUID().uuidString)")
                .appendingPathExtension(fileExtension.isEmpty ? "mov" : fileExtension)
            try FileManager.default.copyItem(at: received.file, to: destination)
            return AurotroneVideoTransfer(url: destination)
        }
    }
}

private struct AurotronePickerTransferUnavailable: LocalizedError {
    var errorDescription: String? {
        String(localized: "Couldn’t load this attachment. Try again.")
    }
}

/// One Photos pick and its tile. Loading it again is the tile's retry.
@MainActor
struct AurotronePhotosPick {
    let item: PhotosPickerItem
    let type: UTType
    let baseName: String
    let preparation: UUID?

    func load(owner: AurotroneChatAttachmentCaptureOwner) async {
        do {
            if self.type.conforms(to: .movie) {
                guard let transfer = try await item.loadTransferable(type: AurotroneVideoTransfer.self)
                else { throw AurotronePickerTransferUnavailable() }
                defer { try? FileManager.default.removeItem(at: transfer.url) }
                let metadata = AurotroneChatPickerAttachmentMetadata.resolve(
                    contentType: self.type,
                    transferredFileURL: transfer.url)
                await owner.viewModel.addVideoAttachment(
                    url: transfer.url,
                    fileName: "\(self.baseName).\(metadata.fileExtension)",
                    mimeType: metadata.mimeType,
                    expectedSession: owner.session,
                    preparation: self.preparation)
            } else {
                guard let data = try await item.loadTransferable(type: Data.self)
                else { throw AurotronePickerTransferUnavailable() }
                let metadata = AurotroneChatPickerAttachmentMetadata.resolve(contentType: self.type)
                await owner.viewModel.addImageAttachment(
                    data: data,
                    fileName: "\(self.baseName).\(metadata.fileExtension)",
                    mimeType: metadata.mimeType,
                    for: owner.session,
                    preparation: self.preparation)
            }
        } catch {
            guard owner.viewModel.isCurrentSession(owner.session) else { return }
            chatUILogger.error("photo pick failed: \(error.localizedDescription, privacy: .public)")
            owner.viewModel.reportAttachmentFailure(
                String(localized: "Couldn’t load this attachment. Try again."),
                preparation: self.preparation,
                transient: true)
        }
    }
}
#endif
