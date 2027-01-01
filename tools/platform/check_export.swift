// Independent macOS 26+ decoder for local synthetic track-share fixtures.
// Pass the expected PCM frame count and the files from one test case.
// No player, microphone, audio output or application session is opened.
import AVFoundation
import Foundation

private enum CheckError: Error {
    case usage, invalidFixture, unreadableTrack, unexpectedFormat, wrongFrames(Int, Int), invalidCover
}

@main
struct CheckExport {
    static func main() async throws {
        let args = CommandLine.arguments
        guard args.count >= 3, let expected = Int(args[1]), expected > 0 else { throw CheckError.usage }
        for path in args.dropFirst(2) {
            let url = URL(fileURLWithPath: path)
            let ext = url.pathExtension
            guard url.deletingPathExtension().lastPathComponent == "fixture",
                  ["wav", "aiff", "flac", "m4a", "mp4"].contains(ext),
                  try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
            else { throw CheckError.invalidFixture }

            let asset = AVURLAsset(url: url)
            let tracks = try await asset.load(.tracks)
            let audio = tracks.filter { $0.mediaType == .audio }
            guard audio.count == 1, tracks.filter({ $0.mediaType == .video }).count == (ext == "mp4" ? 1 : 0)
            else { throw CheckError.unexpectedFormat }

            let reader = try AVAssetReader(asset: asset)
            let output = AVAssetReaderTrackOutput(track: audio[0], outputSettings: [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVLinearPCMIsFloatKey: true,
                AVLinearPCMBitDepthKey: 32
            ])
            guard reader.canAdd(output) else { throw CheckError.unreadableTrack }
            let provider = reader.outputProvider(for: output)
            try reader.start()
            var frames = 0
            while let buffer = try await provider.next() {
                guard let format = buffer.formatDescription,
                      let description = CMAudioFormatDescriptionGetStreamBasicDescription(format),
                      description.pointee.mSampleRate == 48000, description.pointee.mChannelsPerFrame == 2
                else { throw CheckError.unexpectedFormat }
                frames += buffer.sampleCount
            }
            guard reader.status == .completed else { throw CheckError.unreadableTrack }
            // A decoder may expose the padded tail of the final AAC packet.
            let padding = ext == "mp4" || ext == "m4a" ? 1023 : 0
            guard frames >= expected, frames - expected <= padding else { throw CheckError.wrongFrames(frames, expected) }
            if ext == "mp4" {
                let generator = AVAssetImageGenerator(asset: asset)
                let middle = CMTime(value: Int64(expected / 2), timescale: 48000)
                let result = try await generator.image(at: middle)
                guard result.image.width == 720, result.image.height == 720 else { throw CheckError.invalidCover }
            }
            print("PASS", ext, frames)
        }
    }
}
