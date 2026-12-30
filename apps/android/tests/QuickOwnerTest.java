package org.openstudio.recorder;

public class QuickOwnerTest {
    static void check(boolean pass) {
        if (!pass) throw new AssertionError();
    }

    public static void main(String[] args) throws Exception {
        QuickOwner regular = QuickOwner.reserve(false);
        check(QuickOwner.busy() && QuickOwner.reserve(true) == null);
        check(!regular.claim(regular.ticket));
        regular.release();

        QuickOwner revoked = QuickOwner.reserve(true);
        check(!revoked.claim(null) && !revoked.claim("stale"));
        check(revoked.stop(true, 9));
        check(!revoked.claim(revoked.ticket) && !revoked.recording());
        check(QuickOwner.reserve(false) == null); // still sealing
        revoked.release();

        QuickOwner active = QuickOwner.reserve(true);
        check(active.generation != revoked.generation);
        check(!active.claim(revoked.ticket));
        check(active.claim(active.ticket) && !active.claim(active.ticket));
        check(active.recording() && active.live());
        check(!active.stop(true, 5)); // user explicitly armed continuation
        revoked.release();
        check(QuickOwner.reserve(false) == null);
        check(active.stop(false, 7) && active.stopping());
        check(!active.stop(false, 0) && active.cause() == 7);
        check(!active.recording());
        active.release();

        // UI pause races first complete worker block. Either a fully started
        // take continues, or the pending permit is irrevocably withdrawn.
        for (int i = 0; i < 200; i++) {
            QuickOwner session = QuickOwner.reserve(true);
            check(session.claim(session.ticket));
            Thread worker = new Thread(session::recording);
            worker.start();
            boolean ended = session.stop(true, 3);
            worker.join();
            check(ended != session.live());
            check(session.stopping() == ended);
            session.release();
        }
        check(!QuickOwner.busy());
    }
}
