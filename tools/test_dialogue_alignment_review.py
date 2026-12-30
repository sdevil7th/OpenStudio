import unittest

from dialogue_alignment_review import choose_conversational_spans, supported_positions


class ConversationalReviewTest(unittest.TestCase):
    def review(self, script, heard):
        def timing(text):
            return [dict(word=w, at=(i + 1) / 10, confidence=.8) for i, w in enumerate(text.split())]
        return choose_conversational_spans(script.split(), [heard], timing, "en")

    def test_substitution_stays_blank_and_positions_follow_heard_audio(self):
        words = self.review("we need your red bike back today", "we need your blue bike back today")
        self.assertEqual([w.get("at") for w in words], [.1, .2, .3, None, .5, .6, .7])

    def test_repeated_indistinguishable_occurrences_cannot_borrow_a_time(self):
        words = self.review("we will go go back to town", "we will go back to town")
        self.assertEqual([w.get("at") for w in words], [.1, .2, None, None, .4, .5, .6])

    def test_missing_script_prefix_does_not_assign_time_zero_to_a_later_word(self):
        words = self.review("then we will go back to town", "we will go back to town")
        self.assertEqual([w.get("at") for w in words], [None, None, .2, .3, .4, .5, .6])

    def test_rare_shared_phrase_in_unrelated_scripts_has_no_marks(self):
        self.assertFalse(supported_positions("we came from the other room".split(), "I came from a small village".split()))
        self.assertFalse(supported_positions("the other room".split(), "I came from the other room this morning after breakfast".split()))

    def test_a_long_unambiguous_phrase_can_survive_a_missing_tail(self):
        words = self.review("and there was just dust particles all over and it was", "there was just dust particles all over")
        self.assertEqual([i for i, w in enumerate(words) if "at" in w], [2, 3, 4, 5, 6, 7])
        self.assertFalse(supported_positions(("one two three four five " + "extra " * 18).split(),
                                              "one two three four five seven eight".split()))

    def test_singletons_and_extra_heard_words(self):
        words = self.review("we will go back to town today", "they will never go back to town now")
        self.assertFalse(any("at" in row for row in words))
        words = self.review("we will go back to town", "well we will go back to town")
        self.assertEqual([w["at"] for w in words], [.2, .3, .4, .5, .6, .7])

    def test_times_come_from_one_supported_decode_and_no_false_complete_source(self):
        heard = "go to town and stay"
        fallback = "go to town or stay"
        def time(candidate):
            return [] if candidate == heard else [dict(word=w, at=i / 4, confidence=.7)
                                                  for i, w in enumerate(candidate.split())]
        words = choose_conversational_spans("go to town for tea".split(), [heard, fallback], time, "en")
        self.assertEqual([w.get("at") for w in words], [0, .25, .5, None, None])
        with self.assertRaisesRegex(ValueError, "decoded recording"):
            choose_conversational_spans(heard.split(), [heard], lambda _: [dict(word="extra")], "en")

    def test_script_cannot_choose_between_conflicting_words_in_an_otherwise_identical_decode(self):
        candidates = ["please say it in Spanish", "please say it and Spanish"]
        for script in candidates:
            marked = choose_conversational_spans(script.split(), candidates,
                lambda text: [dict(word=w, at=i / 4, confidence=.9) for i, w in enumerate(text.split())], "en")
            self.assertNotIn("at", marked[3])
            self.assertTrue(all("at" in marked[i] for i in (0, 1, 2)))


if __name__ == "__main__":
    unittest.main()
