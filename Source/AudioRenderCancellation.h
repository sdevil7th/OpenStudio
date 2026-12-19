#pragma once

#include <atomic>

// Cancellation and final publication share one transition. The message thread
// can request cancellation without waiting for offline processing or a rename.
class AudioRenderCancellation
{
public:
    bool isRunning() const noexcept { return state.load() == State::running; }
    bool cancel() noexcept { return claim(State::cancelled); }
    bool beginPublication() noexcept { return claim(State::publishing); }
    void finish() noexcept { state.store(State::finished); }

private:
    enum class State { running, cancelled, publishing, finished };
    std::atomic<State> state{State::running};

    bool claim(State target) noexcept
    {
        auto expected = State::running;
        return state.compare_exchange_strong(expected, target);
    }
};
