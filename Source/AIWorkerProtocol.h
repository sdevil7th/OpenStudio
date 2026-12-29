#pragma once
#include <JuceHeader.h>
#include <atomic>

namespace AIWorkerProtocol
{
constexpr auto kMaxFramedPayloadBytes = 8 * 1024 * 1024;

// A bounded transport operation returns bytes transferred, zero on a poll
// timeout, or a negative value if the connection is closed or an error occurs.
template <typename Transfer, typename Byte>
bool transferFully(Transfer transfer, Byte* data, int size, int timeoutMs, const std::atomic<bool>& cancelled)
{
    const auto deadline = juce::Time::currentTimeMillis() + timeoutMs;
    int offset = 0;
    while (!cancelled.load() && offset < size && juce::Time::currentTimeMillis() < deadline)
    {
        const auto count = transfer(data + offset, size - offset);
        if (count < 0) return false;
        offset += count;
    }
    return offset == size;
}

struct RequestSerializationAborted {};

// JUCE's JSON formatter ignores a false write result. An explicit local abort
// stops formatting as well as allocation when cancellation or the size bound
// is reached. This runs only on the generation thread, never the audio thread.
class RequestJSONStream final : public juce::OutputStream
{
public:
    explicit RequestJSONStream(const std::atomic<bool>& stop) : cancelled(stop) {}
    bool write(const void* data, size_t bytes) override
    {
        if (cancelled.load(std::memory_order_relaxed)
            || bytes > static_cast<size_t>(kMaxFramedPayloadBytes) - memory.getDataSize())
            throw RequestSerializationAborted {};
        return memory.write(data, bytes);
    }
    void flush() override {}
    juce::int64 getPosition() override { return memory.getPosition(); }
    bool setPosition(juce::int64 position) override { return memory.setPosition(position); }
    juce::MemoryOutputStream memory;
private:
    const std::atomic<bool>& cancelled;
};

template <typename Transport>
bool writeFramedJson(Transport& transport,
                     const juce::var& payload,
                     int timeoutMs,
                     int& payloadBytesWritten, const std::atomic<bool>& cancelled)
{
    const auto write = [&transport](const char* data, int size) { return transport.writeSome(data, juce::jmin(4096, size)); };
    RequestJSONStream json(cancelled);
    try { juce::JSON::writeToStream(json, payload, false); }
    catch (const RequestSerializationAborted&) { return false; }
    payloadBytesWritten = static_cast<int> (json.memory.getDataSize());
    if (payloadBytesWritten <= 0 || payloadBytesWritten > kMaxFramedPayloadBytes)
        return false;

    char header[4] {};
    header[0] = static_cast<char> ((payloadBytesWritten >> 24) & 0xFF);
    header[1] = static_cast<char> ((payloadBytesWritten >> 16) & 0xFF);
    header[2] = static_cast<char> ((payloadBytesWritten >> 8) & 0xFF);
    header[3] = static_cast<char> (payloadBytesWritten & 0xFF);

    return transferFully(write, header, 4, timeoutMs, cancelled)
        && transferFully(write, static_cast<const char*>(json.memory.getData()), payloadBytesWritten, timeoutMs, cancelled);
}

template <typename Transport>
juce::var readFramedJson(Transport& transport, int timeoutMs, int& payloadBytesRead, const std::atomic<bool>& cancelled)
{
    const auto read = [&transport](char* data, int size) { return transport.readSome(data, size); };
    char header[4] {};
    payloadBytesRead = 0;
    if (! transferFully(read, header, 4, timeoutMs, cancelled))
        return {};

    payloadBytesRead = ((static_cast<unsigned char> (header[0]) << 24)
                        | (static_cast<unsigned char> (header[1]) << 16)
                        | (static_cast<unsigned char> (header[2]) << 8)
                        | static_cast<unsigned char> (header[3]));

    if (payloadBytesRead <= 0 || payloadBytesRead > kMaxFramedPayloadBytes)
        return {};

    juce::HeapBlock<char> buffer(static_cast<size_t> (payloadBytesRead + 1));
    zeromem(buffer.get(), static_cast<size_t> (payloadBytesRead + 1));
    if (! transferFully(read, buffer.get(), payloadBytesRead, timeoutMs, cancelled))
        return {};

    return juce::JSON::parse(juce::String::fromUTF8(buffer.get(), payloadBytesRead));
}
}
