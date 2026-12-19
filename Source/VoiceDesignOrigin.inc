constexpr const char* designModelId="qwen3-tts-17b-design-cpu-v1";
constexpr const char* designRevision="5ecdb67327fd37bb2e042aab12ff7391903235d3";
constexpr const char* designPolicy="qwen-design-seed42-max250-v1";
juce::var validatedDesignOrigin(const juce::var& value)
{
    const auto hash=[](const juce::var& v){const auto s=v.toString();return v.isString()&&s.length()==64&&s.containsOnly("0123456789abcdef");};
    if(!value.isObject()||!value["version"].isInt()||static_cast<int>(value["version"])!=1||value["provider"].toString()!="qwen3-voice-design"
       ||value["modelRevision"].toString()!=designRevision||!hash(value["descriptionHash"])||!hash(value["sampleSha256"])
       ||!value["seed"].isInt()||static_cast<int>(value["seed"])!=42)fail("Invalid designed-voice origin.");
    identity(value["designId"]);auto result=object();for(const auto* key:{"version","provider","modelRevision","descriptionHash","sampleSha256","designId","seed"})put(result,key,value[key]);
    if (value.hasProperty("sampleLanguage") || value.hasProperty("scriptHash"))
    {
        if (VoiceCloning::languageTag(value["sampleLanguage"].toString()).isEmpty() || !hash(value["scriptHash"]))
            fail("Invalid original voice language or script identity.");
        put(result,"sampleLanguage",value["sampleLanguage"]); put(result,"scriptHash",value["scriptHash"]);
    }
    return result;
}
