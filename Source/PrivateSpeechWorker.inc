// Included by VoiceCloning.cpp. A one-shot private worker uses the same
// length-prefixed stdin record as Qwen. Only ASR returns private bytes.
#if !JUCE_WINDOWS
juce::var privateSpeechWorker(juce::StringArray args, const juce::File& report, const juce::var& request,
                              const std::atomic<bool>& cancelled, int limitMs, juce::String* transcript = nullptr)
{
    if (retirementFault.load()) fail("A previous speech worker did not retire. Restart the app.");
    if (cancelled.load()) fail("Local speech task cancelled.");
    const auto payload = juce::JSON::toString(request, true);
    const auto size = payload.getNumBytesAsUTF8();
    if (size == 0 || size > 8 * 1024 * 1024) fail("Invalid private speech request size.");
    const auto header = juce::String(static_cast<int>(size)) + "\n";
    int sockets[2];
    if (::socketpair(AF_UNIX, SOCK_STREAM, 0, sockets) != 0) fail("Cannot create a private speech channel.");
    const juce::ScopeGuard closeChannel{[&] {
        for (int fd : sockets) if (fd >= 0) ::close(fd);
    }};
    for (int fd : sockets)
        if (fd <= STDERR_FILENO || ::fcntl(fd, F_SETFD, FD_CLOEXEC) < 0)
            fail("Cannot isolate the private speech channel.");
   #if JUCE_MAC
    const int enabled = 1;
    if (::setsockopt(sockets[1], SOL_SOCKET, SO_NOSIGPIPE, &enabled, sizeof(enabled)) != 0)
        fail("Cannot configure the private speech channel.");
    constexpr int flags = MSG_DONTWAIT;
   #else
    constexpr int flags = MSG_DONTWAIT | MSG_NOSIGNAL;
   #endif
    args.add("--private-stdin");
    juce::StringPairArray environment;
    environment.set("HF_HUB_DISABLE_TELEMETRY","1");
    environment.set("GRADIO_ANALYTICS_ENABLED","False");
    OwnedChildProcess child;
    if (!child.start(args, 0, environment, sockets[0], 0, OwnedChildProcess::Priority::belowNormal))
        fail("The private speech worker could not start.");
    const juce::ScopeGuard retire{[&] {
        if (!child.retirementConfirmed() && !child.terminateAndWait(5000)) retirementFault.store(true);
    }};
    ::close(sockets[0]);
    sockets[0] = -1;
    const auto deadline = juce::Time::getMillisecondCounterHiRes() + limitMs;
    const auto check = [&] {
        if (cancelled.load()) fail("Local speech task cancelled.");
        if (juce::Time::getMillisecondCounterHiRes() >= deadline) fail("The private speech worker timed out.");
    };
    const auto send = [&](const char* data, size_t remaining) {
        while (remaining > 0)
        {
            check();
            const auto written = ::send(sockets[1], data, remaining, flags);
            if (written < 0 && errno == EINTR) continue;
            if (written < 0 && (errno == EAGAIN || errno == EWOULDBLOCK) && child.isRunning())
            {
                juce::Thread::sleep(5);
                continue;
            }
            if (written <= 0) fail("Could not deliver the private speech request.");
            data += written;
            remaining -= static_cast<size_t>(written);
        }
    };
    send(header.toRawUTF8(), header.getNumBytesAsUTF8());
    send(payload.toRawUTF8(), size);
    ::shutdown(sockets[1], SHUT_WR);
    // Each English draft is at most 1,000 UTF-16 code units. A public result
    // contains only the byte count. Never read secrets from stdout or stderr.
    juce::MemoryBlock bytes(4001, true);
    const juce::ScopeGuard erase{[&] { bytes.fillWith(0); }};
    auto* data = static_cast<char*>(bytes.getData());
    int total = 0;
    for (;;)
    {
        check();
        const bool running = child.isRunning();
        const auto count = ::recv(sockets[1], data + total, bytes.getSize() - static_cast<size_t>(total), MSG_DONTWAIT);
        if (count > 0)
        {
            total += static_cast<int>(count);
            if (!transcript || total > 4000) fail("Unexpected private speech reply.");
            continue;
        }
        if (count < 0 && errno == EINTR) continue;
        if (count < 0 && errno != EAGAIN && errno != EWOULDBLOCK) fail("Private speech channel failed.");
        if (!running) break;
        juce::Thread::sleep(20);
    }
    plain(report);
    if (!report.existsAsFile() || report.getSize() > 8192) fail("Missing or invalid local speech result.");
    const auto reply = juce::JSON::parse(report);
    if (child.getExitCode() != 0 || !static_cast<bool>(reply["success"]))
        fail(reply["error"].toString().isNotEmpty() ? reply["error"].toString() : "Local speech failed.");
    if (transcript)
    {
        if (total <= 0 || !reply["draftBytes"].isInt() || static_cast<int>(reply["draftBytes"]) != total
            || !juce::CharPointer_UTF8::isValidString(data, total))
            fail("Missing or invalid private transcription draft.");
        const auto words = juce::String::fromUTF8(data, total);
        if (words.getNumBytesAsUTF8() != static_cast<size_t>(total)) fail("Invalid private transcription text.");
        *transcript = transcriptText(words);
        if (transcript->isEmpty()) fail("No words were recognized. Enter the reference text manually.");
    }
    return reply;
}
#endif
