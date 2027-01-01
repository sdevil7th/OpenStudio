package org.openstudio.recorder;

import java.util.UUID;

/** One input and native writer for both Quick modes. A queued Android intent
 *  cannot reconstruct a permit after process death, or target a later take. */
final class QuickOwner {
    private static volatile QuickOwner current;
    private static int next;
    private enum Phase { REQUESTED, OPENING, RECORDING, STOPPING, FINISHED }
    private volatile Phase phase;
    private volatile int cause;
    final int generation;
    final String ticket = UUID.randomUUID().toString();

    private QuickOwner(boolean service) {
        phase = service ? Phase.REQUESTED : Phase.OPENING;
        if (++next == 0) ++next;
        generation = next;
    }

    static synchronized QuickOwner reserve(boolean service) {
        if (current != null) return null;
        current = new QuickOwner(service);
        return current;
    }

    static boolean busy() { return current != null; }

    synchronized boolean claim(String id) {
        if (current != this || phase != Phase.REQUESTED || !ticket.equals(id)) return false;
        phase = Phase.OPENING;
        return true;
    }

    synchronized boolean recording() {
        if (current != this || phase != Phase.OPENING) return false;
        phase = Phase.RECORDING;
        return true;
    }

    boolean stopping() { return phase == Phase.STOPPING || phase == Phase.FINISHED; }
    boolean live() { return phase == Phase.RECORDING; }

    // Leaving the Activity can keep an already running dry service alive.
    // It can never authorize opening a microphone from the background.
    int cause() { return cause; }

    synchronized boolean stop(boolean onlyIfOpening, int reason) {
        if (stopping() || (onlyIfOpening && live())) return false;
        cause = reason;
        phase = Phase.STOPPING;
        return true;
    }

    // Release only after native streams, writes and any receipt have finished.
    synchronized void release() {
        phase = Phase.FINISHED;
        synchronized (QuickOwner.class) {
            if (current == this) current = null;
        }
    }
}
