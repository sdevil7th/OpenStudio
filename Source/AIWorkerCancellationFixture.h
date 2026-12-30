#pragma once

// Windows headless regression only. The peer is in this process and has no
// generation service. No user input, model, or project content enters it.
namespace AIWorkerCancellationFixture
{
inline bool policyDeniesLoopback()
{
    juce::StreamingSocket listener;
    if (!listener.createListener(0, "127.0.0.1")) return false;
    const auto client = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (client == INVALID_SOCKET) return false;
    const juce::ScopeGuard close { [&] { closesocket(client); } };
    u_long nonblocking = 1;
    if (ioctlsocket(client, FIONBIO, &nonblocking) != 0) return false;
    sockaddr_in address {};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = htons(static_cast<unsigned short>(listener.getBoundPort()));
    if (::connect(client, reinterpret_cast<sockaddr*>(&address), sizeof(address)) == 0) return false;
    auto error = WSAGetLastError();
    if (error == WSAEWOULDBLOCK)
    {
        fd_set writable, except;
        FD_ZERO(&writable); FD_SET(client, &writable);
        FD_ZERO(&except); FD_SET(client, &except);
        timeval timeout { 1, 0 };
        int size = sizeof(error);
        if (::select(0, nullptr, &writable, &except, &timeout) <= 0
            || getsockopt(client, SOL_SOCKET, SO_ERROR, reinterpret_cast<char*>(&error), &size) != 0)
            return false;
    }
    return error == WSAEACCES;
}

class Pipe
{
public:
    Pipe()
    {
        const auto name = "\\\\.\\pipe\\LOCAL\\OpenStudio-cancellation-" + juce::Uuid().toString();
        server = CreateNamedPipeW(name.toWideCharPointer(), PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
                                  PIPE_TYPE_BYTE | PIPE_REJECT_REMOTE_CLIENTS, 1, 4096, 4096, 0, nullptr);
        if (server == INVALID_HANDLE_VALUE) return;
        client = CreateFileW(name.toWideCharPointer(), GENERIC_READ | GENERIC_WRITE, 0, nullptr,
                             OPEN_EXISTING, FILE_FLAG_OVERLAPPED, nullptr);
        if (client == INVALID_HANDLE_VALUE) return;
        event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    }

    ~Pipe()
    {
        if (event != nullptr) CloseHandle(event);
        if (client != INVALID_HANDLE_VALUE) CloseHandle(client);
        if (server != INVALID_HANDLE_VALUE) CloseHandle(server);
    }

    bool opened() const { return event != nullptr; }
    int writeSome(const char* data, int size) { return transfer(nullptr, data, size); }
    int readSome(char* data, int size) { return transfer(data, nullptr, size); }

    bool peerReceivedRequest(bool awaitingAck, int payloadBytes, const juce::String& request) const
    {
        DWORD count = 0;
        if (!PeekNamedPipe(server, nullptr, 0, nullptr, &count, nullptr) || count < 4) return false;
        if (!awaitingAck) return count < static_cast<DWORD>(payloadBytes + 4);
        if (count != static_cast<DWORD>(payloadBytes + 4)) return false;
        juce::MemoryBlock frame(count);
        DWORD read = 0;
        if (!ReadFile(server, frame.getData(), count, &read, nullptr) || read != count) return false;
        const auto* data = static_cast<const char*>(frame.getData());
        const auto message = juce::JSON::parse(juce::String::fromUTF8(data + 4, payloadBytes));
        return juce::ByteOrder::bigEndianInt(data) == static_cast<unsigned>(payloadBytes)
            && message["command"].toString() == "generate" && message["params"].toString() == request;
    }

    juce::WaitableEvent stalledRead, stalledWrite;

private:
    // Observe an actual pending kernel operation. A completed/cancelled
    // OVERLAPPED must be drained before its event and buffer can be reused.
    int transfer(char* input, const char* output, int size)
    {
        ResetEvent(event);
        OVERLAPPED operation {};
        operation.hEvent = event;
        DWORD bytes = 0;
        if (input != nullptr ? ReadFile(client, input, static_cast<DWORD>(size), &bytes, &operation)
                             : WriteFile(client, output, static_cast<DWORD>(size), &bytes, &operation))
            return static_cast<int>(bytes);
        if (GetLastError() != ERROR_IO_PENDING) return -1;
        const auto wait = WaitForSingleObject(event, 250);
        if (wait != WAIT_OBJECT_0) CancelIoEx(client, &operation);
        if (GetOverlappedResult(client, &operation, &bytes, TRUE)) return static_cast<int>(bytes);
        if (wait != WAIT_TIMEOUT || GetLastError() != ERROR_OPERATION_ABORTED) return -1;
        (input != nullptr ? stalledRead : stalledWrite).signal();
        return 0;
    }
    HANDLE server = INVALID_HANDLE_VALUE, client = INVALID_HANDLE_VALUE, event = nullptr;
    JUCE_DECLARE_NON_COPYABLE(Pipe)
};
}
