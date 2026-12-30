#pragma once

namespace FrontendStartup
{
enum class State { idle, navigationStarted, bootStarted, ready, failed, timedOut };

// A detached editor reads its retained snapshot during mounting. Live updates
// are safe from boot-started, including the interval before root readiness.
constexpr bool canReceiveLiveSnapshot(State state) noexcept
{
    return state == State::bootStarted || state == State::ready;
}

// Reports use two asynchronous transports. A delayed initial report must not
// undo a terminal result or leave a ready detached window waiting on close.
inline bool acceptBootStarted(State& state, bool closing)
{
    if (closing || state == State::ready || state == State::failed || state == State::timedOut)
        return false;
    state = State::bootStarted;
    return true;
}
}
