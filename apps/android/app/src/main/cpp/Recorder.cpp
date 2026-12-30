#include "CaptureChannels.h"
#include "CaptureLease.h"
#include "InputQueue.h"
#include "MonitorQueue.h"
#include "TakeFile.h"
#include <jni.h>
#include <oboe/AudioStreamBuilder.h>
#include <oboe/AudioStream.h>
#include <cstdlib>
#include <memory>

namespace {
using namespace studio;

// The UI can revoke consent immediately, even while the disk thread is
// syncing. A token belongs to one take. Old activity closures cannot arm a
// new stream or accidentally unmute a previous stream.
CaptureLease lease;

class Monitor final : public oboe::AudioStreamDataCallback,
                      public oboe::AudioStreamErrorCallback,
                      public oboe::AudioStreamRoutingCallback {
public:
    Monitor(int32_t deviceId, uint32_t token) : device(deviceId), generation(token) {}
    MonitorQueue queue;
    const int32_t device;
    const uint32_t generation;
    std::atomic<uint32_t> failed {0};

    bool enabled() const noexcept {
        return lease.listening(generation) && !failed.load();
    }

    oboe::DataCallbackResult onAudioReady(oboe::AudioStream*, void* output, int32_t count) override {
        if (output != nullptr && count >= 0) {
            auto* stereo = static_cast<int16_t*>(output);
            if (enabled() && queue.render(stereo, static_cast<uint32_t>(count)) && enabled())
                return oboe::DataCallbackResult::Continue;
            std::fill_n(stereo, static_cast<size_t>(count) * 2, int16_t{});
        }
        if (lease.listening(generation)) failed.store(1);
        return oboe::DataCallbackResult::Stop;
    }

    bool onError(oboe::AudioStream*, oboe::Result) override {
        failed.store(1);
        return true; // Only the disk thread closes streams.
    }

    void onRoutingChanged(oboe::AudioStream*, const int32_t* ids, int32_t count) override {
        if (count != 1 || ids == nullptr || *ids != device) failed.store(1);
    }
};

class Input final : public oboe::AudioStreamDataCallback,
                    public oboe::AudioStreamErrorCallback,
                    public oboe::AudioStreamRoutingCallback {
public:
    uint32_t generation = 0;
    std::atomic<uint32_t> overflow {0};
    CaptureRoute route;
    CaptureChannels layout;
    InputQueue queue;
    std::atomic<uint32_t> lostRoute {0};
    std::atomic<uint32_t> interrupted {0};
    // Established before requestStart and retained until callbacks retire.
    std::shared_ptr<Monitor> monitor;

    oboe::DataCallbackResult onAudioReady(oboe::AudioStream*, void* input, int32_t count) override {
        const auto allowed = [this] { return lease.accepts(generation) && !interrupted.load(); };
        if (!allowed()) return oboe::DataCallbackResult::Stop;
        const auto* samples = layout.select(static_cast<const int16_t*>(input), count);
        if (!samples || !queue.pushIf(samples, static_cast<uint32_t>(count) * layout.channels(), allowed)) {
            // A user stop, pause or focus loss withdraws consent. Prior
            // blocks still drain, and an ordinary Stop is not an overflow.
            if (!allowed()) return oboe::DataCallbackResult::Stop;
            if (samples) overflow.store(1);
            interrupted.store(1);
            if (monitor) monitor->failed.store(1);
            return oboe::DataCallbackResult::Stop;
        }
        if (monitor && monitor->enabled()) monitor->queue.push(samples, static_cast<uint32_t>(count));
        return oboe::DataCallbackResult::Continue;
    }

    void onRoutingChanged(oboe::AudioStream*, const int32_t* ids, int32_t count) override {
        if (layout.accepts(ids, count) && route.accepts(ids, count)) return;
        lostRoute.store(1);
        interrupted.store(1);
        if (monitor) monitor->failed.store(1);
    }

    bool onError(oboe::AudioStream*, oboe::Result) override {
        interrupted.store(1);
        if (monitor) monitor->failed.store(1);
        return true;
    }
};

using Stream = std::shared_ptr<oboe::AudioStream>;
int32_t xruns(const Stream& stream) {
    if (stream == nullptr) return -1;
    const auto result = stream->getXRunCount();
    return result ? result.value() : -1;
}

bool singleRoute(const Stream& stream, int32_t device) {
    // API 36 can report multiple simultaneous output devices. Reject
    // mirrored routes. The vector is queried only on the serial worker.
    const auto routes = stream->getDeviceIds();
    return routes.size() == 1 && routes.front() == device;
}

void closeStream(Stream& stream) {
    if (!stream) return;
    stream->requestStop();
    stream->close();
    stream.reset();
}

class Capture {
public:
    std::shared_ptr<Input> input = std::make_shared<Input>();
    Stream stream, output;
    TakeFile file;
    std::string destination;
    bool diskOk = true;
    int32_t peak = 0;

    ~Capture() { closeStreams(); }

    void closeStreams() {
        closeStream(output);
        closeStream(stream);
    }

    bool openMonitor(int32_t device, uint32_t token, bool lowCut) {
        if (device <= 0 || !lease.listening(token)) return false;
        // AAudio exposes a verifiable output device. Never fall back to an
        // unpinned default speaker or OpenSL ES when monitoring is requested.
        const auto& monitor = input->monitor;
        oboe::AudioStreamBuilder builder;
        builder.setAudioApi(oboe::AudioApi::AAudio)
            ->setDirection(oboe::Direction::Output)
            ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
            ->setDeviceId(device)
            ->setUsage(oboe::Usage::Media)
            ->setContentType(oboe::ContentType::Music)
            ->setAllowedCapturePolicy(oboe::AllowedCapturePolicy::None)
            ->setSampleRate(stream->getSampleRate())
            ->setChannelCount(2)
            ->setFormat(oboe::AudioFormat::I16)
            ->setFormatConversionAllowed(true)
            ->setDataCallback(monitor)
            ->setErrorCallback(monitor)
            ->setRoutingCallback(monitor);
        if (builder.openStream(output) != oboe::Result::OK
            || output->getAudioApi() != oboe::AudioApi::AAudio
            || !singleRoute(output, device) || output->getChannelCount() != 2
            || output->getFormat() != oboe::AudioFormat::I16
            || output->getSampleRate() != stream->getSampleRate()
            || !monitor->queue.configure(stream->getFramesPerBurst(), output->getFramesPerBurst(),
                                         lowCut ? stream->getSampleRate() : 0, input->layout.channels()))
            return false;
        output->setBufferSizeInFrames(2 * output->getFramesPerBurst());
        return monitor->enabled() && output->requestStart() == oboe::Result::OK
            && singleRoute(output, device) && monitor->enabled();
    }

    bool drain() {
        // Do not retry a partially failed write. Seal only complete frames.
        diskOk = diskOk && input->queue.drain([this](const int16_t* pcm, uint32_t count) {
            for (uint32_t i = 0; i < count; ++i) peak = std::max(peak, std::abs(int32_t(pcm[i])));
            const auto channels = input->layout.channels();
            return count % channels == 0 && file.append(pcm, count / channels);
        });
        return diskOk && input->interrupted.load() == 0;
    }

    // Negative results are mirrored by RecorderActivity. The final pass
    // checks faults again, including those reported between pump and Stop.
    int fault() {
        if (!diskOk) return -3;
        if (input->overflow.load()) return -5;
        if (!checkRoute()) return -2;
        if (xruns(stream) > 0) return -4;
        return input->interrupted.load() ? -1 : 0;
    }

    bool checkRoute() {
        if (input->lostRoute.load()) return false;
        const auto ids = stream->getDeviceIds();
        if (!input->route.accepts(ids.data(), static_cast<int32_t>(ids.size()), true)) return false;
        if (!output) return true;
        const auto& monitor = input->monitor;
        if (!singleRoute(output, monitor->device)) monitor->failed.store(1);
        return !monitor->failed.load();
    }
};

// Accessed exclusively by RecorderActivity's process-wide HandlerThread.
std::unique_ptr<Capture> current;

std::string pathFromJava(JNIEnv* env, jstring value) {
    const char* chars = env->GetStringUTFChars(value, nullptr);
    if (chars == nullptr) return {};
    std::string result(chars);
    env->ReleaseStringUTFChars(value, chars);
    return result;
}
} // namespace

extern "C" JNIEXPORT void JNICALL
Java_org_openstudio_recorder_RecorderActivity_consent(JNIEnv*, jclass, jint token, jboolean active, jboolean listen) {
    if (active) lease.grant(static_cast<uint32_t>(token), listen);
    else lease.revoke(static_cast<uint32_t>(token));
}

extern "C" JNIEXPORT jint JNICALL
Java_org_openstudio_recorder_RecorderActivity_begin(JNIEnv* env, jclass, jstring destination,
                                                   jint selectedDevice, jint channelMode,
                                                   jint monitorDevice, jint token, jboolean lowCut) {
    if (current || !lease.accepts(token)) return 0;
    auto capture = std::make_unique<Capture>();
    capture->destination = pathFromJava(env, destination);
    if (capture->destination.empty()) return 0;

    capture->input->generation = static_cast<uint32_t>(token);
    auto& layout = capture->input->layout;
    if (!layout.configure(channelMode, selectedDevice)) return -2;
    if (selectedDevice > 0 && !capture->input->route.accepts(&selectedDevice, 1)) return -2;
    if (monitorDevice != 0) capture->input->monitor = std::make_shared<Monitor>(monitorDevice, token);
    oboe::AudioStreamBuilder builder;
    builder.setDirection(oboe::Direction::Input)
        ->setPerformanceMode(oboe::PerformanceMode::LowLatency)
        ->setInputPreset(oboe::InputPreset::Unprocessed)
        ->setPrivacySensitiveMode(oboe::PrivacySensitiveMode::Enabled)
        ->setChannelCount(static_cast<int32_t>(layout.inputs()))
        ->setChannelConversionAllowed(false)
        ->setFormat(oboe::AudioFormat::I16)
        ->setFormatConversionAllowed(true)
        ->setDataCallback(capture->input)
        ->setErrorCallback(capture->input)
        ->setRoutingCallback(capture->input);
    if (selectedDevice != 0)
        builder.setAudioApi(oboe::AudioApi::AAudio)->setDeviceId(selectedDevice);

    if (builder.openStream(capture->stream) != oboe::Result::OK
        || !layout.matches(capture->stream->getChannelCount(), capture->stream->getHardwareChannelCount())
        || capture->stream->getFormat() != oboe::AudioFormat::I16)
        return selectedDevice == 0 ? 0 : -2;
    if (selectedDevice != 0 && (capture->stream->getAudioApi() != oboe::AudioApi::AAudio
                               || !singleRoute(capture->stream, selectedDevice))) return -2;
    const auto initial = capture->stream->getDeviceId();
    if (initial > 0 && !capture->input->route.accepts(&initial, 1)) return -2;
    if (!lease.accepts(token)) return 0;
    const auto rate = capture->stream->getSampleRate();
    if (monitorDevice != 0 && !capture->openMonitor(monitorDevice, token, lowCut)) return -1;
    if (!lease.accepts(token) || !capture->file.begin(capture->destination, rate, layout.channels())) return 0;
    if (!lease.accepts(token) || (capture->input->monitor && !capture->input->monitor->enabled())
        || capture->stream->requestStart() != oboe::Result::OK) {
        capture->file.discardEmpty();
        return 0;
    }
    if (!capture->checkRoute()) {
        capture->closeStreams();
        capture->file.discardEmpty();
        return -2;
    }
    current = std::move(capture);
    return rate;
}

extern "C" JNIEXPORT jlong JNICALL
Java_org_openstudio_recorder_RecorderActivity_pump(JNIEnv*, jclass) {
    if (!current) return -1;
    const auto fault = current->fault();
    if (fault || !current->drain()) {
        current->input->interrupted.store(1);
        return fault ? fault : current->fault();
    }
    return current->file.frameCount();
}

// Mirrors RecorderActivity's STREAM_VALUES layout. Only the serial worker
// queries Oboe and reads the peak accumulator. A negative xrun count is unknown.
extern "C" JNIEXPORT void JNICALL
Java_org_openstudio_recorder_RecorderActivity_readStreamValues(JNIEnv* env, jclass, jintArray values) {
    if (!current || !values) return;
    const auto& in = current->stream;
    const auto& out = current->output;
    const auto& monitor = current->input->monitor;
    const jint data[] = {
        current->peak, in->getFramesPerBurst(), in->getBufferSizeInFrames(), xruns(in),
        out ? out->getFramesPerBurst() : 0, out ? out->getBufferSizeInFrames() : 0,
        xruns(out), monitor ? static_cast<jint>(monitor->queue.droppedFrames()) : 0,
        monitor ? static_cast<jint>(monitor->queue.underrunCount()) : 0,
        in->getPerformanceMode() == oboe::PerformanceMode::LowLatency ? 1 : 0,
        out && out->getPerformanceMode() == oboe::PerformanceMode::LowLatency ? 1 : 0,
        static_cast<jint>(current->file.savedFrames()), static_cast<jint>(current->file.savedBlocks()),
        current->input->route.device()
    };
    constexpr auto count = static_cast<jsize>(sizeof(data) / sizeof(data[0]));
    if (env->GetArrayLength(values) == count) env->SetIntArrayRegion(values, 0, count, data);
    current->peak = 0;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_org_openstudio_recorder_RecorderActivity_finishTake(JNIEnv* env, jclass, jintArray receipt) {
    if (!current) return JNI_FALSE;
    auto capture = std::move(current);
    int fault = capture->fault();
    capture->closeStreams();
    const bool complete = capture->drain();
    if (capture->diskOk && capture->file.frameCount() == 0) {
        if (!capture->file.discardEmpty()) return JNI_FALSE;
        if (receipt && env->GetArrayLength(receipt) == 3) {
            const jint empty = 1;
            env->SetIntArrayRegion(receipt, 1, 1, &empty);
        }
        return JNI_FALSE;
    }
    if (capture->input->overflow.load()) fault = -5;
    else if (capture->input->lostRoute.load()) fault = -2;
    if (!capture->file.finish()) return JNI_FALSE;
    if (receipt && env->GetArrayLength(receipt) == 3) {
        const jint values[] = {static_cast<jint>(capture->file.savedBlocks()),
                               capture->diskOk ? fault : -3, capture->input->route.device()};
        env->SetIntArrayRegion(receipt, 0, 3, values);
    }
    return complete && !fault;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_org_openstudio_recorder_RecorderActivity_recover(JNIEnv* env, jclass, jstring destination) {
    const auto path = pathFromJava(env, destination);
    return !current && !path.empty() && TakeFile::seal(path);
}
