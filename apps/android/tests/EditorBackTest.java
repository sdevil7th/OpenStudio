package org.openstudio.recorder;

/** Exercise the real per-Activity Back gate without a WebView or a device. */
public final class EditorBackTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    public static void main(String[] args) {
        EditorBack owner = new EditorBack();
        EditorBack.Request sheet = owner.begin(10, 1000);
        check(sheet.script.endsWith("window.OpenStudioBack(1000)"));
        check(owner.begin(20, 1010) == null);
        check(owner.reply(sheet, 21, "\"dialog\"") == EditorBack.Result.CONSUMED);
        check(owner.reply(sheet, 22, "\"root\"") == EditorBack.Result.CONSUMED);

        EditorBack.Request stale = owner.begin(30, 1020);
        owner.retire(); // pause, navigation, destruction or newer interaction
        EditorBack.Request resumed = owner.begin(31, 1021);
        check(owner.reply(stale, 32, "\"root\"") == EditorBack.Result.CONSUMED);
        check(owner.reply(resumed, 33, "\"root\"") == EditorBack.Result.BACKGROUND);

        for (String value : new String[]{null, "null", "true", "root", "\"busy\"", "\"unknown\""}) {
            EditorBack.Request request = owner.begin(100, 1090);
            check(owner.reply(request, 101, value) == EditorBack.Result.WAIT);
        }
        EditorBack.Request slow = owner.begin(200, 1190);
        check(owner.reply(slow, 1700, "\"root\"") == EditorBack.Result.WAIT);
        EditorBack.Request missing = owner.begin(1800, 2790);
        EditorBack.Request retry = owner.begin(3300, 4290);
        check(retry != null && owner.reply(missing, 3301, "\"root\"") == EditorBack.Result.CONSUMED);
        check(owner.reply(retry, 3301, "\"root\"") == EditorBack.Result.BACKGROUND);
    }
}
