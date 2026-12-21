// Plain pronunciation substitutions and a deliberately small Windows SSML set.
// Never accept user-authored XML, URLs, lexicon files or provider instructions.
// Legacy one-word instructions targeted one unique ASCII word.
int stockWordIndex(const juce::String& line, const juce::String& word)
{
    const auto asciiLetter = [](juce::juce_wchar c) { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'); };
    int match = -1;
    for (int at = 0; at < line.length();)
    {
        if (!asciiLetter(line[at])) { ++at; continue; }
        const int first = at++;
        while (at < line.length() && asciiLetter(line[at])) ++at;
        if (line.substring(first, at) == word) { if (match >= 0) return -2; match = first; }
    }
    return match;
}

struct StockWordToken
{
    juce::String word;
    int occurrence, start;
};

std::vector<StockWordToken> stockWordTokens(const juce::String& text)
{
    // Match the editor's simple English words, including its boundary rules.
    const auto separators = juce::String::fromUTF8(reinterpret_cast<const char*>(
        u8" \t\r\n.,!?;:()[]{}\"\u201c\u201d\u00ab\u00bb\u2014\u2013/\u2026&<>"));
    const auto asciiLetter = [](juce::juce_wchar c) { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'); };
    std::vector<StockWordToken> tokens;
    std::map<juce::String, int> counts;
    const int length = text.length();
    for (int at = 0; at < length;)
    {
        if (!asciiLetter(text[at])) { ++at; continue; }
        const int first = at++;
        while (at < length && asciiLetter(text[at])) ++at;
        if (at - first > 40 || (first > 0 && !separators.containsChar(text[first - 1]))
            || (at < length && !separators.containsChar(text[at]))) continue;
        const auto word = text.substring(first, at);
        tokens.push_back({word, ++counts[word], first});
    }
    return tokens;
}

bool validStockIpa(const juce::var& raw)
{
    const auto inventory = juce::String::fromUTF8(reinterpret_cast<const char*>(u8"abcdefghijklmnopqrstuvwxyz\u0251\u00e6\u0250\u025b\u0259\u025a\u025d\u025c\u026a\u028a\u028c\u0254\u0252\u0261\u014b\u03b8\u00f0\u0283\u0292\u02a7\u02a4\u0279\u02c8\u02cc\u02d0."));
    const auto ipa = raw.toString();
    return raw.isString() && ipa.isNotEmpty() && ipa.length() <= 64 && ipa.containsOnly(inventory);
}

juce::var stockWordCues(const juce::var& raw, const juce::String& spoken)
{
    if (!raw.isArray() || raw.size() < 1 || raw.size() > 8) fail("Choose between one and eight word controls.");
    const auto tokens = stockWordTokens(spoken);
    std::map<int, juce::var> ordered;
    const auto integer = [](const juce::var& v) { return v.isInt() || v.isInt64(); };
    for (const auto& cue : *raw.getArray())
    {
        const auto word = cue["word"].toString();
        const auto occurrence = static_cast<juce::int64>(cue["occurrence"]);
        if (!cue.isObject() || !cue["word"].isString() || !integer(cue["occurrence"])) fail("Choose a word occurrence from the spoken cue.");
        for (const auto& property : cue.getDynamicObject()->getProperties())
        {
            const auto& name = property.name.toString();
            if (name != "word" && name != "occurrence" && name != "ipa" && name != "pauseAfterMs")
                fail("Unsupported word control for this voice.");
        }
        const auto token = std::find_if(tokens.begin(), tokens.end(), [&](const auto& t) { return t.word == word && t.occurrence == occurrence; });
        if (token == tokens.end() || ordered.count(token->start) != 0) fail("Choose each word occurrence once from the current spoken cue.");
        auto result = object();
        put(result, "word", word);
        put(result, "occurrence", token->occurrence);
        if (cue.hasProperty("ipa"))
        {
            if (!validStockIpa(cue["ipa"])) fail("Use the supported English IPA symbols for this word.");
            put(result, "ipa", cue["ipa"]);
        }
        if (cue.hasProperty("pauseAfterMs"))
        {
            const auto pause = static_cast<juce::int64>(cue["pauseAfterMs"]);
            if (!integer(cue["pauseAfterMs"]) || pause < 1 || pause > 2000) fail("Enter a word pause from 1 to 2000 ms.");
            put(result, "pauseAfterMs", static_cast<int>(pause));
        }
        if (!cue.hasProperty("ipa") && !cue.hasProperty("pauseAfterMs")) fail("Enter a pronunciation or a pause for this word.");
        ordered.emplace(token->start, result);
    }
    juce::Array<juce::var> result;
    for (const auto& entry : ordered) result.add(entry.second);
    return result;
}

juce::var speechScript(const juce::var& raw,const juce::String& text,const juce::String& provider)
{
    if(raw.isVoid())return {};
    const auto integer=[](const juce::var& v){return v.isInt()||v.isInt64();};
    const auto emphasis=raw["emphasis"].toString();
    const auto version = static_cast<juce::int64>(raw["version"]);
    if(!raw.isObject()||!integer(raw["version"])||(version!=1 && version!=2)||!raw["substitutions"].isArray()||raw["substitutions"].size()>64
       ||!juce::StringArray{"none","moderate","strong"}.contains(emphasis)||!integer(raw["pauseMs"])||static_cast<int>(raw["pauseMs"])<0||static_cast<int>(raw["pauseMs"])>2000)
        fail("Invalid speech delivery controls.");
    struct Entry{juce::String from,to;int occurrence;int count=0;};std::vector<Entry> entries;juce::StringArray keys;juce::Array<juce::var> substitutions;
    for(const auto& item:*raw["substitutions"].getArray())
    {
        const auto from=item["from"].toString(),to=item["to"].toString();
        const auto safe=[](const juce::String& s,int max){if(s.isEmpty()||s!=s.trim()||s.length()>max||s.containsAnyOf("<>"))return false;for(auto c:s)if(c<32)return false;return true;};
        const int occurrence=static_cast<int>(item["occurrence"]);
        if(item.hasProperty("occurrence")&&(!integer(item["occurrence"])||occurrence<1||occurrence>1000))
            fail("Invalid pronunciation occurrence.");
        const auto key=juce::String(occurrence)+":"+from;
        if(!item.isObject()||!item["from"].isString()||!item["to"].isString()||!safe(from,80)||!safe(to,120)||keys.contains(key))fail("Invalid pronunciation substitution.");
        keys.add(key);entries.push_back({from,to,occurrence});
        auto entry=object();put(entry,"from",from);put(entry,"to",to);
        if(occurrence)put(entry,"occurrence",occurrence);
        substitutions.add(entry);
    }
    std::stable_sort(entries.begin(),entries.end(),[](const Entry& a,const Entry& b){return a.from.length()>b.from.length();});
    juce::String spoken;for(int i=0;i<text.length();)
    {
        bool found=false;
        for(auto& entry:entries)if(text.substring(i).startsWith(entry.from))
        {
            const auto nth=++entry.count;
            auto replacement=entry.from;
            for(const auto& candidate:entries)if(candidate.from==entry.from)
            {
                if(candidate.occurrence==nth){replacement=candidate.to;break;}
                if(!candidate.occurrence)replacement=candidate.to;
            }
            spoken+=replacement;i+=entry.from.length();found=true;break;
        }
        if(!found)spoken+=juce::String::charToString(text[i++]);if(spoken.length()>4000)fail("Expanded speech exceeds the text limit.");
    }
    if(!raw["spokenText"].isString()||raw["spokenText"].toString()!=spoken||spoken.trim().isEmpty()||spoken.length()>SpeechCloneProvider::textLimit(provider)
       ||(SpeechCloneProvider::isClone(provider)&&(emphasis!="none"||static_cast<int>(raw["pauseMs"])!=0)))fail("The spoken preview or delivery controls do not match this provider.");
    auto script=object();put(script,"version",static_cast<int>(version));put(script,"substitutions",substitutions);put(script,"spokenText",spoken);put(script,"emphasis",emphasis);put(script,"pauseMs",raw["pauseMs"]);
    if (version == 2)
    {
        if (provider != "windows-local" || raw.hasProperty("phoneme")) fail("Word controls require a stock Windows voice.");
        put(script, "wordCues", stockWordCues(raw["wordCues"], spoken));
        return script;
    }
    if (raw.hasProperty("wordCues")) fail("Invalid speech word controls version.");
    if (raw.hasProperty("phoneme"))
    {
        const auto p = raw["phoneme"];
        const auto word = p["word"].toString(), ipa = p["ipa"].toString();
        if (provider != "windows-local" || !p.isObject() || !p["word"].isString() || !p["ipa"].isString()
            || word.isEmpty() || word.length() > 40 || !word.containsOnly("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")) fail("Choose an English word for this stock pronunciation.");
        if (!validStockIpa(p["ipa"]))
            fail("Use the supported English IPA symbols for this word.");
        if (stockWordIndex(spoken, word) < 0) fail("The pronunciation word must occur exactly once in the spoken text.");
        auto normalized = object(); put(normalized,"word",word); put(normalized,"ipa",ipa); put(script,"phoneme",normalized);
    }
    return script;
}
void addStockBreak(juce::XmlElement& parent, int milliseconds)
{
    auto* pause = parent.createNewChildElement("break");
    pause->setAttribute("time", juce::String(milliseconds) + "ms");
}

void addStockText(juce::XmlElement& parent, const juce::String& text, int linePause)
{
    // Preserve line breaks even if a targeted word is at the start of the next line.
    int first = 0;
    for (int i = 0, length = text.length(); i < length; ++i)
    {
        if (text[i] != '\r' && text[i] != '\n') continue;
        if (i > first) parent.addTextElement(text.substring(first, i));
        if (linePause > 0) addStockBreak(parent, linePause);
        else parent.addTextElement("\n");
        if (text[i] == '\r' && i + 1 < length && text[i + 1] == '\n') ++i;
        first = i + 1;
    }
    if (first < text.length()) parent.addTextElement(text.substring(first));
}

void addStockPhoneme(juce::XmlElement& parent, const juce::String& word, const juce::String& ipa)
{
    auto* phoneme = parent.createNewChildElement("phoneme");
    phoneme->setAttribute("alphabet", "ipa");
    phoneme->setAttribute("ph", ipa);
    phoneme->addTextElement(word);
}

[[maybe_unused]] juce::String stockSpeechSsml(const juce::var& script,const juce::String& language)
{
    juce::XmlElement root("speak");root.setAttribute("version","1.0");root.setAttribute("xmlns","http://www.w3.org/2001/10/synthesis");root.setAttribute("xml:lang",language);
    auto* parent=&root;
    if(script["emphasis"].toString()!="none"){parent=root.createNewChildElement("emphasis");parent->setAttribute("level",script["emphasis"].toString());}
    const auto spoken = script["spokenText"].toString();
    const auto linePause = static_cast<int>(script["pauseMs"]);
    const auto phoneme = script["phoneme"];
    if ((phoneme.isObject() || script.hasProperty("wordCues")) && !language.equalsIgnoreCase("en-US"))
        fail("Word controls require an English (United States) voice.");
    int next = 0;
    if (const auto* cues = script["wordCues"].getArray())
    {
        const auto tokens = stockWordTokens(spoken);
        auto token = tokens.begin();
        for (const auto& cue : *cues)
        {
            token = std::find_if(token, tokens.end(), [&](const auto& t) {
                return t.word == cue["word"].toString() && t.occurrence == static_cast<int>(cue["occurrence"]);
            });
            if (token == tokens.end()) fail("This word control no longer matches the spoken cue.");
            addStockText(*parent, spoken.substring(next, token->start), linePause);
            if (cue.hasProperty("ipa")) addStockPhoneme(*parent, token->word, cue["ipa"].toString());
            else parent->addTextElement(token->word);
            if (cue.hasProperty("pauseAfterMs")) addStockBreak(*parent, static_cast<int>(cue["pauseAfterMs"]));
            next = token->start + token->word.length();
            ++token;
        }
    }
    else if (phoneme.isObject())
    {
        const auto word = phoneme["word"].toString();
        const int at = stockWordIndex(spoken, word);
        if (at < 0) fail("The pronunciation word must occur exactly once in the spoken text.");
        addStockText(*parent, spoken.substring(0, at), linePause);
        addStockPhoneme(*parent, word, phoneme["ipa"].toString());
        next = at + word.length();
    }
    addStockText(*parent, spoken.substring(next), linePause);
    return root.toString(juce::XmlElement::TextFormat().singleLine());
}
