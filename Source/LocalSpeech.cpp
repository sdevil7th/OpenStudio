#include <algorithm>
#include "LocalSpeech.h"
#include "ProductionDataRoot.h"
#include "VoiceCloning.h"
#include "SpeechCloneProvider.h"
#include "SpeechTimingFit.h"
#include "ProjectFileStore.h"
#include "ProjectMedia.h"
#include <cmath>
#include <map>
#include <stdexcept>
#if JUCE_WINDOWS
 #include <winrt/Windows.Foundation.h>
 #include <winrt/Windows.Foundation.Collections.h>
 #include <winrt/Windows.Media.Core.h>
 #include <winrt/Windows.Media.SpeechSynthesis.h>
 #include <winrt/Windows.Storage.Streams.h>
#endif

namespace
{
juce::var object() { return juce::var(new juce::DynamicObject()); }
void put(juce::var& value, const char* key, const juce::var& item) { value.getDynamicObject()->setProperty(key, item); }
[[noreturn]] void fail(const juce::String& message) { throw std::runtime_error(message.toStdString()); }
juce::String identity(const juce::var& value)
{
    const auto id=value.toString().toLowerCase();
    if ((id.length()!=32&&id.length()!=36)||id.removeCharacters("-").length()!=32||!id.containsOnly("0123456789abcdef-")) fail("Invalid speech request/project identity.");
    return id;
}
juce::File defaultRoot() { return OpenStudioProductionData::directory("Speech"); }
juce::File projectFolder(const juce::File& root,const juce::var& options)
{
    const auto file=root.getChildFile(identity(options["projectId"]));
    if(root.isSymbolicLink()||file.isSymbolicLink())fail("Speech history cannot use linked directories.");
    return file;
}
juce::File jobFolder(const juce::File& root,const juce::var& options)
{
    const auto folder=projectFolder(root,options).getChildFile(identity(options["requestId"]));
    if(folder.isSymbolicLink())fail("Invalid speech history directory.");return folder;
}
constexpr int maxSpeechRequests = 2048;
juce::var summaryOf(const juce::var& job)
{
    auto summary=object();
    for (const auto* key : {"requestId","projectId","state","text","voiceName","provider","language","error","createdAt"}) put(summary,key,job[key]);
    put(summary,"cueId",job["cue"]["id"]);
    return summary;
}
void cacheSummary(const juce::File& folder,const juce::var& job)
{
    const auto summary=folder.getChildFile("summary.json");
    if (!summary.isSymbolicLink()) ProjectFileStore::saveJsonDocument(summary,juce::JSON::toString(summaryOf(job)));
}
void save(const juce::File& folder,const juce::var& job)
{
    if(!ProjectFileStore::saveJsonDocument(folder.getChildFile("job.json"),juce::JSON::toString(job)))fail("Speech history could not be saved. Recheck its retained audio before retrying.");
    cacheSummary(folder,job);
}
juce::var read(const juce::File& folder,const juce::String& projectId)
{
    const auto file=folder.getChildFile("job.json");
    if(folder.isSymbolicLink()||file.isSymbolicLink()||!file.existsAsFile()||file.getSize()>131072)fail("Speech request history is missing or invalid.");
    auto job=juce::JSON::parse(file);
    if(!job.isObject()||static_cast<int>(job["version"])!=1||identity(job["requestId"])!=folder.getFileName()
       ||job["projectId"].toString()!=projectId||(job["provider"].toString()!="windows-local"&&!SpeechCloneProvider::isClone(job["provider"].toString())))fail("Speech history belongs to another request/project.");
    return job;
}
#include "LocalSpeechScript.inc"
void probe(const juce::File& file,juce::var& job)
{
    if (job.hasProperty("script"))
    {
        const auto script = speechScript(job["script"], job["text"].toString(), job["provider"].toString());
        if ((script.hasProperty("wordCues") || script.hasProperty("phoneme")) && !job["language"].toString().equalsIgnoreCase("en-US"))
            fail("These word controls require an English (United States) voice.");
        put(job, "script", script);
    }
    if(!file.existsAsFile()||file.isSymbolicLink()||file.getSize()>16*1024*1024)fail("The generated speech file is missing, linked or oversized.");
    const auto hash=juce::SHA256(file).toHexString();
    if(job["sha256"].toString().isNotEmpty()&&job["sha256"].toString()!=hash)fail("The generated speech file changed. Keep a separate recording instead of reusing this request.");
    auto input=file.createInputStream();if(!input||input->failedToOpen())fail("The generated speech file could not be opened.");
    juce::WavAudioFormat wav;std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(input.release(),true));
    if(!reader||reader->sampleRate<8000||reader->sampleRate>48000||reader->numChannels<1||reader->numChannels>2||reader->lengthInSamples<=0
       ||reader->lengthInSamples>reader->sampleRate*60)fail(juce::String::fromUTF8("Speech output must be a mono/stereo WAV at 8–48 kHz and at most 60 seconds."));
    juce::AudioBuffer<float> block(static_cast<int>(reader->numChannels),4096);float peak=0;
    for(juce::int64 first=0;first<reader->lengthInSamples;first+=4096)
    {
        const int n=static_cast<int>(std::min<juce::int64>(4096,reader->lengthInSamples-first));
        if(!reader->read(&block,0,n,first,true,true))fail("Generated speech could not be decoded.");
        for(int c=0;c<block.getNumChannels();++c)for(int i=0;i<n;++i){const auto sample=block.getSample(c,i);if(!std::isfinite(sample))fail("Speech output contains nonfinite audio.");peak=juce::jmax(peak,std::abs(sample));}
    }
    if(peak<.000001f)fail("The speech engine returned silent audio.");
    const auto provider=job["provider"].toString();
    const auto clonePolicy=SpeechCloneProvider::qwenPolicy(job["clone"]);
    const auto assignedLanguage=job["cue"]["assignment"]["language"].toString().toLowerCase();
    const auto tag=VoiceCloning::languageTag(provider,job["language"].toString());
    if(SpeechCloneProvider::isClone(provider)&&assignedLanguage.isNotEmpty()&&assignedLanguage!="und"&&assignedLanguage.upToFirstOccurrenceOf("-",false,false)!=tag)fail("Cloning output does not match the captured dialogue language.");
    if(const auto* pack = SpeechCloneProvider::indic(provider))
    {
        const auto modelRevision = job["modelRevision"].toString();
        const auto& reference = job["clone"];
        const auto referenceId = reference["id"].toString(), audioHash = reference["sha256"].toString();
        const auto& transcript = reference["transcript"];
        const auto transcriptHash = transcript["sha256"].toString();
        if (reference.hasProperty("transcript")
            && (!transcript.isObject() || static_cast<int>(transcript["version"])!=1
                || !(transcript["revision"].isInt() || transcript["revision"].isInt64()) || static_cast<juce::int64>(transcript["revision"]) < 1
                || static_cast<juce::int64>(transcript["revision"]) > 1000000000 || !SpeechCloneProvider::validTranscriptLanguage(transcript["language"].toString())
                || !transcript["sha256"].isString() || (transcriptHash.isNotEmpty() && (transcriptHash.length()!=64 || !transcriptHash.containsOnly("0123456789abcdef")))
                || transcript.hasProperty("text")))
            fail("The protected transcript metadata for this speech take is invalid.");
        if (tag.isEmpty() || modelRevision!=pack->revision
            || referenceId.length()!=32 || !referenceId.containsOnly("0123456789abcdef") || referenceId!=job["voiceId"].toString()
            || audioHash.length()!=64 || !audioHash.containsOnly("0123456789abcdef")
            || !job["completed"].isBool() || !static_cast<bool>(job["completed"])
            || !SpeechCloneProvider::validIndicPolicy(*pack, job["language"].toString(), reference, job["generationPolicy"])
            || reader->numChannels!=1 || reader->sampleRate!=24000 || (pack->needsTranscript && transcriptHash.isEmpty()))
            fail("This speech take lacks matching model, language, completion or audio metadata.");
    }
    if(job["provider"].toString()=="qwen3-local"&&(reader->sampleRate!=24000||reader->numChannels!=1||reader->lengthInSamples>=reader->sampleRate*20||!job["endOfSpeech"].isBool()||!static_cast<bool>(job["endOfSpeech"])
        ||VoiceCloning::languageTag(job["language"].toString()).isEmpty()||job["generationPolicy"].toString()!=clonePolicy))fail("Cloned speech must have matching reference mode, confirmed end-of-speech, mono 24 kHz and be shorter than 20 seconds.");
    put(job,"duration",static_cast<double>(reader->lengthInSamples)/reader->sampleRate);put(job,"sampleRate",reader->sampleRate);
    if (const auto* onsets = job["wordOnsets"].getArray())
        if (onsets->isEmpty() || static_cast<double>(onsets->getLast()["at"]) >= static_cast<double>(job["duration"]))
            job.getDynamicObject()->removeProperty("wordOnsets");
    put(job,"channels",static_cast<int>(reader->numChannels));put(job,"sha256",hash);put(job,"filePath",file.getFullPathName());
}
juce::var captureSpeechCue(const juce::var& cue)
{
    auto captured=object();for(const auto* key:{"id","start","end","text","kind","voiceId"})put(captured,key,cue[key]);
    if(cue["dialogue"].isObject())
    {
        auto assignment=object();put(assignment,"characterId",cue["dialogue"]["characterId"]);put(assignment,"language",cue["dialogue"]["language"]);put(captured,"assignment",assignment);
    }
    return captured;
}
juce::var reconcile(const juce::File& folder,juce::var job,bool verify)
{
    const auto state=job["state"].toString();
    juce::InterProcessLock lock("OpenStudio-speech-"+folder.getFileName());
    if(state=="running"||state=="interrupted"||state=="error")
    {
        if(lock.enter(0))
        {
            const juce::ScopeGuard unlock{[&]{lock.exit();}};
            const auto file=folder.getChildFile("audio.wav");
            if(file.existsAsFile()) { probe(file,job);put(job,"state","recovered");put(job,"error","");save(folder,job); }
            else if(state=="running"){put(job,"state","interrupted");put(job,"error","The app stopped before this speech request published audio. Generate again explicitly.");save(folder,job);}
        }
    }
    if(verify)
    {
        if(job["state"].toString()!="done"&&job["state"].toString()!="recovered")fail("This speech request has no completed audio to adopt.");
        probe(folder.getChildFile("audio.wav"),job);
    }
    return job;
}
#include "LocalSpeechFit.inc"
#include "LocalSpeechRepair.inc"
#if JUCE_WINDOWS
using namespace winrt::Windows::Media::SpeechSynthesis;
struct Apartment
{
    Apartment(){winrt::init_apartment(winrt::apartment_type::multi_threaded);}
    ~Apartment(){winrt::uninit_apartment();}
};
juce::String string(const winrt::hstring& value){return juce::String(value.c_str());}
void captureWordOnsets(const SpeechSynthesisStream& stream, juce::var& job)
{
    using winrt::Windows::Media::Core::SpeechCue;
    for (const auto& track : stream.TimedMetadataTracks())
    {
        if (track.Label() != L"SpeechWord") continue;
        const auto cues = track.Cues();
        if (cues.Size() == 0 || cues.Size() > 512) return;
        juce::Array<juce::var> words;
        double previous = -1.0;
        for (const auto& media : cues)
        {
            const auto cue = media.try_as<SpeechCue>();
            if (!cue) return;
            // WinRT reports zero durations. Keep only actual starts in the generated stream.
            const double at = static_cast<double>(media.StartTime().count()) / 10000000.0;
            const auto word = string(cue.Text()).trim();
            if (word.isEmpty() || word.length() > 1000 || at < 0.0 || at <= previous || at >= 60.0) return;
            auto entry = object();
            put(entry, "word", word);
            put(entry, "at", at);
            words.add(entry);
            previous = at;
        }
        put(job, "wordOnsets", words);
        return;
    }
}
template<class Operation> void wait(Operation& operation,const std::atomic<bool>& cancelled,double began)
{
    while(operation.Status()==winrt::Windows::Foundation::AsyncStatus::Started)
    {
        if(cancelled.load()||juce::Time::getMillisecondCounterHiRes()-began>90000){operation.Cancel();fail(cancelled.load()?"Speech task cancelled.":"The installed speech engine exceeded 90 seconds.");}
        juce::Thread::sleep(20);
    }
    if(cancelled.load()){operation.Cancel();fail("Speech task cancelled.");}
}
#endif
juce::var voices()
{
    auto result=object();put(result,"success",true);juce::Array<juce::var> list;
#if JUCE_WINDOWS
    Apartment apartment;
    const auto defaultVoice=SpeechSynthesizer::DefaultVoice();const auto defaultId=defaultVoice?defaultVoice.Id():winrt::hstring();
    for(const auto& voice:SpeechSynthesizer::AllVoices())
    {
        if(list.size()>=128)break;auto entry=object();put(entry,"id",string(voice.Id()));put(entry,"name",string(voice.DisplayName()));
        put(entry,"language",string(voice.Language()));put(entry,"isDefault",voice.Id()==defaultId);put(entry,"gender",voice.Gender()==VoiceGender::Female?"female":"male");list.add(entry);
    }
#endif
    put(result,"available",!list.isEmpty());put(result,"voices",list);
    put(result,"reason",list.isEmpty()?"Local stock speech needs Windows with an installed Microsoft speech voice. Cloning uses its separate setup.":"");return result;
}
juce::MemoryBlock generate(const juce::String& text,const juce::String& voiceId,double rate,double pitch,const juce::String& language,juce::var& job,const std::atomic<bool>& cancelled)
{
#if JUCE_WINDOWS
    Apartment apartment;SpeechSynthesizer synth;
    const juce::ScopeGuard close{[&]()noexcept{try{synth.Close();}catch(...){}}};bool found=false;
    for(const auto& voice:SpeechSynthesizer::AllVoices())if(string(voice.Id())==voiceId){synth.Voice(voice);put(job,"voiceName",string(voice.DisplayName()));put(job,"language",string(voice.Language()));found=true;break;}
    if(!found)fail("The selected Microsoft speech voice is no longer installed. Refresh voices and choose one explicitly.");
    if(language.isNotEmpty()&&job["language"].toString()!=language)fail("The selected voice language changed. Refresh installed voices.");
    const auto assigned=job["cue"]["assignment"]["language"].toString().toLowerCase();
    if(assigned.isNotEmpty()&&assigned!="und"&&assigned.upToFirstOccurrenceOf("-",false,false)!=job["language"].toString().toLowerCase().upToFirstOccurrenceOf("-",false,false))fail("The selected voice does not match the saved dialogue language.");
    synth.Options().SpeakingRate(rate);synth.Options().AudioPitch(pitch);
    synth.Options().IncludeWordBoundaryMetadata(true);
    const auto began=juce::Time::getMillisecondCounterHiRes();
    auto operation=job.hasProperty("script")?synth.SynthesizeSsmlToStreamAsync(stockSpeechSsml(job["script"],job["language"].toString()).toWideCharPointer()):synth.SynthesizeTextToStreamAsync(text.toWideCharPointer());wait(operation,cancelled,began);
    auto stream=operation.GetResults();const juce::ScopeGuard closeStream{[&]()noexcept{try{stream.Close();}catch(...){}}};
    if(stream.Size()==0||stream.Size()>16*1024*1024)fail("The speech stream exceeds 16 MiB or is empty.");
    captureWordOnsets(stream, job);
    winrt::Windows::Storage::Streams::DataReader reader(stream.GetInputStreamAt(0));const juce::ScopeGuard closeReader{[&]()noexcept{try{reader.Close();}catch(...){}}};
    const auto size=static_cast<uint32_t>(stream.Size());auto loaded=reader.LoadAsync(size);wait(loaded,cancelled,began);
    if(loaded.GetResults()!=size)fail("The speech engine returned an incomplete stream.");
    std::vector<uint8_t> bytes(size);reader.ReadBytes(bytes);return juce::MemoryBlock(bytes.data(),bytes.size());
#else
    juce::ignoreUnused(text,voiceId,rate,pitch,language,job,cancelled);fail("Local stock speech is available on Windows only. Cloning uses its separate setup.");
#endif
}
juce::var synthesizeAt(const juce::File& root,const juce::var& options,const std::atomic<bool>& cancelled,VoiceCloning::BatchSession* batch=nullptr)
{
    const auto provider=options.hasProperty("provider")?options["provider"].toString():juce::String("windows-local");
    const bool clone=SpeechCloneProvider::isClone(provider);
    if(provider!="windows-local"&&!clone)fail("Unsupported speech provider.");
    const auto text=options["text"].toString().trim(),voiceId=options["voiceId"].toString();const double rate=static_cast<double>(options["rate"]);
    const auto cue=options["cue"];const double start=static_cast<double>(cue["start"]),end=static_cast<double>(cue["end"]);
    const auto numeric=[](const juce::var& v){return v.isInt()||v.isInt64()||v.isDouble();};
    const bool narration=options.hasProperty("narration");
    if(narration && (options.hasProperty("cue") || !options["narration"]["paragraphId"].isString() || identity(options["narration"]["paragraphId"]).isEmpty())) fail("Invalid standalone narration paragraph.");
    if(!options["text"].isString()||text.isEmpty()||text.length()>SpeechCloneProvider::textLimit(provider))
        fail(juce::String::fromUTF8("Enter 1–")+juce::String(SpeechCloneProvider::textLimit(provider))+" characters for the selected speech provider.");
    if(voiceId.isEmpty()||voiceId.length()>2048||!std::isfinite(rate)||rate<.75||rate>1.5
       ||!numeric(options["rate"]) || (!narration && (!cue.isObject()||cue["kind"].toString()!="speech"||cue["text"].toString().trim()!=text||cue["id"].toString().isEmpty()||cue["id"].toString().length()>128
       ||!numeric(cue["start"])||!numeric(cue["end"])||!numeric(options["rate"])||!cue["voiceId"].isString()||cue["voiceId"].toString().length()>128
       ||!std::isfinite(start)||!std::isfinite(end)||start<0||end>86400||end<=start)))fail("Review the speech source, selected voice and speaking rate.");
    const double pitch=options.hasProperty("pitch")?static_cast<double>(options["pitch"]):1;
    const auto language=options.hasProperty("language")?options["language"].toString():(provider=="qwen3-local"?juce::String("English"):juce::String());
    if((options.hasProperty("pitch")&&!numeric(options["pitch"]))||!std::isfinite(pitch)||pitch<.8||pitch>1.2
        ||(clone&&(pitch!=1||rate!=1||VoiceCloning::languageTag(provider,language).isEmpty()||voiceId!=options["referenceId"].toString()))
        ||(options.hasProperty("language")&&!options["language"].isString())||language.length()>100)fail("Unsupported speech pitch or language control for this adapter.");
    const auto assigned=cue["dialogue"]["language"].toString().toLowerCase();
    if(clone&&assigned.isNotEmpty()&&assigned!="und"&&assigned.upToFirstOccurrenceOf("-",false,false)!=VoiceCloning::languageTag(provider,language))fail("The selected cloning output language does not match the saved dialogue label.");
    const auto script=speechScript(options["script"],text,provider);
    const auto project=projectFolder(root,options),folder=jobFolder(root,options);const auto requestId=identity(options["requestId"]);
    juce::InterProcessLock lock("OpenStudio-speech-"+requestId);if(!lock.enter(0))fail("This speech request is still running.");const juce::ScopeGuard unlock{[&]{lock.exit();}};
    if(folder.exists())fail("This speech request already has history. Recheck it before generating a new request.");
    juce::InterProcessLock admission("OpenStudio-speech-project-"+identity(options["projectId"]));
    if(!admission.enter(0))fail("Another app is preparing speech history for this project. Retry after it finishes.");
    bool admissionHeld=true;const juce::ScopeGuard releaseAdmission{[&]{if(admissionHeld)admission.exit();}};
    int count=0;for(const auto& entry:project.findChildFiles(juce::File::findDirectories,false))if(entry.getChildFile("job.json").existsAsFile())++count;
    if(count>=maxSpeechRequests)fail("This project has 2048 speech requests. Forget a history entry to make room; its audio will remain available.");
    if(folder.createDirectory().failed())fail("Could not create the local speech request folder.");
    auto capturedCue=captureSpeechCue(cue);
    auto job=object();put(job,"version",1);put(job,"provider",provider);put(job,"requestId",requestId);put(job,"projectId",identity(options["projectId"]));
    put(job,"state","running");put(job,"text",text);put(job,"voiceId",voiceId);put(job,"voiceName","");put(job,"language","");put(job,"rate",rate);
    if(!script.isVoid())put(job,"script",script);
    if(options.hasProperty("pitch"))put(job,"pitch",pitch);
    if(narration){auto origin=object();put(origin,"paragraphId",identity(options["narration"]["paragraphId"]));put(job,"narration",origin);}else put(job,"cue",capturedCue);
    put(job,"createdAt",juce::Time::currentTimeMillis());put(job,"error","");save(folder,job);
    admission.exit();admissionHeld=false;
    try
    {
        if(cancelled.load())fail("Speech task cancelled before synthesis.");
        const auto bytes=clone?VoiceCloning::generate(options,job,folder,cancelled,batch):generate(text,voiceId,rate,pitch,language,job,cancelled);save(folder,job);
        juce::TemporaryFile staged(folder.getChildFile("audio.wav"));
        auto output=staged.getFile().createOutputStream();if(!output)fail("Speech audio output could not be opened.");
        const bool written=output->write(bytes.getData(),bytes.getSize());output->flush();const bool flushed=output->getStatus().wasOk();output.reset();
        if(!written||!flushed||staged.getFile().getSize()!=static_cast<juce::int64>(bytes.getSize())
           ||juce::SHA256(staged.getFile()).toHexString()!=juce::SHA256(bytes).toHexString())fail("Speech audio could not be written completely. Check available disk space.");
        probe(staged.getFile(),job);
        if(cancelled.load())fail("Speech task cancelled before audio publication.");
        if(!staged.overwriteTargetFileWithTemporary())fail("Speech audio publication failed.");
        put(job,"filePath",folder.getChildFile("audio.wav").getFullPathName());put(job,"state","done");save(folder,job);
        auto result=object();put(result,"success",true);put(result,"published",true);put(result,"job",job);return result;
    }
    catch(...)
    {
        const auto failure=std::current_exception();juce::String error="Speech engine failed.";
        try { std::rethrow_exception(failure); }
#if JUCE_WINDOWS
        catch(const winrt::hresult_error& e){error=string(e.message());}
#endif
        catch(const std::exception& e){error=juce::String::fromUTF8(e.what());}catch(...){}
        put(job,"state",cancelled.load()?"cancelled":"error");put(job,"error",error);
        try{save(folder,job);}catch(...){}fail(error+" The request remains in local speech history; recheck before retrying.");
    }
}
#include "LocalSpeechBatch.inc"
juce::var libraryAt(const juce::File& root,const juce::String& action,const juce::var& options)
{
    if(action.startsWith("speechBatch"))return batchLibraryAt(root,action,options);
    if(action.startsWith("speechClone")||action.startsWith("speechDesign")||action=="speechAlignmentVerify"||action=="speechAlignmentInspect")return VoiceCloning::library(action,options);
    if(action=="speechVoices")return voices();
    const auto project=projectFolder(root,options);const auto projectId=identity(options["projectId"]);auto result=object();put(result,"success",true);
    if(action=="speechHistory")
    {
        const int limit=options.hasProperty("pageSize")?static_cast<int>(options["pageSize"]):64;
        if (limit<1 || limit>64) fail("Invalid speech history page size.");
        const auto cursor=options["cursor"].toString(), cue=options["cueId"].toString();
        std::map<juce::String,juce::File,std::greater<juce::String>> ordered;
        for(const auto& folder:project.findChildFiles(juce::File::findDirectories,false)) {
            const auto journal=folder.getChildFile("job.json");
            if(folder.isSymbolicLink() || journal.isSymbolicLink() || !journal.existsAsFile()) continue;
            const auto key=juce::String(folder.getCreationTime().toMilliseconds()).paddedLeft('0',16)+"-"+folder.getFileName();
            if(cursor.isEmpty() || key<cursor) ordered.emplace(key,folder);
        }
        juce::Array<juce::var> jobs;
        juce::String last;
        for(const auto& [key,folder]:ordered) {
            const auto cache=folder.getChildFile("summary.json"), journal=folder.getChildFile("job.json");
            juce::var summary;
            if(!cache.isSymbolicLink() && cache.existsAsFile() && cache.getSize()<32768 && cache.getLastModificationTime()>=journal.getLastModificationTime())
                summary=juce::JSON::parse(cache);
            if(summary["requestId"].toString()!=folder.getFileName() || summary["projectId"].toString()!=projectId ||
               !summary["state"].isString() || !summary["text"].isString()) {
                const auto job=read(folder,projectId);
                summary=summaryOf(job);cacheSummary(folder,job);
            }
            if(cue.isNotEmpty() && summary["cueId"].toString()!=cue) continue;
            if(summary["state"].toString()=="running" || summary["state"].toString()=="interrupted" || summary["state"].toString()=="error")
                summary=summaryOf(reconcile(folder,read(folder,projectId),false));
            const bool inputs=static_cast<bool>(options["completedInputs"]);
            if(inputs && (summary["cueId"].toString().isEmpty() || (summary["state"].toString()!="done" && summary["state"].toString()!="recovered") || !folder.getChildFile("audio.wav").existsAsFile()))continue;
            if(jobs.size()==limit) {put(result,"nextCursor",last);break;}
            jobs.add(!inputs && options.hasProperty("pageSize")?summary:read(folder,projectId)); last=key;
        }
        put(result,"jobs",jobs);return result;
    }
    const auto folder=jobFolder(root,options);auto job=read(folder,projectId);
    if(action=="speechGet"){put(result,"job",reconcile(folder,job,true));return result;}
    if(action=="speechForget")
    {
        juce::InterProcessLock lock("OpenStudio-speech-"+folder.getFileName());if(!lock.enter(0))fail("Finish or cancel this speech request first.");const juce::ScopeGuard unlock{[&]{lock.exit();}};
        if(!folder.getChildFile("job.json").deleteFile())fail("Speech history could not be removed.");return result; // Audio is retained for project/Undo references.
    }
    fail("Unknown speech history action.");
}
}

juce::var LocalSpeech::library(const juce::String& action,const juce::var& options)
{
    try{return libraryAt(defaultRoot(),action,options);}
#if JUCE_WINDOWS
    catch(const winrt::hresult_error& e){auto result=object();put(result,"success",false);put(result,"error",string(e.message()));return result;}
#endif
    catch(const std::exception& e){auto result=object();put(result,"success",false);put(result,"error",juce::String::fromUTF8(e.what()));return result;}
}
juce::var LocalSpeech::repair(const juce::var& options,const std::atomic<bool>& cancelled){return repairAt(defaultRoot(),options,cancelled);}
juce::var LocalSpeech::fit(const juce::var& options,const std::atomic<bool>& cancelled){return fitAt(defaultRoot(),options,cancelled);}
juce::var LocalSpeech::synthesize(const juce::var& options,const std::atomic<bool>& cancelled){return synthesizeAt(defaultRoot(),options,cancelled);}
juce::var LocalSpeech::batch(const juce::var& options,const std::atomic<bool>& cancelled){return runBatchAt(defaultRoot(),options,cancelled);}

juce::var LocalSpeech::regression(const juce::File& directory, bool sceneScale)
{
    juce::Array<juce::var> checks;auto result=object();bool passed=true;
    const auto check=[&](const char* name,bool pass){auto item=object();put(item,"name",name);put(item,"pass",pass);checks.add(item);passed=passed&&pass;};
    try
    {
        directory.createDirectory();const auto catalog=voices();put(result,"catalog",catalog);
#if JUCE_WINDOWS
        const auto rejected=[&](const std::function<void()>& fn){try{fn();return false;}catch(...){return true;}};
        check("speech_real_installed_voice_available",static_cast<bool>(catalog["available"]));
        if(!static_cast<bool>(catalog["available"]))fail("No installed Microsoft voice for the real-output fixture.");
        auto options=juce::JSON::parse(R"({"projectId":"11111111-1111-4111-8111-111111111111","requestId":"22222222-2222-4222-8222-222222222222","text":"Open Studio speech check. One, two, three.","rate":1,"cue":{"id":"cue","start":1,"end":11,"kind":"speech","text":"Open Studio speech check. One, two, three.","voiceId":""}})");
        put(options,"voiceId",catalog["voices"][0]["id"]);const std::atomic<bool> cancelled{false};
        const auto firstReadStart=juce::Time::getMillisecondCounterHiRes();
        const auto generated=synthesizeAt(directory,options,cancelled);put(result,"generated",generated);
        put(result,"firstStockReadMillisecondsAfterCatalog",juce::Time::getMillisecondCounterHiRes()-firstReadStart);
        check("speech_real_plain_text_output",static_cast<bool>(generated["success"])&&static_cast<double>(generated["job"]["duration"])>0);
        // A second project exercises standalone requests without disturbing the legacy recovery fixtures.
        auto paragraph=options.clone();put(paragraph,"projectId",juce::Uuid().toString());put(paragraph,"requestId",juce::Uuid().toString());
        paragraph.getDynamicObject()->removeProperty("cue");auto origin=object();put(origin,"paragraphId",juce::Uuid().toString());put(paragraph,"narration",origin);
        const auto secondReadStart=juce::Time::getMillisecondCounterHiRes();
        const auto narration=synthesizeAt(directory,paragraph,cancelled)["job"];
        put(result,"repeatStockReadMilliseconds",juce::Time::getMillisecondCounterHiRes()-secondReadStart);
        check("standalone_paragraph_needs_no_cue",!narration.hasProperty("cue")&&narration["narration"]["paragraphId"]==origin["paragraphId"]&&static_cast<double>(narration["duration"])>0);
        {
            auto line = paragraph.clone();
            put(line, "requestId", juce::Uuid().toString());
            put(line, "text", "A different ending.");
            const auto patch = synthesizeAt(directory, line, cancelled)["job"];
            auto request = object();
            put(request, "requestId", juce::Uuid().toString());
            put(request, "projectId", paragraph["projectId"]);
            put(request, "sourceRequestId", narration["requestId"]);
            put(request, "sourceSha256", narration["sha256"]);
            put(request, "replacementId", patch["requestId"]);
            put(request, "replacementSha256", patch["sha256"]);
            put(request, "prefix", "Open Studio speech check. ");
            put(request, "suffix", "");
            const double rate = static_cast<double>(narration["sampleRate"]);
            const int length = juce::roundToInt(rate * static_cast<double>(narration["duration"]));
            put(request, "firstSample", length/2);
            put(request, "lastSample", length);
            const auto fixed = repairAt(directory, request, cancelled)["job"];
            check("repair_preserves_original", fixed["text"].toString()=="Open Studio speech check. A different ending."
                && fixed.hasProperty("repair") && juce::SHA256(juce::File(narration["filePath"].toString())).toHexString()==narration["sha256"].toString());
            juce::WavAudioFormat format;
            const auto decode = [&](const juce::var& row){
                auto stream=juce::File(row["filePath"].toString()).createInputStream();
                std::unique_ptr<juce::AudioFormatReader> reader(format.createReaderFor(stream.release(),true));
                juce::AudioBuffer<float> pcm(1,static_cast<int>(reader->lengthInSamples));
                if (!reader->read(&pcm,0,pcm.getNumSamples(),0,true,false)) fail("Could not check speech repair.");
                return pcm;
            };
            const auto before=decode(narration), after=decode(fixed), middle=decode(patch);
            check("repair_preserves_neighbor_samples", after.getNumSamples()==length/2+middle.getNumSamples()
                && std::equal(before.getReadPointer(0),before.getReadPointer(0)+length/2,after.getReadPointer(0))
                && std::equal(middle.getReadPointer(0),middle.getReadPointer(0)+middle.getNumSamples(),after.getReadPointer(0)+length/2));
            put(request,"requestId",juce::Uuid().toString());
            put(request,"lastSample",length+1);
            check("repair_rejects_invalid_boundary",rejected([&]{repairAt(directory,request,cancelled);}));
            put(request,"lastSample",length);
            put(request,"replacementSha256","stale");
            check("repair_rejects_changed_source",rejected([&]{repairAt(directory,request,cancelled);}));
        }
        if(sceneScale){
            const auto began=juce::Time::getMillisecondCounterHiRes();
            juce::Array<juce::var> sceneCues,sceneVoices;
            auto line=options.clone();put(line,"projectId",juce::Uuid().toString());
            for(int i=0;i<50;++i){
                auto* cue=line["cue"].getDynamicObject();
                const auto words="Scene line "+juce::String(i+1)+". Meet Mira at the station.";
                cue->setProperty("id","line-"+juce::String(i));cue->setProperty("text",words);cue->setProperty("start",i*4.0);cue->setProperty("end",i*4.0+4);
                auto dialogue=object();put(dialogue,"characterId","");put(dialogue,"language","en");put(dialogue,"status","recorded");put(dialogue,"notes","");put(dialogue,"accepted",{});
                cue->setProperty("dialogue",dialogue);
                put(line,"text",words);put(line,"rate",1);put(line,"requestId",juce::Uuid().toString());
                const auto first=synthesizeAt(directory,line,cancelled)["job"];
                put(line,"rate",1.15);put(line,"requestId",juce::Uuid().toString());const auto second=synthesizeAt(directory,line,cancelled)["job"];
                auto fit=line.clone();put(fit,"sourceRequestId",first["requestId"]);put(fit,"sourceSha256",first["sha256"]);put(fit,"requestId",juce::Uuid().toString());
                const auto fitted=fitAt(directory,fit,cancelled)["job"];
                juce::Array<juce::var> takes;
                for(const auto& j:{first,second,fitted}){
                    auto voice=object(),take=object(),speech=j.clone();const auto voiceId=juce::Uuid().toString();
                    for(const auto* key:{"state","projectId","filePath"})speech.getDynamicObject()->removeProperty(key);
                    put(voice,"id",voiceId);put(voice,"name","Stock reading");put(voice,"filePath",j["filePath"]);put(voice,"rights","synthetic");put(voice,"evidence","Fixture stock voice");put(voice,"speech",speech);
                    put(take,"id",juce::Uuid().toString());put(take,"voiceId",voiceId);put(take,"label","Stock reading");put(take,"offset",0);put(take,"duration",j["duration"]);
                    takes.add(take);sceneVoices.add(voice);
                }
                auto stored=line["cue"].clone();stored["dialogue"].getDynamicObject()->setProperty("takes",takes);sceneCues.add(stored);
            }
            auto query=object();put(query,"projectId",line["projectId"]);put(query,"pageSize",16);
            juce::StringArray seen;int pages=0;juce::var page;
            do{
                page=libraryAt(directory,"speechHistory",query);++pages;
                for(const auto& j:*page["jobs"].getArray())seen.addIfNotAlreadyThere(j["requestId"].toString());
                put(query,"cursor",page["nextCursor"]);
            }while(page["nextCursor"].toString().isNotEmpty()&&pages<12);
            check("scene_50_cues_150_distinct_readings_in_10_pages",seen.size()==150&&pages==10);
            put(query,"cursor","");put(query,"cueId","line-0");check("scene_history_filters_by_cue",libraryAt(directory,"speechHistory",query)["jobs"].size()==3);
            put(query,"completedInputs",true);
            const auto inputs=libraryAt(directory,"speechHistory",query)["jobs"];
            check("scene_completed_history_returns_actual_generation_controls",inputs.size()==3 && inputs[0]["voiceId"].isString() && inputs[0]["cue"]["id"].toString()=="line-0");
            auto project=juce::JSON::parse(R"({"tracks":[],"productionDocument":{"version":1,"video":null,"reviews":[]}})");
            auto* doc=project["productionDocument"].getDynamicObject();doc->setProperty("cues",sceneCues);doc->setProperty("voices",sceneVoices);
            const auto collectStart=juce::Time::getMillisecondCounterHiRes();
            const auto collected=ProjectMedia::collect(juce::JSON::toString(project),{},directory,"Dubbing scene",std::numeric_limits<juce::int64>::max(),false);
            put(result,"sceneCollectMilliseconds",juce::Time::getMillisecondCounterHiRes()-collectStart);
            check("scene_collects_all_150_readings",static_cast<bool>(collected["success"])&&static_cast<int>(collected["copied"])==150);
            const juce::File projectFile(collected["projectPath"].toString());put(result,"sceneProject",projectFile.getFullPathName());
            const auto reopenStart=juce::Time::getMillisecondCounterHiRes();
            const auto recalled=juce::JSON::parse(ProjectMedia::resolveRelativePaths(projectFile.loadFileAsString(),projectFile));
            put(result,"sceneProjectBytes",static_cast<double>(projectFile.getSize()));
            put(result,"sceneRecallMilliseconds",juce::Time::getMillisecondCounterHiRes()-reopenStart);
            bool intact=recalled["productionDocument"]["voices"].size()==150;
            if(intact)for(const auto& v:*recalled["productionDocument"]["voices"].getArray())intact=intact&&juce::SHA256(juce::File(v["filePath"].toString())).toHexString()==v["speech"]["sha256"].toString();
            check("scene_collected_audio_reopens_with_identical_hashes",intact);
            put(result,"sceneScaleMilliseconds",juce::Time::getMillisecondCounterHiRes()-began);
        }
        auto recalled=libraryAt(directory,"speechGet",options);check("speech_history_verifies_output_identity",recalled["job"]["sha256"]==generated["job"]["sha256"]);
        const auto folder=jobFolder(directory,options);auto interrupted=read(folder,identity(options["projectId"]));put(interrupted,"state","running");save(folder,interrupted);
        recalled=libraryAt(directory,"speechGet",options);check("speech_restart_recovers_published_audio",recalled["job"]["state"].toString()=="recovered");
        check("speech_duplicate_request_rejected",rejected([&]{synthesizeAt(directory,options,cancelled);}));
        auto invalid=options.clone();put(invalid,"text",juce::String::repeatedString("a",1001));check("speech_text_bound",rejected([&]{synthesizeAt(directory,invalid,cancelled);}));
        auto stoppedOptions=options.clone();put(stoppedOptions,"requestId","44444444-4444-4444-8444-444444444444");
        const std::atomic<bool> stopped{true};check("speech_cancel_before_start",rejected([&]{synthesizeAt(directory,stoppedOptions,stopped);}));
        check("speech_cancelled_request_has_durable_history",read(jobFolder(directory,stoppedOptions),identity(options["projectId"]))["state"].toString()=="cancelled");
        auto missing=options.clone();put(missing,"requestId","33333333-3333-4333-8333-333333333333");put(missing,"voiceId","missing-voice");check("speech_missing_voice_error",rejected([&]{synthesizeAt(directory,missing,cancelled);}));
        check("speech_failed_request_retained",libraryAt(directory,"speechHistory",options)["jobs"].size()==3);
        auto midway=options.clone();put(midway,"requestId","55555555-5555-4555-8555-555555555555");
        const auto longText=juce::String::repeatedString("This speech request exercises cancellation. ",20);put(midway,"text",longText.trim());midway["cue"].getDynamicObject()->setProperty("text",longText.trim());
        std::atomic<bool> stopDuring{false};std::thread cancelThread([&]{juce::Thread::sleep(10);stopDuring.store(true);});
        const bool cancelledDuring=rejected([&]{synthesizeAt(directory,midway,stopDuring);});cancelThread.join();
        check("speech_cancel_during_provider_work",cancelledDuring&&!jobFolder(directory,midway).getChildFile("audio.wav").existsAsFile());
        auto interruptedOptions=options.clone();put(interruptedOptions,"requestId","66666666-6666-4666-8666-666666666666");
        const auto interruptedFolder=jobFolder(directory,interruptedOptions);interruptedFolder.createDirectory();auto unfinished=generated["job"].clone();put(unfinished,"requestId",interruptedOptions["requestId"]);put(unfinished,"state","running");save(interruptedFolder,unfinished);
        check("speech_restart_unpublished_request_interrupted",libraryAt(directory,"speechHistory",options)["jobs"].size()==5&&read(interruptedFolder,identity(options["projectId"]))["state"].toString()=="interrupted");
        auto wrongRate=options.clone();put(wrongRate,"rate",2);check("speech_rate_bound",rejected([&]{synthesizeAt(directory,wrongRate,cancelled);}));
        auto malformed=options.clone();malformed["cue"].getDynamicObject()->setProperty("start","0");check("speech_numeric_types_not_coerced",rejected([&]{synthesizeAt(directory,malformed,cancelled);}));
        auto foreign=options.clone();put(foreign,"projectId","77777777-7777-4777-8777-777777777777");check("speech_foreign_project_rejected",rejected([&]{libraryAt(directory,"speechGet",foreign);}));
        auto controls=options.clone();put(controls,"requestId",juce::Uuid().toString());put(controls,"pitch",.9);put(controls,"rate",1.25);put(controls,"language",generated["job"]["language"]);
        const auto controlled=synthesizeAt(directory,controls,cancelled);put(result,"controlled",controlled);
        check("speech_real_pitch_rate_controls_retained",static_cast<double>(controlled["job"]["pitch"])==.9&&static_cast<double>(controlled["job"]["rate"])==1.25&&controlled["job"]["sha256"]!=generated["job"]["sha256"]);
        auto mismatch=controls.clone();put(mismatch,"requestId",juce::Uuid().toString());put(mismatch,"language","not-installed");check("speech_wrong_voice_language_rejected",rejected([&]{synthesizeAt(directory,mismatch,cancelled);}));
        auto badPitch=controls.clone();put(badPitch,"pitch",3);check("speech_pitch_bound",rejected([&]{synthesizeAt(directory,badPitch,cancelled);}));
        auto fitOptions=options.clone();put(fitOptions,"requestId",juce::Uuid().toString());put(fitOptions,"sourceRequestId",options["requestId"]);put(fitOptions,"sourceSha256",generated["job"]["sha256"]);
        const double originalDuration=static_cast<double>(generated["job"]["duration"]);
        fitOptions["cue"].getDynamicObject()->setProperty("end",1+originalDuration*.9);
        const auto fitted=fitAt(directory,fitOptions,cancelled);put(result,"fitted",fitted);
        const double fittedDuration=static_cast<double>(fitted["job"]["duration"]),sourceRate=static_cast<double>(generated["job"]["sampleRate"]);
        check("speech_fit_measured_length",fittedDuration<=originalDuration*.9+1e-9&&originalDuration*.9-fittedDuration<1/sourceRate);
        check("speech_fit_preserves_original",juce::SHA256(juce::File(generated["job"]["filePath"].toString())).toHexString()==generated["job"]["sha256"].toString());
        check("speech_fit_provenance",fitted["job"]["fit"]["sourceSha256"]==generated["job"]["sha256"]&&fitted["job"]["fit"]["sourceRequestId"]==options["requestId"]);
        auto fittedJournal=read(jobFolder(directory,fitOptions),identity(options["projectId"]));put(fittedJournal,"state","running");save(jobFolder(directory,fitOptions),fittedJournal);
        check("speech_fit_recovery",libraryAt(directory,"speechGet",fitOptions)["job"]["state"].toString()=="recovered");
        auto chained=fitOptions.clone();put(chained,"sourceRequestId",fitOptions["requestId"]);put(chained,"sourceSha256",fitted["job"]["sha256"]);put(chained,"requestId",juce::Uuid().toString());check("speech_fit_repeated_processing_rejected",rejected([&]{fitAt(directory,chained,cancelled);}));
        auto far=fitOptions.clone();put(far,"requestId",juce::Uuid().toString());far["cue"].getDynamicObject()->setProperty("end",1+originalDuration*.5);check("speech_fit_ratio_bound",rejected([&]{fitAt(directory,far,cancelled);}));
        auto changedScript=fitOptions.clone();put(changedScript,"requestId",juce::Uuid().toString());changedScript["cue"].getDynamicObject()->setProperty("text","Changed script");check("speech_fit_changed_script_rejected",rejected([&]{fitAt(directory,changedScript,cancelled);}));
        auto stale=fitOptions.clone();put(stale,"requestId",juce::Uuid().toString());put(stale,"sourceSha256",juce::String::repeatedString("0",64));check("speech_fit_stale_source_rejected",rejected([&]{fitAt(directory,stale,cancelled);}));
        auto cancelledFit=fitOptions.clone();put(cancelledFit,"requestId",juce::Uuid().toString());check("speech_fit_cancel_retains_original_only",rejected([&]{fitAt(directory,cancelledFit,stopped);})&&!jobFolder(directory,cancelledFit).getChildFile("audio.wav").existsAsFile());
        juce::AudioBuffer<float> tone(2,48000*2);tone.clear();
        for(int c=0;c<2;++c)for(int n=0;n<tone.getNumSamples();++n)if(n<12000||n>72000)tone.setSample(c,n,.2f*std::sin(static_cast<float>(2*juce::MathConstants<double>::pi*(c==0?300:500)*n/48000)));
        auto unity=fitSpeechTiming(tone,48000,tone.getNumSamples(),cancelled);bool equal=true;for(int c=0;c<2;++c)for(int n=0;n<tone.getNumSamples();++n)equal=equal&&tone.getSample(c,n)==unity.getSample(c,n);check("speech_fit_unity_pcm_parity",equal);
        for(const double ratio:{.8,1.25}){const int length=static_cast<int>(tone.getNumSamples()*ratio);auto rendered=fitSpeechTiming(tone,48000,length,cancelled);check(ratio<1?"speech_fit_compression_bounds_and_edges":"speech_fit_expansion_bounds_and_edges",rendered.getNumSamples()==length&&rendered.getNumChannels()==2&&rendered.getMagnitude(0,0,8000)>.02f&&rendered.getMagnitude(1,length-8000,8000)>.02f);}
        std::atomic<bool> cancelFitWork{false};std::thread fitCanceller([&]{juce::Thread::sleep(2);cancelFitWork.store(true);});bool fitStopped=rejected([&]{fitSpeechTiming(tone,48000,110000,cancelFitWork);});fitCanceller.join();check("speech_fit_worker_cancellation",fitStopped);
        const auto source=juce::File(generated["job"]["filePath"].toString()),changed=directory.getChildFile("changed.wav");source.copyFileTo(changed);changed.appendData("changed",7);
        auto sourceIdentity=generated["job"].clone();check("speech_changed_source_rejected",rejected([&]{probe(changed,sourceIdentity);}));
        const auto cloneFixture=directory.getChildFile("clone-policy.wav");juce::WavAudioFormat cloneWav;
        std::unique_ptr<juce::OutputStream> cloneOutput=cloneFixture.createOutputStream();
        auto cloneWriter=cloneWav.createWriterFor(cloneOutput,juce::AudioFormatWriterOptions().withSampleRate(24000).withNumChannels(1).withBitsPerSample(16));
        if(!cloneWriter||!cloneWriter->writeFromAudioSampleBuffer(tone,0,24000))fail("Cloning policy fixture could not be written.");cloneWriter.reset();
        auto cloneJob=object();put(cloneJob,"provider","qwen3-local");put(cloneJob,"language","English");put(cloneJob,"endOfSpeech",true);put(cloneJob,"generationPolicy","qwen-default-seed42-max250-v1");
        check("speech_legacy_clone_policy_publishes",!rejected([&]{probe(cloneFixture,cloneJob);}));
        for(const auto* name:{"English","Chinese","Japanese","Korean","German","French","Russian","Portuguese","Spanish","Italian"})
        {
            auto localized=cloneJob.clone(),assignment=object(),captured=object();put(localized,"language",name);put(assignment,"language",VoiceCloning::languageTag(name)+"-XX");put(captured,"assignment",assignment);put(localized,"cue",captured);
            check((juce::String("speech_clone_language_")+name).toRawUTF8(),!rejected([&]{probe(cloneFixture,localized);}));
            put(assignment,"language","hi");check((juce::String("speech_clone_language_mismatch_")+name).toRawUTF8(),rejected([&]{probe(cloneFixture,localized);}));
        }
        for(const auto* name:{"Auto","Hindi","english","en",""})
        {
            auto unsupported=cloneJob.clone();put(unsupported,"language",name);check("speech_clone_unsupported_language_rejected",rejected([&]{probe(cloneFixture,unsupported);}));
        }
        auto cloneMetadata=object(),transcript=object();put(transcript,"version",1);put(transcript,"revision",1);put(transcript,"language","en");put(transcript,"sha256",juce::String::repeatedString("a",64));put(cloneMetadata,"transcript",transcript);put(cloneJob,"clone",cloneMetadata);
        check("speech_clone_policy_must_match_transcript",rejected([&]{probe(cloneFixture,cloneJob);}));
        put(cloneJob,"generationPolicy","qwen-reference-text-seed42-max250-v1");check("speech_transcript_clone_policy_publishes",!rejected([&]{probe(cloneFixture,cloneJob);}));
        put(cloneJob,"endOfSpeech",false);check("speech_transcript_clone_still_requires_end_of_speech",rejected([&]{probe(cloneFixture,cloneJob);}));
        for (const auto* pack : {&SpeechCloneProvider::indicF5, &SpeechCloneProvider::banglaBox})
        {
            const auto refId = juce::Uuid().toString().removeCharacters("-");
            auto voice = object(), job = object();
            put(voice,"id",refId); put(voice,"sha256",juce::String::repeatedString("a",64)); put(voice,"transcript",transcript.clone());
            put(job,"provider",pack->id); put(job,"voiceId",refId); put(job,"language","Bengali"); put(job,"clone",voice);
            put(job,"modelRevision",pack->revision); put(job,"generationPolicy",pack->policy); put(job,"completed",true);
            const auto summary=summaryOf(job);
            check("indic_history_labels_provider_and_output_language",summary["provider"].toString()==pack->id&&summary["language"].toString()=="Bengali");
            check("indic_completed_bengali_take_can_be_reopened_without_pack",!rejected([&]{probe(cloneFixture,job);}));
            put(job,"generationPolicy",SpeechCloneProvider::banglaBoundaryPolicy);
            check("banglabox_quiet_boundaries_require_matching_provider",rejected([&]{probe(cloneFixture,job);})==(pack!=&SpeechCloneProvider::banglaBox));
            put(job,"generationPolicy",pack->policy);
            put(job,"modelRevision",juce::String::repeatedString("a",40));
            check("indic_wrong_model_revision_cannot_be_published",rejected([&]{probe(cloneFixture,job);}));
            put(job,"modelRevision",pack->revision);
            put(job,"completed",false); check("indic_partial_audio_cannot_be_published",rejected([&]{probe(cloneFixture,job);}));
            put(job,"completed",true); put(job,"language","Hindi");
            check("indic_hindi_route_matches_provider_capabilities",rejected([&]{probe(cloneFixture,job);})==(pack==&SpeechCloneProvider::banglaBox));
            put(job,"generationPolicy",SpeechCloneProvider::hindiTimingPolicy);
            if (pack==&SpeechCloneProvider::indicF5)
            {
                check("indic_hindi_timing_reopens_english_reference",!rejected([&]{probe(cloneFixture,job);}));
                auto otherLanguage = transcript.clone();
                put(otherLanguage,"language","hi"); put(voice,"transcript",otherLanguage);
                check("indic_hindi_timing_rejects_hindi_reference",rejected([&]{probe(cloneFixture,job);}));
                auto cleared = transcript.clone();
                put(cleared,"sha256",""); put(voice,"transcript",cleared);
                check("indic_hindi_timing_rejects_cleared_words",rejected([&]{probe(cloneFixture,job);}));
                put(voice,"transcript",transcript.clone());
            }
            put(job,"language","Bengali");
            check("indic_hindi_timing_rejects_bengali_output",rejected([&]{probe(cloneFixture,job);}));
            put(job,"generationPolicy",pack->policy);
            auto invalidProof = transcript.clone(); put(invalidProof,"sha256",juce::String::repeatedString("z",64)); put(voice,"transcript",invalidProof);
            check("indic_corrupt_reference_hash_is_rejected",rejected([&]{probe(cloneFixture,job);}));
            voice.getDynamicObject()->removeProperty("transcript");
            check("indic_uses_reference_transcript_only_where_required",rejected([&]{probe(cloneFixture,job);})==pack->needsTranscript);
        }
#include "LocalSpeechPreparationRegression.inc"
        const auto file=juce::File(generated["job"]["filePath"].toString());check("speech_forget_preserves_audio",static_cast<bool>(libraryAt(directory,"speechForget",options)["success"])&&file.existsAsFile());
#else
        juce::ignoreUnused(sceneScale);
        check("speech_non_windows_unavailable",!static_cast<bool>(catalog["available"]));
#endif
    }
#if JUCE_WINDOWS
    catch(const winrt::hresult_error& e){check("speech_fixture_provider_exception",false);put(result,"error",string(e.message()));}
#endif
    catch(const std::exception& e){check("speech_fixture_exception",false);put(result,"error",juce::String::fromUTF8(e.what()));}
    put(result,"checks",checks);put(result,"overallPass",passed);put(result,"subjectiveQuality","not_asserted");put(result,"hardware","not_asserted");put(result,"deadlineQualification","pending");return result;
}
