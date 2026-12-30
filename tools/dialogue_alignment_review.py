"""Map an independently heard conversation to draft word marks on the saved script."""
import unicodedata


def token(word):
    return unicodedata.normalize("NFC", word).lower().replace("’", "'")


def prefix_lengths(script, heard):
    """Longest common subsequence lengths for each pair of prefixes (at most 64 words)."""
    table = [[0] * (len(heard) + 1) for _ in range(len(script) + 1)]
    for i, word in enumerate(script):
        for j, other in enumerate(heard):
            table[i + 1][j + 1] = (table[i][j] + 1 if word == other
                                    else max(table[i][j + 1], table[i + 1][j]))
    return table


def supported_positions(script, heard):
    """Keep adjacent words whose recording indices agree in every optimal word match."""
    n, m = len(script), len(heard)
    if not (3 <= n <= 64 and 3 <= m <= 64):
        return []
    forward = prefix_lengths(script, heard)
    total = forward[n][m]
    length = max(n, m)
    if total < 3 or total * 3 < length:
        return []
    reverse = prefix_lengths(script[::-1], heard[::-1])
    fixed = []
    for i, word in enumerate(script):
        # An equally good path that skips this occurrence makes it ambiguous.
        if any(forward[i][j] + reverse[n - i - 1][m - j] == total for j in range(m + 1)):
            continue
        places = [j for j, other in enumerate(heard) if word == other and
                  forward[i][j] + 1 + reverse[n - i - 1][m - j - 1] == total]
        # With a missing script prefix, Whisper's first decoded token can
        # be pinned to the start of the entire speech interval. It supplies
        # no acoustic boundary after the missing words.
        if len(places) == 1 and (places[0] != 0 or i == 0):
            fixed.append((i, places[0]))
    pairs = set(fixed)
    supported = [(i, j) for i, j in fixed if (i - 1, j - 1) in pairs or (i + 1, j + 1) in pairs]
    if len(supported) >= 3 and len(supported) * 5 >= 3 * length:
        return supported
    # A mostly misheard line can still contain a long, unambiguous phrase.
    # In this case only that phrase qualifies. Scattered short matches do not.
    phrases = []
    for i, j in supported:
        if not phrases or phrases[-1][-1] != (i - 1, j - 1):
            phrases.append([])
        phrases[-1].append((i, j))
    return [pair for phrase in phrases if len(phrase) >= 5 and 3 * len(phrase) >= length for pair in phrase]


def choose_conversational_spans(script_words, candidates, time_heard, language):
    """Time a supported independent transcript. Keep gaps blank and use one clock per draft."""
    draft = [{"word": word} for word in script_words]
    if language not in ("en", "es", "de"):
        return draft
    expected = [token(word) for word in script_words]
    alternatives = []
    distinct = dict.fromkeys(candidates[:2])
    hypotheses = [[token(word) for word in candidate.split()] for candidate in distinct]
    for candidate, heard in zip(distinct, hypotheses):
        positions = supported_positions(expected, heard)
        # If the independent decodes differ at one position in otherwise
        # identical speech, the supplied script cannot break that tie.
        for other in hypotheses:
            if len(heard) == len(other):
                differences = [j for j, (a, b) in enumerate(zip(heard, other)) if a != b]
                if len(differences) == 1:
                    positions = [(i, j) for i, j in positions if j != differences[0]]
        if positions:
            alternatives.append((candidate, heard, positions))
    # Stable sort retains the first independent hypothesis on equal support.
    for candidate, heard, positions in sorted(alternatives, key=lambda item: -len(item[2])):
        timing = time_heard(candidate)
        if not timing:
            continue
        if [token(row["word"]) for row in timing] != heard:
            raise ValueError("Word timing does not describe the decoded recording.")
        for script_index, audio_index in positions:
            row = timing[audio_index]
            draft[script_index].update(at=row["at"], confidence=row["confidence"])
        break
    return draft
