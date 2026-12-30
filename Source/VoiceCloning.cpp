#include "VoiceCloning.h"
#include "AppPaths.h"
#include "LocalSpeech.h"
#include "VoiceReferenceProtection.h"
#include "VoiceRuntimeLock.h"
#include "ProtectedWorkerChannel.h"
#include "VoiceReferenceRecorder.h"
#include "VoiceReferenceRecorderRegression.inc"
#include "SpeechCloneProvider.h"
#include "OwnedChildProcess.h"
#include "ProjectFileStore.h"
#include "ProductionDataRoot.h"
#include "RuntimeLocation.h"
#include <cmath>
#include <filesystem>
#include <mutex>
#include <stdexcept>
#include <thread>
#if JUCE_WINDOWS
 #include <windows.h>
 #include <wincrypt.h>
#else
 #include <cerrno>
 #include <fcntl.h>
 #include <sys/socket.h>
 #include <unistd.h>
#endif

namespace
{
juce::var object(){return juce::var(new juce::DynamicObject());}
void put(juce::var& value,const char* key,const juce::var& field){value.getDynamicObject()->setProperty(key,field);}
[[noreturn]] void fail(const juce::String& error){throw std::runtime_error(error.toStdString());}
constexpr const char* modelId="qwen3-tts-06b-cpu-v1";
constexpr const char* revision="5d83992436eae1d760afd27aff78a71d676296fc";
#if (JUCE_WINDOWS && JUCE_INTEL && JUCE_64BIT) || (JUCE_LINUX && defined(__x86_64__))
constexpr bool cloneSupported=true;
#elif JUCE_MAC && JUCE_ARM && JUCE_64BIT
const bool cloneSupported=[] {
    if (__builtin_available(macOS 14.0, *)) return true;
    return false;
}();
#else
constexpr bool cloneSupported=false;
#endif
#if JUCE_WINDOWS
constexpr auto environmentPython = "env/Scripts/python.exe";
constexpr auto requirementsFile = "voice-clone-requirements-windows-cpu.txt";
constexpr auto setupRequirements = "Windows x64 with Python 3.13";
#elif JUCE_MAC
constexpr auto environmentPython = "env/bin/python";
constexpr auto requirementsFile = "voice-clone-requirements-macos-cpu.txt";
constexpr auto setupRequirements = "Apple silicon, macOS 14 or later, Python 3.11-3.13 and an unlocked login Keychain";
#else
constexpr auto environmentPython = "env/bin/python";
constexpr auto requirementsFile = "voice-clone-requirements-linux-cpu.txt";
constexpr auto setupRequirements = "Linux x86-64 with Python 3.11-3.13, libsecret and an unlocked Secret Service keyring";
#endif
#if JUCE_WINDOWS || JUCE_LINUX
constexpr bool indicCudaSupported = true;
#else
constexpr bool indicCudaSupported = false;
#endif
std::atomic<bool> retirementFault{false};
// The active job already owns the cross-process runtime lock. Only the idle
// child is shared between jobs. No thread-affine lock crosses a worker handoff.
struct IdleVoice
{
    std::unique_ptr<VoiceCloning::BatchSession> worker;
    juce::String key;
    int count=0;
};
struct VoicePool
{
    std::mutex mutex;
    IdleVoice idle;
    std::atomic<unsigned> generation{0};
};
VoicePool& voicePool(){static VoicePool pool;return pool;}
void retireInteractive()
{
    auto& pool=voicePool();
    IdleVoice previous;
    {
        const std::lock_guard<std::mutex> guard(pool.mutex);
        ++pool.generation;
        previous=std::move(pool.idle);
    }
}

juce::File base(){return OpenStudioProductionData::directory("VoiceCloning");}
void plain(const juce::File& path)
{
    auto current=path;
    for(int level=0;level<64;++level)
    {
        if(current.isSymbolicLink())fail("Linked cloning storage is unsupported.");
#if JUCE_WINDOWS
        const auto flags=GetFileAttributesW(current.getFullPathName().toWideCharPointer());
        if(flags!=INVALID_FILE_ATTRIBUTES&&(flags&FILE_ATTRIBUTE_REPARSE_POINT)!=0)fail("Linked cloning storage is unsupported.");
#endif
        const auto parent=current.getParentDirectory();if(parent==current)break;current=parent;
    }
}
bool validReferenceId(const juce::String& id)
{
    return id.length()==32 && id.containsOnly("0123456789abcdef");
}
juce::String identity(const juce::var& value)
{
    const auto id=value.toString();
    if (!validReferenceId(id)) fail("Invalid voice reference identity.");
    return id;
}
juce::Array<juce::File> referenceRecords(const juce::File& root)
{
    auto records=root.findChildFiles(juce::File::findFiles,false,"*.voice");
    // Copies renamed by a file manager aren't addressable voice IDs. Neither
    // count them against the vault limit nor offer to delete them.
    records.removeIf([](const juce::File& file) { return !validReferenceId(file.getFileNameWithoutExtension()); });
    return records;
}
double number(const juce::var& value,double min,double max)
{
    if(!(value.isDouble()||value.isInt()||value.isInt64()))fail("Invalid voice reference interval.");
    const auto n=static_cast<double>(value);if(!std::isfinite(n)||n<min||n>max)fail("Invalid voice reference interval.");return n;
}
juce::String text(const juce::var& value,int max)
{
    if(!value.isString())fail("Voice reference permission details are required.");
    const auto s=value.toString().trim();if(s.isEmpty()||s.length()>max)fail("Voice reference permission details are required.");
    for(auto c:s)if(c<32&&c!='\n'&&c!='\t'&&c!='\r')fail("Invalid permission text.");
    return s;
}
juce::File referenceFile(const juce::File& root,const juce::var& id)
{
    const auto file=root.getChildFile(identity(id)+".voice");plain(file);return file;
}
juce::MemoryBlock crypt(const juce::MemoryBlock& source,bool protect)
{
#if JUCE_WINDOWS
    DATA_BLOB input{static_cast<DWORD>(source.getSize()),static_cast<BYTE*>(const_cast<void*>(source.getData()))},output{};
    const bool ok=protect?CryptProtectData(&input,L"OpenStudio permitted voice reference",nullptr,nullptr,nullptr,CRYPTPROTECT_UI_FORBIDDEN,&output)!=0
                         :CryptUnprotectData(&input,nullptr,nullptr,nullptr,nullptr,CRYPTPROTECT_UI_FORBIDDEN,&output)!=0;
    if(!ok)
    {
        const auto code=GetLastError();
        if(!protect && (code==ERROR_INVALID_DATA || code==static_cast<DWORD>(NTE_BAD_DATA)))
            fail("This protected record could not be verified with the current Windows account.");
        throw VoiceReferenceProtection::AccessError("Windows could not access protected speech data. Check your signed-in account and try again.");
    }
    const juce::ScopeGuard release{[&]{SecureZeroMemory(output.pbData,output.cbData);LocalFree(output.pbData);}};
    return juce::MemoryBlock(output.pbData,output.cbData);
#else
    return VoiceReferenceProtection::crypt(source,protect);
#endif
}
juce::String transcriptText(const juce::var& value)
{
    if(!value.isString())fail("Reference transcript must be plain text.");
    for(auto c:value.toString())if(c<32&&c!='\n'&&c!='\t'&&c!='\r')fail("Reference transcript contains unsupported control characters.");
    const auto words=value.toString().replace("\r\n","\n").replace("\r","\n").trim();
    if(words.length()>1000)fail("Reference transcript is limited to 1000 characters.");
    for(auto c:words)if(c<32&&c!='\n'&&c!='\t')fail("Reference transcript contains unsupported control characters.");
    return words;
}
juce::String transcriptHash(const juce::String& words)
{
    return words.isEmpty()?juce::String():juce::SHA256(words.toRawUTF8(),static_cast<size_t>(words.getNumBytesAsUTF8())).toHexString();
}
int transcriptRevision(const juce::var& ref)
{
    if(!ref.hasProperty("transcript"))return 0;
    const auto t=ref["transcript"];
    if(!t.isObject()||static_cast<int>(t["version"])!=1||!SpeechCloneProvider::validTranscriptLanguage(t["language"].toString()))fail("Invalid protected transcript metadata.");
    const double rev=number(t["revision"],1,1000000000);
    if(std::floor(rev)!=rev)fail("Invalid protected transcript revision.");
    const auto words=transcriptText(t["text"]);
    if(words!=t["text"].toString()||t["sha256"].toString()!=transcriptHash(words))fail("Protected reference transcript changed.");
    return static_cast<int>(rev);
}
void expectTranscript(const juce::var& ref,const juce::var& options)
{
    const double expected=options.hasProperty("transcriptRevision")?number(options["transcriptRevision"],0,1000000000):0;
    if(expected!=transcriptRevision(ref))fail("The reference transcript changed. Reload and review it before continuing.");
}
#include "VoiceDesignOrigin.inc"
juce::var publicReference(const juce::var& ref)
{
    auto result=object();for(const auto* key:{"id","sha256","label","rights","scope","evidence","createdAt","start","duration","sampleRate"})put(result,key,ref[key]);
    if(transcriptRevision(ref)>0){auto metadata=object();for(const auto* key:{"version","revision","language","sha256"})put(metadata,key,ref["transcript"][key]);put(result,"transcript",metadata);}
    if(ref.hasProperty("origin"))put(result,"origin",validatedDesignOrigin(ref["origin"]));
    return result; // Never publish private words to catalogues, projects or speech journals.
}
// The vault retains the proof. Requests and saved projects need only its digest.
juce::var requestReference(const juce::var& ref)
{
    auto result=publicReference(ref);
    put(result,"evidence","sha256:"+transcriptHash(ref["evidence"].toString()));
    return result;
}
juce::var readReference(const juce::File& root,const juce::var& id)
{
    const auto file=referenceFile(root,id);if(!file.existsAsFile()||file.getSize()>8*1024*1024)fail("The owned voice reference is missing or oversized.");
    juce::MemoryBlock encrypted;if(!file.loadFileAsData(encrypted))fail("The owned voice reference cannot be opened.");
    auto decoded=crypt(encrypted,false);const juce::ScopeGuard clear{[&]{decoded.fillWith(0);}};
    auto ref=juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(decoded.getData()),static_cast<int>(decoded.getSize())));
    const int version=static_cast<int>(ref["version"]);
    if(!ref.isObject()||ref["id"].toString()!=identity(id)||(version!=1&&version!=2)
       ||(version==2)!=ref.hasProperty("transcript"))fail("Invalid protected reference identity.");
    transcriptRevision(ref);
    text(ref["label"],200);text(ref["scope"],1000);text(ref["evidence"],1000);
    if(ref["rights"].toString()=="designed")
    {
        const auto origin=validatedDesignOrigin(ref["origin"]);
        if(transcriptHash(text(ref["designPrompt"],600))!=origin["descriptionHash"].toString())fail("The protected voice design description changed.");
    }
    else if((ref["rights"].toString()!="self"&&ref["rights"].toString()!="permission")||ref.hasProperty("origin"))fail("This reference has no explicit synthetic-voice permission.");
    number(ref["start"],0,86400);number(ref["duration"],3,15);number(ref["sampleRate"],8000,48000);number(ref["createdAt"],0,9007199254740991.0);
    juce::MemoryOutputStream audio;if(!juce::Base64::convertFromBase64(audio,ref["audio"].toString())||audio.getDataSize()>2*1024*1024
       ||juce::SHA256(audio.getData(),audio.getDataSize()).toHexString()!=ref["sha256"].toString())fail("The owned voice reference changed.");
    return ref;
}
void saveReference(const juce::File& root,const juce::var& ref)
{
    const auto json=juce::JSON::toString(ref);juce::MemoryBlock clear(json.toRawUTF8(),static_cast<size_t>(json.getNumBytesAsUTF8()));
    const juce::ScopeGuard erase{[&]{clear.fillWith(0);}};const auto encrypted=crypt(clear,true);
    juce::TemporaryFile staged(referenceFile(root,ref["id"]));
    if(!staged.getFile().replaceWithData(encrypted.getData(),encrypted.getSize())||!staged.overwriteTargetFileWithTemporary())fail("Protected reference could not be saved.");
}

// Recheck the same protected file on confirmation. An unreadable record may
// be removed only while it is still unreadable and its bytes still match.
template<class Read>
juce::var inspectReference(const juce::File& file, juce::String& damagedHash, Read&& read)
{
    damagedHash.clear();
    try { return read(); }
    catch (const VoiceReferenceProtection::AccessError&) { throw; }
    catch (const std::runtime_error&)
    {
        plain(file);
        const auto size=file.getSize();
        juce::MemoryBlock bytes;
        if (file.existsAsFile() && size >= 0 && size <= 8*1024*1024 && file.loadFileAsData(bytes)
            && static_cast<juce::int64>(bytes.getSize())==size)
            damagedHash=juce::SHA256(bytes).toHexString();
        return {};
    }
}
juce::var editTranscript(const juce::File& root,const juce::String& action,const juce::var& options)
{
    const auto id=identity(options["referenceId"]);VoiceRuntimeLock lock("OpenStudio-voice-reference-"+id);
    if(!lock.enter(0))fail("Finish/cancel generation or another edit of this reference first.");
    const juce::ScopeGuard unlock{[&]{lock.exit();}};
    auto ref=readReference(root,id);
    if(options["referenceHash"].toString()!=ref["sha256"].toString())fail("The reference audio changed. Select it again.");
    if(action=="speechCloneSaveTranscript")
    {
        expectTranscript(ref,options);
        if(!options["confirmed"].isBool()||!static_cast<bool>(options["confirmed"]))fail("Review the words against this exact reference interval before saving, or confirm clearing them.");
        const auto words=transcriptText(options["transcriptText"]);
        const auto language=options.getProperty("language",ref["transcript"].getProperty("language","en")).toString();
        if(!SpeechCloneProvider::validTranscriptLanguage(language))fail("Choose English, Hindi or Bengali as the reference transcript language.");
        if(words!=ref["transcript"]["text"].toString() || (ref.hasProperty("transcript") && language!=ref["transcript"]["language"].toString()))
        {
            const int previous=transcriptRevision(ref);if(previous>=1000000000)fail("Transcript revision limit reached. Register a new reference explicitly.");
            auto t=object();put(t,"version",1);put(t,"revision",previous+1);put(t,"language",language);put(t,"text",words);put(t,"sha256",transcriptHash(words));
            put(ref,"version",2);put(ref,"transcript",t);saveReference(root,ref);
        }
    }
    auto result=object();put(result,"success",true);put(result,"reference",publicReference(ref));put(result,"transcriptText",ref.hasProperty("transcript")?ref["transcript"]["text"]:juce::var(""));return result;
}
// AudioEngine records directly in AppPaths::documents()/Audio. A user can move
// that directory to a media drive. Only this read-only import may follow its
// directory link. Never take the trusted directory from a project or request.
struct ReferenceWav
{
    juce::File file;
    juce::uint64 identifier{};
    juce::int64 size{};
    juce::Time modified;

    void verify(const ReferenceWav& current) const
    {
        if (file.getFullPathName() != current.file.getFullPathName() || identifier != current.identifier
            || size != current.size || modified != current.modified)
            fail("The source changed during reference preparation. Select it again.");
    }
};

ReferenceWav inspectReferenceWav(const juce::String& path, const juce::File& recordings)
{
    if (!juce::File::isAbsolutePath(path)) fail("Choose one local reference WAV.");
    const juce::File requested(path);
    auto source = requested;
    const bool linkedAudio = requested.getParentDirectory().getFullPathName() == recordings.getFullPathName()
                             && recordings.isSymbolicLink();
    if (linkedAudio)
    {
        plain(recordings.getParentDirectory());
        if (requested.getFullPathName() != path || requested.getFileName().containsAnyOf("\\/:")
            || requested.isSymbolicLink())
            fail("Choose a recording directly inside the OpenStudio Audio folder.");
        const auto target = recordings.getLinkedTarget();
        plain(target);
        if (!target.isDirectory()) fail("Reconnect the OpenStudio recording drive and try again.");
        source = target.getChildFile(requested.getFileName());
        if (source.getParentDirectory() != target)
            fail("Choose a recording directly inside the OpenStudio Audio folder.");
    }
    plain(source);
    if (!source.hasFileExtension("wav") || !source.existsAsFile() || source.getSize() > 256*1024*1024)
        fail("Choose a readable local WAV of at most 256 MiB.");
    const auto identifier = source.getFileIdentifier();
    if (linkedAudio)
    {
        const auto native = [](const juce::File& file)
        {
           #if JUCE_WINDOWS
            return std::filesystem::path(file.getFullPathName().toWideCharPointer());
           #else
            return std::filesystem::path(file.getFullPathName().toStdString());
           #endif
        };
        std::error_code error;
        if (identifier == 0 || !std::filesystem::is_regular_file(native(source), error)
            || !std::filesystem::equivalent(native(requested), native(source), error))
            fail("The OpenStudio recording could not be verified. Select it again.");
    }
    return { source, identifier, source.getSize(), source.getLastModificationTime() };
}

juce::var addReference(const juce::File& root,const juce::var& options,const juce::var& verifiedOrigin={},const juce::String& designPrompt={},const juce::MemoryBlock* captured=nullptr)
{
    if(!options["confirmed"].isBool()||!static_cast<bool>(options["confirmed"]))fail("Explicit permission to create a synthetic voice is required.");
    const auto label=text(options["label"],200),scope=text(options["scope"],1000),evidence=text(options["evidence"],1000),rights=options["rights"].toString();
    if(rights=="designed")
    {
        const auto origin=validatedDesignOrigin(verifiedOrigin);
        if(transcriptHash(text(designPrompt,600))!=origin["descriptionHash"].toString())fail("Review the generated original-voice sample before saving its reference.");
    }
    else if((rights!="self"&&rights!="permission")||!verifiedOrigin.isVoid())fail("Choose your own voice or explicit permission for synthetic voice creation.");
    const auto start=number(options["start"],0,86400),duration=number(options["duration"],3,15);const auto path=options["filePath"].toString();
    plain(root);
    ReferenceWav source;
    juce::File recordings;
    std::unique_ptr<juce::InputStream> input;
    if(captured!=nullptr)
        input=std::make_unique<juce::MemoryInputStream>(*captured,false);
    else
    {
        recordings = AppPaths::documents().getChildFile("Audio");
        source = inspectReferenceWav(path, recordings);
        input=source.file.createInputStream();if(!input)fail("Reference WAV cannot be opened.");
        source.verify(inspectReferenceWav(path, recordings));
    }
    juce::WavAudioFormat wav;std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(input.release(),true));
    if(!reader||reader->numChannels<1||reader->numChannels>2||reader->sampleRate<8000||reader->sampleRate>48000)fail(juce::String::fromUTF8("Reference WAV must be mono/stereo at 8–48 kHz."));
    const auto first=static_cast<juce::int64>(std::llround(start*reader->sampleRate));const int n=static_cast<int>(std::llround(duration*reader->sampleRate));
    if(first+n>reader->lengthInSamples)fail("The selected reference interval extends beyond its WAV.");
    juce::AudioBuffer<float> audio(static_cast<int>(reader->numChannels),n);if(!reader->read(&audio,0,n,first,true,true))fail("The selected reference interval could not be decoded.");
    double energy=0;float peak=0;int clipped=0;
    for(int i=0;i<n;++i)
    {
        float value=0;for(int c=0;c<audio.getNumChannels();++c){const auto sample=audio.getSample(c,i);if(!std::isfinite(sample))fail("Reference contains nonfinite audio.");value+=sample/static_cast<float>(audio.getNumChannels());}
        audio.setSample(0,i,value);energy+=value*value;peak=juce::jmax(peak,std::abs(value));if(std::abs(value)>=.999f)++clipped;
    }
    if(peak<.001f||energy/n<.00000001||clipped>n/100)fail("Reference is silent, too quiet or heavily clipped. Select clean spoken audio.");
    juce::MemoryBlock bytes;std::unique_ptr<juce::OutputStream> stream=std::make_unique<juce::MemoryOutputStream>(bytes,false);
    auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(reader->sampleRate).withNumChannels(1).withBitsPerSample(16));
    if(!writer)fail("Reference copy could not be prepared.");
    if(!writer->writeFromAudioSampleBuffer(audio,0,n))fail("Reference copy could not be written.");
    writer.reset();
    if(captured==nullptr)source.verify(inspectReferenceWav(path, recordings));
    auto ref=object();put(ref,"version",1);put(ref,"id",juce::Uuid().toString().removeCharacters("-"));put(ref,"sha256",juce::SHA256(bytes).toHexString());
    put(ref,"label",label);put(ref,"scope",scope);put(ref,"evidence",evidence);put(ref,"rights",rights);put(ref,"createdAt",juce::Time::currentTimeMillis());
    put(ref,"start",static_cast<double>(first)/reader->sampleRate);put(ref,"duration",static_cast<double>(n)/reader->sampleRate);put(ref,"sampleRate",reader->sampleRate);
    put(ref,"audio",juce::Base64::toBase64(bytes.getData(),bytes.getSize()));
    if(rights=="designed"){put(ref,"origin",validatedDesignOrigin(verifiedOrigin));put(ref,"designPrompt",designPrompt);}
    VoiceRuntimeLock admission("OpenStudio-voice-references");if(!admission.enter(0))fail("Another reference operation is running.");const juce::ScopeGuard unlock{[&]{admission.exit();}};
    if(root.createDirectory().failed())fail("Protected reference folder could not be created.");
    if(referenceRecords(root).size()>=32)fail("The local reference vault is full (32 references). Delete one explicitly.");
    saveReference(root,ref);
    return publicReference(ref);
}
juce::File providerRuntime(const juce::String& provider);
juce::File runtime(){return providerRuntime("qwen3-local");}
juce::File assets()
{
    auto folder=OpenStudioRuntime::executableFile().getParentDirectory();
    for(int level=0;level<6;++level){for(const auto* prefix:{"scripts","tools","Resources/scripts"}){const auto path=folder.getChildFile(prefix);if(path.getChildFile("voice_clone.py").existsAsFile())return path;}folder=folder.getParentDirectory();}
    fail("The packaged cloning worker is missing. Rebuild/reinstall this app.");
}
#include "VoicePackManagement.inc"
bool readyAt(const juce::File& root)
{
    const auto file = root.getChildFile("ready.json"), python = root.getChildFile(environmentPython);
    plain(file);
    plain(python);
    if (!file.existsAsFile() || file.getSize() > 4096 || !python.existsAsFile()) return false;
    const auto scripts = assets();
    const auto requirements = scripts.getChildFile(requirementsFile);
    const auto record = juce::JSON::parse(file);
    if (!requirements.existsAsFile() || record["id"].toString()!=modelId || record["revision"].toString()!=revision
        || record["requirementsSha256"].toString()!=juce::SHA256(requirements).toHexString()) return false;
    // Fast availability check only. The worker checks every digest before loading.
    const auto manifest = juce::JSON::parse(scripts.getChildFile("voice-clone-model.json"));
    const auto* files = manifest["files"].getArray();
    if (manifest["revision"].toString()!=revision || !files || files->isEmpty()) return false;
    for (const auto& entry : *files)
    {
        const auto part = root.getChildFile("model").getChildFile(entry["path"].toString());
        plain(part);
        if (!part.existsAsFile() || part.getSize()!=static_cast<juce::int64>(entry["size"])) return false;
    }
    return true;
}
bool ready() { return readyAt(runtime()); }

juce::File translationDirectory(const juce::File& root, const juce::String& provider)
{
    if (provider != "opus" && provider != "m2m100") fail("Unknown local translation model.");
    return root.getChildFile(provider == "m2m100" ? "translation-m2m100" : "translation-en-es");
}

bool translationInstalled(const juce::File& model, bool multilingual)
{
    // cue_translation.py publishes NOTICE last. Check its revision and file sizes
    // without loading Python or hashing 600 MiB every time a cue is selected.
    // The worker verifies all digests, including the tokenizer, before inference.
    const auto notice = model.getChildFile("NOTICE.txt");
    plain(notice);
    const auto conversion = multilingual ? "Xenova/m2m100_418M @ 9c374f0b7aca709787cea97b047bfbbd1559d177."
                                         : "Xenova/opus-mt-en-es @ 4b002a4c7edd54a7ced58877258b87f7efd3f892.";
    if (!notice.existsAsFile() || notice.getSize() > 4096 || !notice.loadFileAsString().contains(conversion)) return false;
    const auto present = [&](const char* name, juce::int64 bytes)
    {
        const auto file = model.getChildFile(name);
        plain(file);
        return file.existsAsFile() && file.getSize() == bytes;
    };
    if (!present("encoder_model_quantized.onnx", multilingual ? 287856370 : 52899742)
        || !present("decoder_model_quantized.onnx", multilingual ? 339181945 : 59842102)
        || !present("tokenizer.json", multilingual ? 7988527 : 6262682)) return false;
    if (!multilingual) return present("source.spm", 801636);
    const auto package = model.getChildFile("lib").getChildFile("sentencepiece");
    plain(package);
    return present("sentencepiece.bpe.model", 2423393)
        && package.getChildFile("__init__.py").existsAsFile()
        && package.getChildFile("_version.py").existsAsFile()
        && package.getNumberOfChildFiles(juce::File::findFiles, "_sentencepiece.*") > 0
        && model.getNumberOfChildFiles(juce::File::findFiles, "sentencepiece-0.2.1-*.whl") > 0;
}

// A per-user locator selects one pack. Only the fixed provider subdirectory
// may be installed or removed, never the chosen parent or a snapshot directory.
juce::File locator(const juce::String& provider)
{
    if (provider != "qwen3-local" && !SpeechCloneProvider::indic(provider)) fail("Unknown speech model.");
    const auto file = base().getChildFile(provider + ".location.json");
    plain(file);
    return file;
}
struct MissingSpeechDrive : std::runtime_error
{
    MissingSpeechDrive() : std::runtime_error("Reconnect the selected speech drive or restore its folder.") {}
};
juce::File customPack(const juce::String& provider, const juce::String& path)
{
    if ((provider != "qwen3-local" && !SpeechCloneProvider::indic(provider)) || !juce::File::isAbsolutePath(path) || path.length() > 2048)
        fail("Choose a local folder for this speech pack.");
   #if JUCE_WINDOWS
    if (path.length()<3 || path[1]!=':' || (path[2]!='\\' && path[2]!='/') || path.substring(2).containsChar(':'))
        fail("Choose a local drive for this speech pack.");
    const auto kind=GetDriveTypeW((path.substring(0,2)+"\\").toWideCharPointer());
    if(kind==DRIVE_NO_ROOT_DIR)throw MissingSpeechDrive{};
    if(kind!=DRIVE_FIXED && kind!=DRIVE_REMOVABLE)fail("Reconnect the selected local speech drive.");
   #endif
    const juce::File parent(path);
    plain(parent);
    if (!parent.isDirectory()) throw MissingSpeechDrive{};
    // A repair or removal owns the whole pack directory. Do not allow a
    // second pack to live inside it, even when the first is on another drive.
    for (auto current=parent;;current=current.getParentDirectory())
    {
        if (current.getChildFile(".openstudio-pack").exists() ||
            current.getChildFile(".openstudio-qwen-runtime").exists() ||
            current.getChildFile("espeak-ng-data/phontab").existsAsFile())
            fail("Choose a folder outside the existing speech pack.");
        if (current==current.getParentDirectory()) break;
    }
    const auto folder=parent.getChildFile("OpenStudio/VoicePacks").getChildFile(provider);
    plain(folder);
    if(folder.isAChildOf(base().getChildFile("references")) || folder.isAChildOf(base().getChildFile(provider == "qwen3-local" ? juce::String(modelId) : provider)))
        fail("Choose a folder outside the reference vault and current model.");
    return folder;
}
juce::File providerRuntime(const juce::String& provider)
{
    const auto* pack = SpeechCloneProvider::indic(provider);
    if (provider != "qwen3-local" && pack == nullptr) fail("Unknown speech model.");
    const auto location=locator(provider);
    if(location.exists())
    {
        if(!location.existsAsFile() || location.getSize()>16384)fail("Invalid voice model location.");
        return customPack(provider, juce::JSON::parse(location)["parent"].toString());
    }
    const auto folder = base().getChildFile(pack != nullptr ? pack->id : modelId);
    plain(folder);
    return folder;
}
// Keep the local reference library and explicit folder picker accessible when
// an external model drive is offline. Never use an implicit fallback location.
juce::File selectedPackForSetup(const juce::String& provider)
{
    try { return providerRuntime(provider); }
    catch (const MissingSpeechDrive&) { return {}; }
}
// A cancelled installer can leave owned staging data, or even a complete pack
// if the app exits just after publication. Persist its destination first.
void rememberSetupLocation(const juce::String& provider, const juce::String& parent)
{
    auto setting = object();
    put(setting, "parent", parent);
    if (base().createDirectory().failed() || !ProjectFileStore::saveJsonDocument(locator(provider), juce::JSON::toString(setting)))
        fail("Could not save the selected speech installation location.");
}
juce::MemoryBlock inventoryCrypt(const juce::MemoryBlock& data, bool protect)
{
   #if JUCE_WINDOWS
    return crypt(data,protect);
   #else
    return VoiceReferenceProtection::crypt(data,protect,VoiceReferenceProtection::Purpose::inventory);
   #endif
}
bool indicReadyAt(const SpeechCloneProvider::IndicPack& pack, const juce::File& root, const juce::File& manifest,
                  juce::String* device, juce::int64* installedModelBytes = nullptr, juce::String* receiptHash = nullptr)
{
    const auto receipt = root.getChildFile("ready.json");
    const auto interpreter = root.getChildFile(environmentPython);
    const auto proof = root.getChildFile("ready.proof");
    plain(receipt); plain(interpreter); plain(proof);
    if (!stampedSpeechPack(root,pack.id) || !receipt.existsAsFile() || receipt.getSize() > 256 * 1024 || !interpreter.existsAsFile()
        || !proof.existsAsFile() || proof.getSize() < 1 || proof.getSize() > 16384) return false;
    juce::MemoryBlock sealed, raw;
    if (!proof.loadFileAsData(sealed) || !receipt.loadFileAsData(raw)) return false;
    try
    {
        const auto decoded = inventoryCrypt(sealed,false);
        const auto claim = juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(decoded.getData()),static_cast<int>(decoded.getSize())));
        if (static_cast<int>(claim["version"])!=1 || claim["sha256"].toString()!=juce::SHA256(raw).toHexString()) return false;
    }
    catch (const VoiceReferenceProtection::AccessError&) { throw; }
    catch (const std::exception&) { return false; }
    const auto record = juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(raw.getData()),static_cast<int>(raw.getSize())));
    const auto configuredDevice = record["device"].toString();
    if (static_cast<int>(record["version"]) != 1 || record["id"].toString() != pack.id
        || record["revision"].toString() != pack.revision || (configuredDevice != "cpu" && configuredDevice != "cuda")
        || !manifest.existsAsFile() || record["requirementsSha256"].toString() != juce::SHA256(manifest).toHexString()) return false;
    const auto* files = record["files"].getArray();
    if (files == nullptr || files->isEmpty() || files->size() > 1024) return false;
    const auto specification = juce::JSON::parse(manifest)["providers"].getProperty(pack.id, {});
    const auto* required = specification["required"].getArray();
    if (required == nullptr || required->isEmpty() || specification["revision"].toString()!=pack.revision) return false;
    juce::StringArray included;
    const auto models = root.getChildFile("model");
    juce::int64 total = 0;
    for (const auto& asset : *files)
    {
        const auto relative = asset["path"].toString();
        const auto hash = asset["sha256"].toString();
        if (relative.isEmpty() || relative.contains("..") || relative.containsAnyOf("\\:") || juce::File::isAbsolutePath(relative)
            || included.contains(relative,true) || hash.length()!=64 || !hash.containsOnly("0123456789abcdef")
            || !(asset["size"].isInt()||asset["size"].isInt64()) || static_cast<juce::int64>(asset["size"])<0) return false;
        const auto path = models.getChildFile(relative);
        plain(path);
        if (!path.isAChildOf(models) || !path.existsAsFile() || path.getSize() != static_cast<juce::int64>(asset["size"])) return false;
        const auto size = static_cast<juce::int64>(asset["size"]);
        if (size > 10LL*1024*1024*1024-total) return false;
        total += size;
        included.add(relative);
    }
    for (const auto& name : *required) if (!included.contains(name.toString())) return false;
    if (device != nullptr) *device = configuredDevice;
    if (installedModelBytes != nullptr) *installedModelBytes = total;
    if (receiptHash != nullptr) *receiptHash = juce::SHA256(raw).toHexString();
    return true;
}
bool indicReady(const SpeechCloneProvider::IndicPack& pack, juce::String* device = nullptr, juce::int64* bytes = nullptr, juce::String* receiptHash = nullptr)
{
    try { return indicReadyAt(pack, providerRuntime(pack.id), assets().getChildFile("indic-speech-models.json"), device, bytes, receiptHash); }
    catch (const VoiceReferenceProtection::AccessError&) { throw; }
    catch (const std::exception&) { return false; }
}
juce::StringArray generateCommand(const juce::String& provider)
{
    const auto root = providerRuntime(provider);
    const bool isIndic = SpeechCloneProvider::indic(provider) != nullptr;
    juce::StringArray command { root.getChildFile(environmentPython).getFullPathName(), "-I", "-B",
        assets().getChildFile(isIndic ? "indic_speech.py" : "voice_clone.py").getFullPathName(), "--root", root.getFullPathName() };
    if (isIndic) command.addArray({ "--provider", provider });
   #if JUCE_WINDOWS
    command.addArray({ "--vault", VoiceCloning::referenceDirectory().getFullPathName() });
   #endif
    return command;
}
juce::var worker(const juce::StringArray& args,const juce::File& result,const std::atomic<bool>& cancelled,int limitMs,int resultLimit=8192,
                 OwnedChildProcess::Priority priority=OwnedChildProcess::Priority::inherit)
{
    if(retirementFault.load())fail("A previous cloning worker did not retire. Restart the app before another request.");
    OwnedChildProcess process;juce::StringPairArray env;env.set("HF_HUB_DISABLE_TELEMETRY","1");env.set("GRADIO_ANALYTICS_ENABLED","False");
    if(cancelled.load())fail("Cloning task cancelled before starting.");
    ProtectedWorkerChannel channel(ProtectedWorkerChannel::Purpose::inventory);
    const bool installingIndic = args.contains("--setup") && args.contains("--provider") &&
        args.contains(assets().getChildFile("indic_speech.py").getFullPathName());
    if (!(installingIndic ? channel.start(process,args,3,env) : process.start(args,3,env,-1,0,priority)))
        fail("Local cloning worker could not start.");
    const auto began=juce::Time::getMillisecondCounterHiRes();char discard[4096];
    while(process.isRunning())
    {
        for(int block=0;block<4;++block)if(process.readProcessOutput(discard,sizeof(discard))==0)break; // Bound drain; never retain provider text/reference output.
        if(cancelled.load()||juce::Time::getMillisecondCounterHiRes()-began>limitMs)
        {
            if(!process.terminateAndWait(5000)){retirementFault.store(true);fail("Cloning worker has not retired. Restart the app before another request.");}
            if (cancelled.load()) fail("Local cloning task cancelled.");
            if (args.contains("--setup"))
                fail("Speech model setup timed out. Check your connection and retry the installation in AI Tools Setup.");
            fail("Local cloning exceeded its time bound. Shorten the cue.");
        }
        juce::Thread::sleep(20);
    }
    if(!process.retirementConfirmed()&&!process.terminateAndWait(5000)){retirementFault.store(true);fail("Cloning worker tree has not retired. Restart the app.");}
    if(cancelled.load())fail("Local cloning task cancelled.");
    if (channel.credentialAccessFailed())
        throw VoiceReferenceProtection::AccessError("OpenStudio could not access the voice key. Unlock Keychain or the desktop keyring and allow access before retrying setup.");
    plain(result);if(!result.existsAsFile()||result.getSize()>resultLimit)fail("Local cloning worker did not publish a bounded result.");
    const auto reply=juce::JSON::parse(result);if(process.getExitCode()!=0||!static_cast<bool>(reply["success"]))fail(reply["error"].toString().isNotEmpty()?reply["error"].toString():"Local cloning failed.");return reply;
}
#include "PrivateSpeechWorker.inc"
#include "ReferenceTranscription.inc"
// A fresh setup can include multi-GB model and dependency downloads.
// Keep this cancellable setup budget separate from inference deadlines.
constexpr int speechSetupLimitMs = 4 * 60 * 60 * 1000;
#include "VoiceDesign.inc"
juce::var libraryAt(const juce::File& root,const juce::String& action,const juce::var& options)
{
    auto result=object();put(result,"success",true);
    if(action=="speechCloneReadDraft")return readTranscriptionDraft(root,options);
    if(action=="speechCloneTranscript"||action=="speechCloneSaveTranscript")return editTranscript(root,action,options);
    if(action=="speechCloneAdd"){put(result,"reference",addReference(root,options));return result;}
    if (action=="speechCloneRename")
    {
        const auto id=identity(options["referenceId"]);
        VoiceRuntimeLock lock("OpenStudio-voice-reference-"+id);
        if (!lock.enter(0)) fail("Finish generation or another edit before renaming.");
        const juce::ScopeGuard unlock{[&]{lock.exit();}};
        auto ref=readReference(root,id);
        if (options["referenceHash"]!=ref["sha256"] || options["previousLabel"]!=ref["label"])
            fail("This voice changed. Reopen the voice library.");
        put(ref,"label",text(options["label"],200));
        saveReference(root,ref);
        put(result,"reference",publicReference(ref));
        return result;
    }
    if(action=="speechCloneDelete")
    {
        if(!options["confirmed"].isBool() || !static_cast<bool>(options["confirmed"]))
            fail("Confirm permanent deletion of this voice and its words.");
        const auto id=identity(options["referenceId"]);VoiceRuntimeLock lock("OpenStudio-voice-reference-"+id);
        if(!lock.enter(0))fail("Finish/cancel generation with this reference before deleting it.");
        const juce::ScopeGuard unlock{[&]{lock.exit();}};
        const auto file=referenceFile(root,id);
        juce::String damagedHash;
        const auto ref=inspectReference(file,damagedHash,[&]{return readReference(root,id);});
        if (ref.isObject())
        {
            if (options.hasProperty("damagedHash") || options["referenceHash"] != ref["sha256"]
                || options["previousLabel"] != ref["label"] || !options.hasProperty("transcriptRevision"))
                fail("This voice changed. Reopen the voice library and review it again.");
            expectTranscript(ref,options);
        }
        else if (damagedHash.isEmpty() || options.hasProperty("referenceHash") || options["damagedHash"] != damagedHash)
            fail("This recording changed or is unavailable. Reopen the voice library.");
        if(!file.existsAsFile()||!file.deleteFile())fail("Owned reference could not be deleted.");
        return result;
    }
    if(action=="speechCloneList")
    {
        plain(root);juce::Array<juce::var> refs;const auto files=referenceRecords(root);if(files.size()>32)fail("The reference vault exceeds 32 entries.");
        juce::Array<juce::var> issues;
        for(const auto& file:files)
        {
            const auto id=identity(file.getFileNameWithoutExtension());
            juce::String damagedHash;
            const auto ref=inspectReference(file,damagedHash,[&]{return readReference(root,id);});
            if (ref.isObject()) { refs.add(publicReference(ref)); continue; }
            auto issue=object();
            put(issue,"id",id);
            put(issue,"error","This saved voice cannot be verified. Check the original account and recording.");
            if (damagedHash.isNotEmpty()) put(issue,"damagedHash",damagedHash);
            issues.add(issue);
        }
        put(result,"references",refs);put(result,"issues",issues);return result;
    }
    fail("Unknown local cloning action.");
}
}
juce::StringArray VoiceCloning::localModelPython(const std::atomic<bool>& cancelled)
{
    return speechPython({11,12,13},cancelled,true);
}

double VoiceCloning::loadAudition(const juce::File& vault, const juce::var& options, juce::AudioBuffer<float>& pcm)
{
    const auto ref=readReference(vault,options["referenceId"]);
    if (options["referenceHash"]!=ref["sha256"]) fail("This voice changed. Reopen the voice library.");
    juce::MemoryBlock raw;
    const juce::ScopeGuard erase{[&]{raw.fillWith(0);}};
    juce::MemoryOutputStream wav(raw,false);
    if (!juce::Base64::convertFromBase64(wav,ref["audio"].toString())) fail("Cannot open protected reference.");
    juce::WavAudioFormat format;
    std::unique_ptr<juce::AudioFormatReader> reader(format.createReaderFor(new juce::MemoryInputStream(wav.getData(),wav.getDataSize(),false),true));
    if (!reader || reader->numChannels!=1 || reader->sampleRate!=static_cast<double>(ref["sampleRate"])
        || reader->lengthInSamples!=std::llround(reader->sampleRate * static_cast<double>(ref["duration"])))
        fail("The voice excerpt is invalid.");
    pcm.setSize(1,static_cast<int>(reader->lengthInSamples));
    if (!reader->read(&pcm,0,pcm.getNumSamples(),0,true,false)) fail("Cannot decode protected reference.");
    return reader->sampleRate;
}

juce::File VoiceCloning::referenceDirectory() { return base().getChildFile("references"); }
juce::var VoiceCloning::saveCapturedReference(const juce::var& options,const juce::MemoryBlock& wav,const juce::File& vault)
{
    auto result=object();
    try
    {
        put(result,"reference",addReference(vault,options,{}, {}, &wav));
        put(result,"success",true);
    }
    catch(const std::exception& e){put(result,"success",false);put(result,"error",juce::String::fromUTF8(e.what()));}
    return result;
}
juce::var VoiceCloning::library(const juce::String& action,const juce::var& options)
{
    try
    {
        if (action=="speechCloneTextDigest")
        {
            const auto value = options["text"];
            if (!value.isString() || value.toString().length() > 16384) fail("Invalid speech text for verification.");
            const auto bytes = value.toString();
            auto result = object();
            put(result,"success",true);
            put(result,"sha256",juce::SHA256(bytes.toRawUTF8(),static_cast<size_t>(bytes.getNumBytesAsUTF8())).toHexString());
            return result;
        }
        if(action=="speechCloneRelease" || action=="speechCloneRename" || action=="speechCloneSaveTranscript" || action=="speechCloneDelete")
        {
            retireInteractive();
            if(action=="speechCloneRelease"){auto result=object();put(result,"success",true);return result;}
        }
        if(action.startsWith("speechDesign"))return designLibrary(referenceDirectory(),action,options);
        if(action=="speechAlignmentVerify") return verifyAlignmentSource(options);
        if(action=="speechAlignmentInspect") return inspectAlignmentSource(options);
        if (action == "speechCloneTranslationStatus")
        {
            const auto provider = options["provider"].toString();
            const auto model = translationDirectory(runtime(), provider);
            const bool runtimeReady = cloneSupported && ready();
            auto result = object();
            put(result, "success", true);
            put(result, "available", cloneSupported);
            put(result, "runtimeReady", runtimeReady);
            put(result, "ready", runtimeReady && translationInstalled(model, provider == "m2m100"));
            return result;
        }
        if(action=="speechCloneAsrStatus")
        {
            auto result=object();put(result,"success",true);put(result,"available",cloneSupported);put(result,"runtimeReady",cloneSupported&&ready());put(result,"ready",cloneSupported&&!retirementFault.load()&&asrReady(multilingualAlignment(options["language"].toString())));return result;
        }
        if(action=="speechCloneStatus")
        {
            const auto provider = options.getProperty("provider","qwen3-local").toString();
            if (const auto* pack = SpeechCloneProvider::indic(provider))
            {
                auto result = object();
                juce::String device;
                juce::int64 modelBytes=0;
                const auto requested=options["installParent"].toString();
                const bool readyToRun = requested.isEmpty() && cloneSupported && !retirementFault.load() && indicReady(*pack, &device, &modelBytes);
                put(result,"success",true); put(result,"available",cloneSupported); put(result,"ready",readyToRun);
                put(result,"supportsCuda",cloneSupported && indicCudaSupported);
                if (cloneSupported)
                {
                    const auto previous=selectedPackForSetup(provider);
                    const auto root = requested.isEmpty()?previous:customPack(provider,requested);
                    if (root == juce::File())
                    {
                        put(result,"installed",false);
                        put(result,"freeDiskBytes",0);
                        put(result,"reason","Reconnect the selected speech drive or choose another empty installation folder.");
                        return result;
                    }
                    if(requested.isNotEmpty() && root!=previous && root.exists())
                        fail("Choose a folder without an existing pack. To reuse downloaded files, select a snapshot separately.");
                    put(result,"installed",!ownedSpeechPackFolders(root).isEmpty());
                    put(result,"installPath",root.getFullPathName());
                    if (readyToRun) put(result,"installedModelBytes",modelBytes);
                    auto ancestor = root;
                    while (!ancestor.isDirectory() && ancestor!=ancestor.getParentDirectory()) ancestor=ancestor.getParentDirectory();
                    const auto free=ancestor.getBytesFreeOnVolume();
                    if(free>=0)put(result,"freeDiskBytes",free);
                }
                put(result,"provider",provider); put(result,"modelRevision",pack->revision); put(result,"device",device);
                put(result,"reason",cloneSupported ? (readyToRun ? juce::String(pack->name)+" is installed for "+device+"."
                    : juce::String(pack->name)+" needs a separate Python environment and verified model files. Choose setup or import a local snapshot.")
                    : juce::String("Indian speech packs need a supported 64-bit desktop and Python 3.11 or 3.10."));
                return result;
            }
            if (provider!="qwen3-local") fail("Unknown local cloning provider.");
            auto result = object();
            const auto requested = options["installParent"].toString();
            const auto previous = selectedPackForSetup(provider);
            const auto root = requested.isEmpty() ? previous : customPack(provider,requested);
            const bool usable = cloneSupported && root != juce::File() && root == previous && !retirementFault.load() && readyAt(root);
            put(result,"success",true);
            put(result,"available",cloneSupported);
            put(result,"ready",usable);
            put(result,"device","cpu");
            if (root == juce::File())
            {
                put(result,"installed",false);
                put(result,"freeDiskBytes",0);
                put(result,"reason","Reconnect the selected model drive or choose another empty installation folder. Your saved voices remain on this computer.");
                return result;
            }
            if (root != previous && root.exists())
                fail("Choose an empty installation location. The existing folder was left unchanged.");
            put(result,"installPath",root.getFullPathName());
            put(result,"installed",root.getChildFile("ready.json").existsAsFile());
            auto ancestor = root;
            while (!ancestor.isDirectory() && ancestor != ancestor.getParentDirectory()) ancestor = ancestor.getParentDirectory();
            const auto free = ancestor.getBytesFreeOnVolume();
            if (free >= 0) put(result,"freeDiskBytes",free);
            if (usable) put(result,"installedModelBytes",juce::int64(2516104532LL));
            const auto requirements = juce::String(setupRequirements) + ". CPU inference, 16 GiB RAM and 12 GiB free for setup. "
                "Downloads 2.52 GB of model files plus pinned Python packages. Your reference and script stay on this computer.";
            put(result,"reason",cloneSupported ? requirements : "This Qwen build needs " + juce::String(setupRequirements) + ".");
            return result;
        }
        return libraryAt(referenceDirectory(),action,options);
    }
    catch(const std::exception& e){auto result=object();put(result,"success",false);put(result,"error",juce::String::fromUTF8(e.what()));return result;}
}
juce::var VoiceCloning::uninstall(const juce::var& options, const std::atomic<bool>& cancelled)
{
    const auto provider = options["provider"].toString();
    if (!cloneSupported || SpeechCloneProvider::indic(provider) == nullptr) fail("Choose an installed Indian speech pack.");
    if (!options["confirmed"].isBool() || !static_cast<bool>(options["confirmed"])) fail("Confirm removal of the selected speech model.");
    VoiceRuntimeLock lock("OpenStudio-voice-runtime");
    if (retirementFault.load() || !lock.enter(0)) fail("Finish the active speech task before removing its files.");
    const juce::ScopeGuard release{[&]{lock.exit();}};
    auto result = object();
    retireInteractive();
    const bool removed=removeOwnedSpeechPack(providerRuntime(provider),cancelled);
    if(removed && !locator(provider).deleteFile())fail("Pack removed, but its installation setting could not be cleared.");
    put(result,"removed",removed);
    put(result,"success",true); put(result,"provider",provider); put(result,"ready",false);
    return result;
}
juce::var VoiceCloning::setup(const juce::var& options,const juce::File& workspace,const std::atomic<bool>& cancelled)
{
    if (!options["confirmed"].isBool() || !static_cast<bool>(options["confirmed"]))
        fail("Confirm the cloning model/runtime download explicitly.");
    VoiceRuntimeLock lock("OpenStudio-voice-runtime");if(!lock.enter(0))fail("A cloning runtime task is already running.");const juce::ScopeGuard unlock{[&]{lock.exit();}};
    retireInteractive();
    const auto provider = options.getProperty("provider", "qwen3-local").toString();
    if (const auto* pack = SpeechCloneProvider::indic(provider))
    {
        if (!cloneSupported) fail("Indian speech packs need a supported 64-bit desktop and Python 3.11 or 3.10.");
        const auto device = options.getProperty("device", "cpu").toString();
        if (device != "cpu" && (!indicCudaSupported || device != "cuda")) fail("Choose a supported inference device for this speech model.");
        const auto requested=options["installParent"].toString();
        const auto previous=selectedPackForSetup(provider);
        if (requested.isEmpty() && previous==juce::File()) throw MissingSpeechDrive{};
        const auto destination=requested.isEmpty()?previous:customPack(provider,requested);
        if (destination!=previous && ((previous!=juce::File() && !ownedSpeechPackFolders(previous).isEmpty()) || destination.exists()))
            fail("Remove the existing pack first or choose an empty installation location.");
        if (destination.getSiblingFile(destination.getFileName()+".removing").exists())
            fail("Finish removing the previous speech pack before installing again.");
        const auto source = options["sourcePath"].toString();
        const auto snapshot = juce::File::isAbsolutePath(source) ? juce::File(source) : juce::File();
        if (snapshot != juce::File()) plain(snapshot);
        if (destination==previous) recoverSpeechPack(destination, snapshot, cancelled);
        if (source.isNotEmpty() && !snapshot.isDirectory())
            fail("Choose a local model snapshot folder.");
        auto args = speechPython({11, 10}, cancelled, true);
        if (args.isEmpty()) fail("Install 64-bit Python 3.11 or 3.10 with venv and restart OpenStudio before setting up this speech pack.");
        if (destination!=previous)
        {
            // Never restore or erase a different installation's staged files
            // just because this parent was selected in the folder picker.
            if (!ownedSpeechPackFolders(destination).isEmpty() ||
                destination.getSiblingFile(destination.getFileName()+".previous").exists())
                fail("Choose an empty location. Files from a previous installation have been preserved.");
            rememberSetupLocation(provider, requested);
        }
        const auto report = workspace.getChildFile("setup.json");
        args.addArray({"-I", "-B", assets().getChildFile("indic_speech.py").getFullPathName(),
            "--setup", "--provider", provider, "--root", destination.getFullPathName(), "--device", device, "--result", report.getFullPathName()});
        if (source.isNotEmpty()) args.addArray({"--source", source});
        const auto result = worker(args, report, cancelled, speechSetupLimitMs);
        if(!indicReadyAt(*pack,destination,assets().getChildFile("indic-speech-models.json"),nullptr))
            fail("Setup finished without a verified speech pack at the chosen location.");
        if (!indicReady(*pack)) fail("Setup finished without a complete verified speech installation. Check the selected model and retry.");
        return result;
    }
    if (provider != "qwen3-local") fail("Unknown local cloning provider.");
    if (!cloneSupported) fail("This Qwen build needs " + juce::String(setupRequirements) + ".");
    const auto requested = options["installParent"].toString();
    const auto previous = selectedPackForSetup(provider);
    if (requested.isEmpty() && previous == juce::File()) throw MissingSpeechDrive{};
    const auto destination = requested.isEmpty() ? previous : customPack(provider,requested);
    if (destination != previous && destination.exists())
        fail("Choose an empty installation location. The existing folder was left unchanged.");
   #if JUCE_WINDOWS
    auto args = speechPython({13},cancelled,true);
   #else
    auto args = speechPython({12,13,11},cancelled,true);
   #endif
    if (args.isEmpty()) fail("No compatible CPython with venv and ensurepip found. Local voice cloning needs " + juce::String(setupRequirements) + ".");
    const auto report = workspace.getChildFile("setup.json");
    // Remember a new destination before setup so cancelled installs can resume
    // on that drive. Never redirect a repair to an existing third-party env.
    if (destination != previous)
    {
        if (previous != juce::File() && readyAt(previous)) fail("An active Qwen installation already exists. Its location has been preserved.");
        rememberSetupLocation(provider, requested);
    }
    args.addArray({"-I", "-B",assets().getChildFile("voice_clone.py").getFullPathName(),"--setup","--root",destination.getFullPathName(),"--result",report.getFullPathName()});
    const auto result = worker(args,report,cancelled,speechSetupLimitMs);
    if (!readyAt(destination)) fail("Qwen setup did not produce a verified installation. Check the drive and retry.");
    return result;
}
juce::var VoiceCloning::transcription(const juce::String& mode,const juce::var& options,const juce::File& workspace,const std::atomic<bool>& cancelled)
{
    return runTranscription(mode,options,workspace,cancelled);
}
juce::var VoiceCloning::translateCue(const juce::String& mode, const juce::var& options,
                                    const juce::File& workspace, const std::atomic<bool>& cancelled)
{
    if (!cloneSupported || !ready()) fail("Set up Qwen3-TTS in AI Tools Setup first. Translation uses its Python runtime.");
    VoiceRuntimeLock lease("OpenStudio-voice-runtime");
    if (!lease.enter(0)) fail("Finish the active local speech task first.");
    const juce::ScopeGuard release { [&] { lease.exit(); } };
    const auto provider = options.getProperty("provider", "opus").toString();
    const auto model = translationDirectory(runtime(), provider);
    plain(model);
    const auto result = workspace.getChildFile("translation-result.json");
    juce::StringArray args { runtime().getChildFile(environmentPython).getFullPathName(), "-I", "-B",
        assets().getChildFile("cue_translation.py").getFullPathName(), "--model-dir", model.getFullPathName(),
        "--result", result.getFullPathName(), "--provider", provider };
    if (mode == "cueTranslationSetup")
    {
        if (!options["confirmed"].isBool() || !static_cast<bool>(options["confirmed"])) fail("Confirm the optional translation download.");
        args.add("--setup");
        return worker(args, result, cancelled, 10 * 60 * 1000);
    }
    const auto source = options["text"].toString().trim();
    const auto language = [&](const char* name) {
        const auto tag = options[name].toString().upToFirstOccurrenceOf("-", false, false).toLowerCase();
        if (!options[name].isString() || tag.length() < 2 || tag.length() > 3 || !tag.containsOnly("abcdefghijklmnopqrstuvwxyz"))
            fail("Choose an explicit source and target language.");
        return tag;
    };
    const auto sourceLanguage = language("sourceLanguage");
    const auto targetLanguage = language("targetLanguage");
    if (mode != "cueTranslate" || !options["text"].isString() || source.isEmpty() || source.length() > 600
        || sourceLanguage == targetLanguage || (provider == "opus" && (sourceLanguage != "en" || targetLanguage != "es")))
        fail("Choose a saved cue of up to 600 characters and a supported translation direction.");
    auto input = object();
    put(input, "text", source);
    put(input, "sourceLanguage", sourceLanguage);
    put(input, "targetLanguage", targetLanguage);
    const auto request = workspace.getChildFile("cue-text.json");
    if (!ProjectFileStore::saveJsonDocument(request, juce::JSON::toString(input))) fail("Could not prepare the translation request.");
    args.addArray({ "--input", request.getFullPathName() });
    return worker(args, result, cancelled, 120000);
}
juce::var VoiceCloning::design(const juce::String& mode,const juce::var& options,const juce::File& workspace,const std::atomic<bool>& cancelled)
{
    return runVoiceDesign(mode,options,workspace,cancelled);
}
juce::String VoiceCloning::languageTag(const juce::String& name)
{
    static constexpr const char* languages[][2]={{"English","en"},{"Chinese","zh"},{"Japanese","ja"},{"Korean","ko"},{"German","de"},{"French","fr"},{"Russian","ru"},{"Portuguese","pt"},{"Spanish","es"},{"Italian","it"}};
    for(const auto& language:languages)if(name==language[0])return language[1];
    return {};
}
juce::String VoiceCloning::languageTag(const juce::String& provider, const juce::String& name)
{
    if (provider == "qwen3-local") return languageTag(name);
    if (name == "Bengali" && SpeechCloneProvider::indic(provider) != nullptr) return "bn";
    if (name == "Hindi" && provider == SpeechCloneProvider::indicF5.id) return "hi";
    return {};
}
struct VoiceCloning::BatchSession::Impl
{
    Impl(const juce::File& directory, const juce::String& selected, bool own) : project(directory), provider(selected), ownsLock(own)
    {
        if(ownsLock)
        {
            if(!runtimeLock.enter(0))fail("Cloning setup/generation is already running in another app instance.");
            retireInteractive();
        }
    }
    ~Impl()
    {
        if(!retire())retirementFault.store(true);
        if(ownsLock)runtimeLock.exit();
    }
    bool retire()
    {
       #if JUCE_WINDOWS
        if(writer!=nullptr){CloseHandle(writer);writer=nullptr;}
       #else
        if(writer>=0){::close(writer);writer=-1;}
       #endif
        return child.retirementConfirmed()||child.terminateAndWait(5000);
    }
    juce::File project;
    juce::String provider;
    bool ownsLock;
    VoiceRuntimeLock runtimeLock{"OpenStudio-voice-runtime"};
    OwnedChildProcess child;
   #if JUCE_WINDOWS
    HANDLE writer=nullptr;
   #else
    int writer=-1;
    // A private socket supplies the worker's stdin. The OS credential and the
    // plaintext recording never cross argv, the WebView, or a staging file.
    void sendBytes(const void* source, size_t remaining, const std::atomic<bool>& cancelled, double deadline)
    {
        auto* data = static_cast<const char*>(source);
        while (remaining != 0)
        {
            if (cancelled.load()) fail("Local cloning task cancelled.");
            if (juce::Time::getMillisecondCounterHiRes() > deadline)
                fail("The local speech worker timed out reading its request.");
           #if JUCE_MAC
            const auto count = ::send(writer, data, remaining, MSG_DONTWAIT);
           #else
            const auto count = ::send(writer, data, remaining, MSG_DONTWAIT | MSG_NOSIGNAL);
           #endif
            if (count < 0 && errno == EINTR) continue;
            if (count < 0 && (errno == EAGAIN || errno == EWOULDBLOCK))
            {
                if (!child.isRunning()) fail("The local speech worker stopped reading its request.");
                juce::Thread::sleep(5);
                continue;
            }
            if (count <= 0) fail("Could not send the reference to the local speech worker.");
            data += count;
            remaining -= static_cast<size_t>(count);
        }
    }
   #endif
    double started=0, lastReply=0;
};

VoiceCloning::BatchSession::BatchSession(const juce::File& project, const juce::String& provider, bool own) : impl(std::make_unique<Impl>(project,provider,own)) {}
VoiceCloning::BatchSession::~BatchSession()=default;
void VoiceCloning::BatchSession::finish()
{
    if(!impl->retire())
    {
        retirementFault.store(true);
        fail("The batch cloning worker did not retire. Restart the app before another request.");
    }
}
juce::var VoiceCloning::BatchSession::render(const juce::File& folder,const std::atomic<bool>& cancelled,const juce::var& reference)
{
    constexpr double cueLimitMs=15*60*1000;
    const auto began=juce::Time::getMillisecondCounterHiRes();
    if(retirementFault.load())fail("A previous cloning worker did not retire. Restart the app before another request.");
    if(cancelled.load())fail("Local cloning task cancelled.");
    const auto requestId=folder.getFileName();
    const juce::Uuid parsed(requestId);
    if(folder.getParentDirectory()!=impl->project||(parsed.toString()!=requestId&&parsed.toDashedString()!=requestId))
        fail("The cloning request does not belong to the reviewed batch.");
    const auto report=folder.getChildFile("clone-result.json");
    plain(report);
    if(report.exists())fail("This batch request already has a cloning result.");
    // Retire before request staging can be deleted on cancellation or failure.
    bool accepted=false;
    const juce::ScopeGuard cleanup{[&]{if(!accepted&&!impl->retire())retirementFault.store(true);}};
    // Admit a fresh process after an idle interval, or before a new cue could
    // extend the 30-minute session bound. Python independently expires idle input.
    if(!impl->child.isRunning()||began-impl->lastReply>45000||began-impl->started>=cueLimitMs)
    {
        finish();
       #if JUCE_WINDOWS
        HANDLE reader=nullptr;
        if(!CreatePipe(&reader,&impl->writer,nullptr,4096))fail("Could not prepare the local cloning batch.");
        const juce::ScopeGuard closeReader{[&]{CloseHandle(reader);}};
        const auto inputHandle = reinterpret_cast<std::intptr_t>(reader);
       #else
        int sockets[2]{};
        if (::socketpair(AF_UNIX, SOCK_STREAM, 0, sockets) != 0) fail("Could not open the private speech channel.");
        const auto inputHandle = sockets[0];
        impl->writer = sockets[1];
        const juce::ScopeGuard closeReader{[&]{::close(inputHandle);}};
        for (const int fd : sockets)
            if (fd <= STDERR_FILENO || ::fcntl(fd, F_SETFD, FD_CLOEXEC) < 0)
                fail("Cannot isolate the private speech channel.");
       #if JUCE_MAC
        const int enabled = 1;
        if (::setsockopt(impl->writer, SOL_SOCKET, SO_NOSIGPIPE, &enabled, sizeof(enabled)) != 0)
            fail("Cannot configure the private speech channel.");
       #endif
       #endif
        juce::StringPairArray environment;
        environment.set("HF_HUB_DISABLE_TELEMETRY","1");environment.set("GRADIO_ANALYTICS_ENABLED","False");
        auto args=generateCommand(impl->provider);
        args.addArray({"--batch-project",impl->project.getFullPathName()});
        if(!impl->child.start(args,0,environment,inputHandle,0,OwnedChildProcess::Priority::belowNormal))
            fail("The batch cloning worker could not start.");
        impl->started=began;
    }
    const auto line=requestId+"\n";
   #if JUCE_WINDOWS
    juce::ignoreUnused(reference);
    // Only the ID is sent. Windows workers open the DPAPI record themselves.
    DWORD written=0;
    const auto length=static_cast<DWORD>(line.getNumBytesAsUTF8());
    if(!WriteFile(impl->writer,line.toRawUTF8(),length,&written,nullptr)||written!=length)
        fail("The batch cloning worker stopped before accepting the request.");
   #else
    const auto record = juce::JSON::toString(reference,true);
    const auto length = record.getNumBytesAsUTF8();
    if (length == 0 || length > 8*1024*1024) fail("Invalid private voice record size.");
    const auto header = line + juce::String(static_cast<int>(length)) + "\n";
    const double deadline = began + 60000.0;
    impl->sendBytes(header.toRawUTF8(),header.getNumBytesAsUTF8(),cancelled,deadline);
    impl->sendBytes(record.toRawUTF8(),length,cancelled,deadline);
   #endif
    while(!report.existsAsFile())
    {
        if(cancelled.load())fail("Local cloning task cancelled.");
        if(juce::Time::getMillisecondCounterHiRes()-began>cueLimitMs)fail("Local cloning exceeded its time bound. Shorten the cue.");
        if(!impl->child.isRunning()&&!report.existsAsFile())fail("The batch cloning worker stopped before publishing its result.");
        juce::Thread::sleep(20);
    }
    if(cancelled.load())fail("Local cloning task cancelled.");
    plain(report);
    if(report.getSize()>8192)fail("The batch cloning result is oversized.");
    const auto reply=juce::JSON::parse(report);
    if(reply["requestId"].toString()!=requestId)fail("The batch cloning result belongs to another cue.");
    if(!static_cast<bool>(reply["success"]))fail(reply["error"].toString().isNotEmpty()?reply["error"].toString():"Local cloning failed.");
    accepted=true;
    impl->lastReply=juce::Time::getMillisecondCounterHiRes();
    return reply;
}
juce::MemoryBlock VoiceCloning::generate(const juce::var& options,juce::var& job,const juce::File& folder,const std::atomic<bool>& cancelled,BatchSession* batch)
{
    const auto generation=voicePool().generation.load();
    const auto provider = job["provider"].toString();
    const auto* pack = SpeechCloneProvider::indic(provider);
    const auto language=options.hasProperty("language")?options["language"].toString():juce::String("English");
    if(languageTag(provider,language).isEmpty())fail("Choose a supported cloning output language explicitly.");
    if(pack != nullptr && options["modelRevision"].toString() != pack->revision) fail("The requested speech model revision changed. Refresh and review the voice selection.");
    const auto id=identity(options["referenceId"]);VoiceRuntimeLock lock("OpenStudio-voice-reference-"+id);
    if(!lock.enter(0))fail("This voice reference is in use in another app instance.");
    const juce::ScopeGuard unlock{[&]{lock.exit();}};
    VoiceRuntimeLock runtimeLock("OpenStudio-voice-runtime");
    if(!batch&&!runtimeLock.enter(0))fail("Cloning setup/generation is already running in another app instance.");
    const juce::ScopeGuard releaseRuntime{[&]{if(!batch)runtimeLock.exit();}};
    juce::String receiptHash;
    if(!cloneSupported || !(pack ? indicReady(*pack,nullptr,nullptr,&receiptHash) : ready()))fail("Install the selected voice model in AI Tools Setup before generating speech.");
    const auto vault=referenceDirectory();const auto ref=readReference(vault,id),captured=requestReference(ref);
    if(options["referenceHash"].toString()!=ref["sha256"].toString())fail("The selected reference changed. Refresh and select it again.");
    expectTranscript(ref,options);
    if(pack != nullptr && pack->needsTranscript && ref["transcript"]["sha256"].toString().isEmpty())
        fail("IndicF5 needs the reviewed words spoken in the selected reference. Save its transcript before generating.");
    if(job["text"].toString().length()>SpeechCloneProvider::textLimit(provider)||static_cast<double>(job["rate"])!=1)fail("Shorten the text to this voice model's phrase limit and choose normal speaking rate.");
    if (pack != nullptr)
    {
        const auto seed=options.hasProperty("seed")?options["seed"]:juce::var(juce::Random::getSystemRandom().nextInt(0x7fffffff));
        if(!(seed.isInt() || seed.isInt64()) || static_cast<juce::int64>(seed)<0 || static_cast<juce::int64>(seed)>0x7fffffff)
            fail("Invalid speech variation seed.");
        put(job,"seed",seed);
    }
    put(job,"clone",captured);put(job,"modelRevision",pack != nullptr ? pack->revision : revision);put(job,"voiceId",id);put(job,"voiceName",ref["label"]);put(job,"language",language);
    if(!ProjectFileStore::saveJsonDocument(folder.getChildFile("job.json"),juce::JSON::toString(job)))fail("Cloning history could not be captured.");
    const auto input=folder.getChildFile("clone-input.json"),output=folder.getChildFile("clone-output.wav"),report=folder.getChildFile("clone-result.json");
    const juce::ScopeGuard cleanup{[&]{input.deleteFile();output.deleteFile();report.deleteFile();}};
    if(!ProjectFileStore::saveJsonDocument(input,juce::JSON::toString(job)))fail("Cloning request could not be captured.");
    IdleVoice lease;
    if(!batch && options["interactive"].isBool() && static_cast<bool>(options["interactive"]))
    {
        const auto root=providerRuntime(provider);
        const auto key=folder.getParentDirectory().getFullPathName()+"|"+root.getFullPathName()+"|"
            +juce::String(root.getChildFile("ready.json").getLastModificationTime().toMilliseconds())+"|"
            +juce::JSON::toString(captured,true);
        auto& pool=voicePool();
        {
            const std::lock_guard<std::mutex> guard(pool.mutex);
            lease=std::move(pool.idle);
        }
        if(!lease.worker || lease.key!=key || lease.count>=16)
        {
            lease={};
            lease.worker=std::make_unique<BatchSession>(folder.getParentDirectory(),provider,false);
            lease.key=key;
        }
        ++lease.count;
        batch=lease.worker.get();
    }
    else if(!batch)retireInteractive();
    juce::var completed;
    auto privateInput=ref;
   #if !JUCE_WINDOWS
    if (pack)
    {
        privateInput=object();
        put(privateInput,"reference",ref);
        put(privateInput,"receipt",receiptHash);
    }
   #endif
    if (batch) completed = batch->render(folder,cancelled,privateInput);
    else
    {
       #if JUCE_WINDOWS
        auto args=generateCommand(provider);
        args.addArray({"--request",input.getFullPathName(),"--reference",referenceFile(vault,id).getFullPathName(),"--output",output.getFullPathName(),"--result",report.getFullPathName()});
        completed = worker(args,report,cancelled,15*60*1000,8192,OwnedChildProcess::Priority::belowNormal);
       #else
        BatchSession single(folder.getParentDirectory(),provider,false);
        completed = single.render(folder,cancelled,privateInput);
        single.finish();
       #endif
    }
    if(completed["language"].toString()!=language)fail("The cloning engine did not confirm the requested output language.");
    if (pack != nullptr)
    {
        if (!completed["completed"].isBool() || !static_cast<bool>(completed["completed"])
            || completed["requestId"].toString()!=folder.getFileName() || completed["provider"].toString()!=provider
            || completed["modelRevision"].toString()!=pack->revision
            || !SpeechCloneProvider::validIndicPolicy(*pack, language, captured, completed["generationPolicy"]))
            fail("The speech worker returned an incomplete or mismatched generation result.");
        if(!completed.hasProperty("seed")||static_cast<int>(completed["seed"])!=static_cast<int>(job["seed"]))
            fail("The speech worker did not confirm the requested seed.");
        put(job,"gainDb",completed["gainDb"]);put(job,"peak4x",completed["peak4x"]);
        put(job,"completed",true);
    }
    else
    {
        if(!completed["endOfSpeech"].isBool()||!static_cast<bool>(completed["endOfSpeech"])||!SpeechCloneProvider::validQwenPolicy(ref, completed["generationPolicy"]))
            fail("The cloning engine did not confirm end-of-speech and the requested reference mode.");
        put(job,"endOfSpeech",true);
    }
    put(job,"generationPolicy",completed["generationPolicy"]);put(job,"inferenceSeconds",completed["seconds"]);
    if(batch){put(job,"reusedModel",completed["reusedModel"]);put(job,"reusedPrompt",completed["reusedPrompt"]);}
    if(juce::JSON::toString(requestReference(readReference(vault,id)))!=juce::JSON::toString(captured))fail("Reference identity changed during synthesis.");
    plain(output);juce::MemoryBlock bytes;
    if(!output.existsAsFile()||output.getSize()>(pack!=nullptr?8:4)*1024*1024||!output.loadFileAsData(bytes))fail("The cloning worker returned no bounded audio file.");
    if (pack != nullptr)
    {
        juce::WavAudioFormat wav;
        std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(new juce::MemoryInputStream(bytes,false),true));
        if (!reader || !(completed["frames"].isInt() || completed["frames"].isInt64()) || reader->lengthInSamples < 1
            || reader->lengthInSamples != static_cast<juce::int64>(completed["frames"]) || reader->lengthInSamples > 60*24000
            || reader->sampleRate != 24000 || reader->numChannels != 1 || static_cast<int>(completed["sampleRate"]) != 24000)
            fail("The worker completion record does not match its generated audio.");
        put(job,"device",completed["device"]);
    }
    if(lease.worker && lease.count<16 && !cancelled.load())
    {
        auto& pool=voicePool();
        const std::lock_guard<std::mutex> guard(pool.mutex);
        if(generation==pool.generation.load() && !pool.idle.worker)pool.idle=std::move(lease);
    }
    return bytes;
}

juce::var VoiceCloning::regression(const juce::File& directory, const juce::String& modelParent,
                                  const juce::String& banglaSnapshot)
{
    auto result=object();juce::Array<juce::var> checks;bool pass=true;
    const auto check=[&](const char* name,bool ok){auto entry=object();put(entry,"name",name);put(entry,"pass",ok);checks.add(entry);pass=pass&&ok;};
    const auto rejects=[](const std::function<void()>& fn){try{fn();return false;}catch(...){return true;}};
    const auto confirmDeletion=[](const juce::var& ref){
        auto request=object();put(request,"confirmed",true);put(request,"referenceId",ref["id"]);
        put(request,"referenceHash",ref["sha256"]);put(request,"previousLabel",ref["label"]);
        put(request,"transcriptRevision",ref["transcript"].getProperty("revision",0));
        return request;
    };
    try
    {
        if(directory.exists())fail("Use a fresh cloning regression directory.");
        directory.createDirectory();
        {
            const juce::ScopedValueSetter<juce::File> profile(OpenStudioProductionData::reviewRoot,
                                                               directory.getChildFile("translation-status"));
            for (const juce::String provider : { "opus", "m2m100" })
            {
                const auto model = translationDirectory(runtime(), provider);
                auto options = object();
                put(options, "provider", provider);
                const auto status = LocalSpeech::library("speechCloneTranslationStatus", options);
                check(provider == "opus" ? "opus_status_read_only" : "m2m100_status_read_only",
                      static_cast<bool>(status["success"]) && status["ready"].isBool()
                      && !static_cast<bool>(status["runtimeReady"]) && !static_cast<bool>(status["ready"])
                      && !translationInstalled(model, provider == "m2m100") && !model.exists());
            }
            auto invalid = object();
            put(invalid, "provider", "../bad");
            check("translation_status_rejects_unknown_model",
                  !static_cast<bool>(LocalSpeech::library("speechCloneTranslationStatus", invalid)["success"]));
        }
        {
            auto input=object();
            const auto words=juce::String::fromUTF8("Caf\xc3\xa9 \xf0\x9f\x8e\x99");
            put(input,"text",words);
            const auto reply=LocalSpeech::library("speechCloneTextDigest",input);
            check("webview_voice_digest_utf8",static_cast<bool>(reply["success"]) && reply["sha256"].toString()==transcriptHash(words));
            put(input,"text",juce::String::repeatedString("x",16385));
            check("webview_voice_digest_size_limit",!static_cast<bool>(LocalSpeech::library("speechCloneTextDigest",input)["success"]));
        }
        {
            const juce::ScopedValueSetter<juce::File> profile(OpenStudioProductionData::reviewRoot, directory.getChildFile("drive-test"));
            const auto missing = directory.getChildFile("disconnected");
            auto setting = object();
            put(setting,"parent",missing.getFullPathName());
            const auto location = locator("qwen3-local");
            if (base().createDirectory().failed() || !ProjectFileStore::saveJsonDocument(location,juce::JSON::toString(setting)))
                fail("Could not create the offline drive fixture.");
            const auto offline=library("speechCloneStatus",{});
            check("qwen_missing_drive_preserves_reference_catalogue",static_cast<bool>(offline["success"]) &&
                  !static_cast<bool>(offline["ready"]) && static_cast<bool>(offline["available"])==cloneSupported &&
                  static_cast<bool>(library("speechCloneList",{})["success"]));
            auto choice=object();
            put(choice,"installParent",directory.getFullPathName());
            const auto candidate=library("speechCloneStatus",choice);
            check("qwen_folder_preview_does_not_redirect_setup",static_cast<bool>(candidate["success"]) &&
                  candidate["installPath"].toString()==customPack("qwen3-local",directory.getFullPathName()).getFullPathName()
                  && juce::JSON::parse(location)["parent"].toString()==missing.getFullPathName() &&
                  rejects([]{runtime();}) && !missing.exists());
            const auto provider=SpeechCloneProvider::banglaBox.id;
            if (!ProjectFileStore::saveJsonDocument(locator(provider),juce::JSON::toString(setting)))
                fail("Could not create the offline speech pack fixture.");
            auto inspect=object();
            put(inspect,"provider",provider);
            const auto unavailable=library("speechCloneStatus",inspect);
            put(inspect,"installParent",directory.getFullPathName());
            const auto preview=library("speechCloneStatus",inspect);
            check("indic_disconnected_drive_keeps_picker_and_never_redirects",
                  static_cast<bool>(unavailable["success"]) && !static_cast<bool>(unavailable["ready"])
                  && static_cast<bool>(preview["success"]) && (!cloneSupported ||
                      preview["installPath"].toString()==customPack(provider,directory.getFullPathName()).getFullPathName())
                  && rejects([&]{providerRuntime(provider);}) && !missing.exists());
            rememberSetupLocation(provider,directory.getFullPathName());
            const auto chosen=customPack(provider,directory.getFullPathName());
            const auto partial=chosen.getSiblingFile(chosen.getFileName()+".install-1234abcd");
            partial.createDirectory();
            partial.getChildFile(".openstudio-pack").replaceWithText(provider);
            check("indic_interrupted_setup_retains_selected_folder",
                  providerRuntime(provider)==chosen && ownedSpeechPackFolders(providerRuntime(provider)).contains(partial));
            std::atomic<bool> resume{false};
            recoverSpeechPack(providerRuntime(provider),{},resume);
            check("indic_interrupted_setup_recovers_only_staging",!partial.exists() && !chosen.exists()
                  && providerRuntime(provider)==chosen);
        }
        {
            const auto& pack = SpeechCloneProvider::banglaBox;
            const auto root = directory.getChildFile(pack.id);
            const auto manifestFile = directory.getChildFile("fixture-speech-manifest.json");
            const auto receipt = root.getChildFile("ready.json");
            const auto model = root.getChildFile("model/fixture.bin");
            auto spec = object(), catalogue=object(), models=object();
            juce::Array<juce::var> required; required.add("fixture.bin");
            put(spec,"required",required); put(spec,"revision",pack.revision); put(models,pack.id,spec); put(catalogue,"providers",models);
            manifestFile.replaceWithText(juce::JSON::toString(catalogue));
            const auto external=customPack(pack.id,directory.getFullPathName());
            check("indic_destination_is_provider_scoped",external==directory.getChildFile("OpenStudio/VoicePacks").getChildFile(pack.id));
            check("indic_no_creation_on_status_check",!external.exists());
            check("indic_reject_relative_install_root",rejects([&]{customPack(pack.id,"relative");}));
            check("indic_disconnected_drive_has_no_fallback",rejects([&]{customPack(pack.id,directory.getChildFile("not-mounted").getFullPathName());}));
            check("indic_missing_pack_not_ready",!indicReadyAt(pack,root,manifestFile,nullptr));
            const auto python=root.getChildFile(environmentPython);
            python.getParentDirectory().createDirectory(); python.replaceWithText("test fixture only");
            root.getChildFile(".openstudio-pack").replaceWithText(pack.id);
            check("nested_pack_destination_rejected",rejects([&]{customPack("qwen3-local",python.getParentDirectory().getFullPathName());}));
            model.getParentDirectory().createDirectory(); model.replaceWithText("model fixture");
            auto marker=object(), file=object(); juce::Array<juce::var> files;
            put(marker,"version",1); put(marker,"id",pack.id); put(marker,"revision",pack.revision); put(marker,"device","cpu");
            put(marker,"requirementsSha256",juce::SHA256(manifestFile).toHexString());
            put(file,"path","fixture.bin"); put(file,"size",model.getSize()); put(file,"sha256",juce::SHA256(model).toHexString()); files.add(file);
            put(marker,"files",files); receipt.replaceWithText(juce::JSON::toString(marker));
            auto seal=[&]{
                auto claim=object();put(claim,"version",1);put(claim,"sha256",juce::SHA256(receipt).toHexString());
                const auto json=juce::JSON::toString(claim);
                const auto encrypted=inventoryCrypt(juce::MemoryBlock(json.toRawUTF8(),static_cast<size_t>(json.getNumBytesAsUTF8())),true);
                return root.getChildFile("ready.proof").replaceWithData(encrypted.getData(),encrypted.getSize());
            };
            check("indic_unprotected_model_receipt_rejected",!indicReadyAt(pack,root,manifestFile,nullptr));
            if(!seal())fail("Could not prepare protected speech pack test receipt.");
            juce::String selectedDevice;
            juce::int64 installedBytes=0;
            check("indic_verified_install_reports_device_and_bytes",indicReadyAt(pack,root,manifestFile,&selectedDevice,&installedBytes)
                  &&selectedDevice=="cpu"&&installedBytes==model.getSize());
            const auto interrupted = root.getSiblingFile(root.getFileName() + ".previous");
            const auto stale = root.getSiblingFile(root.getFileName() + ".install-1234abcd");
            const auto unknown = root.getSiblingFile(root.getFileName() + ".install-1234abcx");
            const std::atomic<bool> running { false };
            stale.createDirectory();
            stale.getChildFile(".openstudio-pack").replaceWithText(pack.id);
            stale.getChildFile("model.bin").replaceWithText("partial");
            unknown.createDirectory();
            unknown.getChildFile("keep").replaceWithText("not a pack");
            check("indic_setup_protects_staging_import", rejects([&] { recoverSpeechPack(root, stale, running); })
                  && stale.getChildFile("model.bin").existsAsFile());
            check("indic_setup_simulate_interrupted_rename", root.moveFileTo(interrupted));
            recoverSpeechPack(root, {}, running);
            check("indic_setup_restores_protected_pack", !interrupted.exists()
                  && indicReadyAt(pack, root, manifestFile, &selectedDevice, &installedBytes));
            check("indic_setup_reclaims_only_owned_stage", !stale.exists() && unknown.getChildFile("keep").existsAsFile());
            interrupted.createDirectory();
            interrupted.getChildFile("keep").replaceWithText("not a backup");
            check("indic_setup_preserves_unknown_backup", rejects([&] { recoverSpeechPack(root, {}, running); })
                  && interrupted.getChildFile("keep").existsAsFile() && receipt.existsAsFile());
            interrupted.getChildFile("keep").deleteFile();
            interrupted.deleteFile();
            model.appendText("changed");
            check("indic_truncated_or_replaced_model_is_not_ready",!indicReadyAt(pack,root,manifestFile,nullptr));
            model.replaceWithText("model fixture"); put(marker,"revision","stale"); receipt.replaceWithText(juce::JSON::toString(marker));
            seal();
            check("indic_install_for_different_revision_is_not_ready",!indicReadyAt(pack,root,manifestFile,nullptr));
            put(marker,"revision",pack.revision); auto invalidFile=file.clone(); put(invalidFile,"path","../fixture.bin");
            juce::Array<juce::var> invalidFiles; invalidFiles.add(invalidFile); put(marker,"files",invalidFiles); receipt.replaceWithText(juce::JSON::toString(marker));
            seal();
            check("indic_unsafe_install_receipt_is_not_ready",!indicReadyAt(pack,root,manifestFile,nullptr));

            std::atomic<bool> stopped{false};
            const auto sibling=root.getSiblingFile("other-user-files");
            sibling.replaceWithText("Reference and take ownership fixture.");
            root.getChildFile(".openstudio-pack").deleteFile();
            check("indic_uninstall_preserves_unrecognized_root",rejects([&]{removeOwnedSpeechPack(root,stopped);})&&receipt.existsAsFile());
            root.getChildFile(".openstudio-pack").replaceWithText(SpeechCloneProvider::indicF5.id);
            check("indic_uninstall_preserves_other_provider_moved_here",rejects([&]{removeOwnedSpeechPack(root,stopped);})&&receipt.existsAsFile());
            const auto previous=root.getSiblingFile(root.getFileName()+".previous");
            const auto partial=root.getSiblingFile(root.getFileName()+".install-abcd1234");
            const auto quarantine=root.getSiblingFile(root.getFileName()+".removing");
            const auto unrelated=root.getSiblingFile(root.getFileName()+".install-unowned1");
            for (const auto& owned : {root,previous,partial,quarantine})
            {
                owned.createDirectory(); owned.getChildFile(".openstudio-pack").replaceWithText(pack.id);
                owned.getChildFile("sample.bin").replaceWithText("fixture");
            }
            unrelated.createDirectory(); unrelated.getChildFile("private.bin").replaceWithText("retain");
            stopped.store(true);
            check("indic_cancelled_uninstall_can_resume",rejects([&]{removeOwnedSpeechPack(root,stopped);})&&quarantine.exists());
            stopped.store(false);
            check("indic_remove_active_backup_staging_and_resume_quarantine",removeOwnedSpeechPack(root,stopped)
                  &&!root.exists()&&!previous.exists()&&!partial.exists()&&!quarantine.exists());
            check("indic_remove_preserves_other_assets",unrelated.getChildFile("private.bin").existsAsFile()&&sibling.existsAsFile());
            check("indic_repeat_uninstall_is_idempotent",!removeOwnedSpeechPack(root,stopped));
            quarantine.createDirectory();
            check("indic_resume_empty_final_quarantine",removeOwnedSpeechPack(root,stopped)&&!quarantine.exists());
        }
        const auto root=directory.getChildFile("vault"),source=directory.getChildFile("reference.wav");
        juce::AudioBuffer<float> audio(1,4*16000);for(int i=0;i<audio.getNumSamples();++i)audio.setSample(0,i,static_cast<float>(.2*std::sin(juce::MathConstants<double>::twoPi*220*i/16000)));
        juce::WavAudioFormat wav;std::unique_ptr<juce::OutputStream> output=source.createOutputStream();auto writer=wav.createWriterFor(output,juce::AudioFormatWriterOptions().withSampleRate(16000).withNumChannels(1).withBitsPerSample(16));
        if(!writer)fail("Fixture write failed.");
        if(!writer->writeFromAudioSampleBuffer(audio,0,audio.getNumSamples()))fail("Fixture write failed.");
        writer.reset();
        const auto sourceHash=juce::SHA256(source).toHexString();
       #if JUCE_MAC || JUCE_LINUX
        {
            // Use only our synthetic WAV, with an independent stand-in for the app's recording directory.
            const auto documents = directory.getChildFile("documents/OpenStudio");
            const auto recordings = documents.getChildFile("Audio"), unrelated = documents.getChildFile("Other");
            const auto first = directory.getChildFile("media-one"), second = directory.getChildFile("media-two");
            const auto leaf = "Track_voice_Take_" + juce::Uuid().toString() + ".wav";
            const auto real = first.getChildFile(leaf), fileLink = first.getChildFile("linked.wav");
            const auto logical = recordings.getChildFile(leaf).getFullPathName();
            if (documents.createDirectory().failed() || first.getChildFile("nested").createDirectory().failed()
                || second.createDirectory().failed() || !source.copyFileTo(real) || !source.copyFileTo(second.getChildFile(leaf))
                || !source.copyFileTo(first.getChildFile("nested").getChildFile(leaf))
                || !first.createSymbolicLink(recordings, false) || !first.createSymbolicLink(unrelated, false)
                || !source.createSymbolicLink(fileLink, false))
                fail("Could not prepare the linked recording fixture.");
            const auto observed = inspectReferenceWav(logical, recordings);
            observed.verify(inspectReferenceWav(logical, recordings));
            check("clone_linked_audio_reads_direct_recording",
                  observed.file == real && juce::SHA256(observed.file).toHexString() == sourceHash);
            check("clone_linked_audio_does_not_relax_storage", rejects([&]{ plain(recordings.getChildFile(leaf)); }));
            const auto denied = [&](const juce::File& file) {
                return rejects([&]{ inspectReferenceWav(file.getFullPathName(), recordings); });
            };
            check("clone_linked_audio_rejects_file_link", denied(recordings.getChildFile("linked.wav")));
            check("clone_linked_audio_rejects_other_alias", denied(unrelated.getChildFile(leaf)));
            check("clone_linked_audio_rejects_nested", denied(recordings.getChildFile("nested").getChildFile(leaf)));
            check("clone_linked_audio_rejects_replacement", real.moveFileTo(first.getChildFile("original.wav"))
                  && source.copyFileTo(real) && real.setLastModificationTime(observed.modified)
                  && rejects([&]{ observed.verify(inspectReferenceWav(logical, recordings)); }));
            const auto replaced = inspectReferenceWav(logical, recordings);
            check("clone_linked_audio_rejects_redirect", second.createSymbolicLink(recordings, true)
                  && rejects([&]{ replaced.verify(inspectReferenceWav(logical, recordings)); }));
            fileLink.deleteFile();
            unrelated.deleteFile();
            recordings.deleteFile();
        }
       #endif
        auto options=object();put(options,"filePath",source.getFullPathName());put(options,"label","Analytic signal protocol fixture (not speech)");put(options,"rights","permission");
        put(options,"scope","Protocol tests only; not a human voice or quality reference.");put(options,"evidence","Original generated analytic signal; explicitly permitted for this test.");put(options,"confirmed",true);put(options,"start",.5);put(options,"duration",3.0);
        auto invalid=options.clone();put(invalid,"confirmed",false);check("clone_explicit_synthesis_permission_required",rejects([&]{addReference(root,invalid);}));
        runVoiceReferenceRecorderRegression(check);
        {
            const auto micVault = directory.getChildFile("virtual-mic-vault");
            const auto captured = recordMicrophoneFixture(check, micVault, options);
            if (!captured.isObject()) fail("Could not complete the virtual microphone enrollment.");
            const auto record = readReference(micVault, captured["id"]);
            juce::MemoryOutputStream bytes;
            const bool decoded = juce::Base64::convertFromBase64(bytes, record["audio"].toString());
            auto input = std::make_unique<juce::MemoryInputStream>(bytes.getData(), bytes.getDataSize(), false);
            std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(input.release(), true));
            constexpr int count = 3*micFixtureRate;
            juce::AudioBuffer<float> stored(1, count);
            bool matches = decoded && reader && reader->lengthInSamples == count && reader->numChannels == 1
                && reader->sampleRate == micFixtureRate && reader->read(&stored, 0, count, 0, true, false);
            for (int i=0; matches && i<count; ++i)
                matches = std::abs(stored.getSample(0,i)-microphoneFixtureSample(micFixtureRate/2+i)) < 0.000065f;
            check("microphone_fixture_decrypts_selected_144000_pcm_frames", matches);
            libraryAt(micVault,"speechCloneDelete",confirmDeletion(captured));
            check("microphone_fixture_deletion_clears_owned_reference", micVault.findChildFiles(juce::File::findFiles,false).isEmpty());
        }
        juce::MemoryBlock captured;
        if(!source.loadFileAsData(captured))fail("Microphone WAV fixture unavailable.");
        check("microphone_interval_requires_synthesis_consent",rejects([&]{addReference(root,invalid,{}, {}, &captured);}));
        auto micOptions=options.clone(); micOptions.getDynamicObject()->removeProperty("filePath");
        const auto mic=addReference(root,micOptions,{}, {}, &captured);
        const auto protectedMic=readReference(root,mic["id"]);
        check("microphone_enrollment_protects_only_reviewed_interval",
              static_cast<double>(protectedMic["start"])==.5 && static_cast<double>(protectedMic["duration"])==3.0 &&
              protectedMic["sha256"].toString()==mic["sha256"].toString() && !mic.hasProperty("audio"));
        referenceFile(root,mic["id"]).deleteFile();
        invalid=options.clone();put(invalid,"rights","licensed");check("clone_recording_rights_do_not_imply_synthesis",rejects([&]{addReference(root,invalid);}));
        invalid=options.clone();put(invalid,"scope","");check("clone_permission_scope_required",rejects([&]{addReference(root,invalid);}));
        invalid=options.clone();put(invalid,"duration",2.0);check("clone_short_reference_rejected",rejects([&]{addReference(root,invalid);}));
        invalid=options.clone();put(invalid,"duration",16.0);check("clone_long_reference_rejected",rejects([&]{addReference(root,invalid);}));
        invalid=options.clone();put(invalid,"start",3.0);check("clone_out_of_source_interval_rejected",rejects([&]{addReference(root,invalid);}));
        auto ref=addReference(root,options);put(result,"reference",ref);
        {
            auto edit=object();
            put(edit,"referenceId",ref["id"]);put(edit,"referenceHash",ref["sha256"]);
            juce::AudioBuffer<float> excerpt;
            check("vault_audition_is_exact_mono_interval",loadAudition(root,edit,excerpt)==16000
                && excerpt.getNumSamples()==48000 && excerpt.getMagnitude(0,0,48000)>.1f);
            put(edit,"previousLabel",ref["label"]);put(edit,"label","Renamed");
            const auto changed=libraryAt(root,"speechCloneRename",edit)["reference"];
            check("vault_rename_preserves_audio_and_consent",changed["label"].toString()=="Renamed"
                &&changed["sha256"]==ref["sha256"]&&changed["evidence"]==ref["evidence"]&&!changed.hasProperty("audio"));
            check("vault_rename_rejects_stale_name",rejects([&]{libraryAt(root,"speechCloneRename",edit);}));
            put(edit,"previousLabel","Renamed");put(edit,"label",ref["label"]);
            libraryAt(root,"speechCloneRename",edit);
            put(edit,"referenceHash","stale");
            check("vault_audition_rejects_stale_reference",rejects([&]{loadAudition(root,edit,excerpt);}));
        }
        check("clone_exact_owned_interval_and_hash",static_cast<double>(ref["start"])==.5&&static_cast<double>(ref["duration"])==3&&ref["sha256"].toString().length()==64);
        const auto file=referenceFile(root,ref["id"]);juce::MemoryBlock encrypted;file.loadFileAsData(encrypted);
        const std::string raw(static_cast<const char*>(encrypted.getData()),encrypted.getSize());
        check("clone_reference_audio_and_permission_not_plaintext",raw.find("RIFF")==std::string::npos && raw.find("Analytic signal")==std::string::npos && raw.find("Protocol tests")==std::string::npos);
        const auto read=readReference(root,ref["id"]);check("clone_same_user_decrypts_owned_copy",juce::JSON::toString(publicReference(read))==juce::JSON::toString(ref));
        check("speech_job_omits_private_permission_proof",requestReference(read)["evidence"].toString().startsWith("sha256:")
            &&!juce::JSON::toString(requestReference(read)).contains(read["evidence"].toString()));
        check("clone_vault_list_contains_no_audio_or_source_path",!libraryAt(root,"speechCloneList",{})["references"][0].hasProperty("audio")&&!ref.hasProperty("filePath"));
        auto edit=object();put(edit,"referenceId",ref["id"]);put(edit,"referenceHash",ref["sha256"]);put(edit,"transcriptRevision",0);put(edit,"confirmed",true);put(edit,"transcriptText","  Protected words for the selected interval.\r\nSecond line.  ");
        check("transcript_legacy_read_is_empty",libraryAt(root,"speechCloneTranscript",edit)["transcriptText"].toString().isEmpty()&&!ref.hasProperty("transcript"));
        auto denied=edit.clone();put(denied,"confirmed",false);check("transcript_review_required",rejects([&]{libraryAt(root,"speechCloneSaveTranscript",denied);}));
        auto saved=libraryAt(root,"speechCloneSaveTranscript",edit);const auto words=juce::String("Protected words for the selected interval.\nSecond line.");
        check("transcript_normalized_exact_text_and_hash",saved["transcriptText"].toString()==words&&saved["reference"]["transcript"]["sha256"].toString()==transcriptHash(words)&&static_cast<int>(saved["reference"]["transcript"]["revision"])==1);
        const auto updated=readReference(root,ref["id"]);
        check("transcript_version_two_keeps_audio_permission_identity",static_cast<int>(updated["version"])==2&&updated["audio"]==read["audio"]&&updated["sha256"]==read["sha256"]&&updated["scope"]==read["scope"]&&updated["evidence"]==read["evidence"]);
        check("transcript_generation_rejects_stale_revision",rejects([&]{expectTranscript(updated,edit);}));
        check("transcript_stale_editor_cannot_overwrite",rejects([&]{libraryAt(root,"speechCloneSaveTranscript",edit);}));
        const auto listed=libraryAt(root,"speechCloneList",{})["references"][0];
        check("transcript_catalogue_and_provenance_are_metadata_only",listed["transcript"].isObject()&&!listed["transcript"].hasProperty("text")&&!juce::JSON::toString(listed).contains("Protected words"));
        juce::MemoryBlock transcriptBytes;file.loadFileAsData(transcriptBytes);
        check("transcript_words_are_encrypted_at_rest",std::string(static_cast<const char*>(transcriptBytes.getData()),transcriptBytes.getSize()).find("Protected words")==std::string::npos);
        auto tooLong=edit.clone();put(tooLong,"transcriptRevision",1);put(tooLong,"transcriptText",juce::String::repeatedString("a",1001));
        check("transcript_rejects_overlong_without_changing_vault",rejects([&]{libraryAt(root,"speechCloneSaveTranscript",tooLong);})&&juce::SHA256(file)==juce::SHA256(transcriptBytes));
        auto clearWords=edit.clone();put(clearWords,"transcriptRevision",1);put(clearWords,"transcriptText","");
        auto cleared=libraryAt(root,"speechCloneSaveTranscript",clearWords);
        {
            auto regional=addReference(root,options);
            auto localeEdit=object();put(localeEdit,"referenceId",regional["id"]);put(localeEdit,"referenceHash",regional["sha256"]);
            put(localeEdit,"transcriptRevision",0);put(localeEdit,"confirmed",true);put(localeEdit,"language","bn");
            const juce::String bengaliWords(L"\u0986\u09ae\u09bf \u09ac\u09be\u0982\u09b2\u09be\u09af\u09bc \u0995\u09a5\u09be \u09ac\u09b2\u09bf\u0964");
            put(localeEdit,"transcriptText",bengaliWords);
            const auto savedBengali=libraryAt(root,"speechCloneSaveTranscript",localeEdit);
            const auto metadata=savedBengali["reference"]["transcript"];
            check("bengali_transcript_unicode_in_protected_vault",savedBengali["transcriptText"].toString()==bengaliWords&&metadata["language"].toString()=="bn"
                &&metadata["sha256"].toString()==transcriptHash(bengaliWords)&&!metadata.hasProperty("text"));
            put(localeEdit,"transcriptRevision",1);put(localeEdit,"language","hi");
            const auto relabelled=libraryAt(root,"speechCloneSaveTranscript",localeEdit);
            check("transcript_language_change_invalidates_cached_reference",static_cast<int>(relabelled["reference"]["transcript"]["revision"])==2);
            put(localeEdit,"transcriptRevision",2);put(localeEdit,"language","invalid");
            check("unsupported_transcript_locale_rejected",rejects([&]{libraryAt(root,"speechCloneSaveTranscript",localeEdit);}));
            referenceFile(root,regional["id"]).deleteFile();
        }
        check("transcript_clear_advances_revision_without_deleting_audio",cleared["transcriptText"].toString().isEmpty()&&static_cast<int>(cleared["reference"]["transcript"]["revision"])==2&&cleared["reference"]["transcript"]["sha256"].toString().isEmpty()&&readReference(root,ref["id"])["audio"]==read["audio"]);
        put(clearWords,"transcriptRevision",2);const auto unchanged=libraryAt(root,"speechCloneSaveTranscript",clearWords);
        check("transcript_noop_is_idempotent",static_cast<int>(unchanged["reference"]["transcript"]["revision"])==2);
        auto draft=object();put(draft,"version",1);put(draft,"model",asrModelId);put(draft,"reference",unchanged["reference"]);put(draft,"transcriptText","Recognized private draft words");
        const auto draftJson=juce::JSON::toString(draft);const auto protectedDraft=crypt(juce::MemoryBlock(draftJson.toRawUTF8(),static_cast<size_t>(draftJson.getNumBytesAsUTF8())),true);
        auto readDraft=clearWords.clone();put(readDraft,"draftEnvelope",juce::Base64::toBase64(protectedDraft.getData(),protectedDraft.getSize()));
        const auto beforeDraft=juce::SHA256(file).toHexString();const auto loadedDraft=libraryAt(root,"speechCloneReadDraft",readDraft);
        check("transcription_draft_explicit_read_does_not_save",loadedDraft["transcriptText"].toString()=="Recognized private draft words"&&juce::SHA256(file).toHexString()==beforeDraft);
        auto invalidDraft=readDraft.clone();put(invalidDraft,"transcriptRevision",1);check("transcription_draft_stale_editor_rejected",rejects([&]{libraryAt(root,"speechCloneReadDraft",invalidDraft);}));
        invalidDraft=readDraft.clone();put(invalidDraft,"referenceHash","changed");check("transcription_draft_other_audio_rejected",rejects([&]{libraryAt(root,"speechCloneReadDraft",invalidDraft);}));
        invalidDraft=readDraft.clone();put(invalidDraft,"draftEnvelope","corrupt");check("transcription_corrupt_envelope_rejected",rejects([&]{libraryAt(root,"speechCloneReadDraft",invalidDraft);}));
        auto changedTranscript=clearWords.clone();put(changedTranscript,"transcriptText","Saved after automatic draft");libraryAt(root,"speechCloneSaveTranscript",changedTranscript);
        put(readDraft,"transcriptRevision",3);check("transcription_old_draft_rejected_after_vault_edit",rejects([&]{libraryAt(root,"speechCloneReadDraft",readDraft);}));
        put(clearWords,"transcriptRevision",3);
        auto wrongAudio=edit.clone();put(wrongAudio,"referenceHash","wrong");check("transcript_read_requires_same_reference_audio",rejects([&]{libraryAt(root,"speechCloneTranscript",wrongAudio);}));
        // A worker/generation lease prevents transcript publication from another thread.
        std::atomic<bool> holding{false},release{false};std::thread holder([&]{VoiceRuntimeLock lease("OpenStudio-voice-reference-"+ref["id"].toString());lease.enter(-1);holding.store(true);while(!release.load())juce::Thread::sleep(1);lease.exit();});
        while(!holding.load())juce::Thread::sleep(1);
        const bool busy=rejects([&]{libraryAt(root,"speechCloneSaveTranscript",clearWords);});release.store(true);holder.join();
        check("transcript_cannot_edit_while_reference_is_in_use",busy);
        encrypted.reset();file.loadFileAsData(encrypted); // JUCE appends to a reused MemoryBlock.
        auto changed=encrypted;static_cast<char*>(changed.getData())[changed.getSize()/2]^=1;file.replaceWithData(changed.getData(),changed.getSize());
        check("clone_changed_protected_reference_rejected",rejects([&]{readReference(root,ref["id"]);}));
        const auto issue=libraryAt(root,"speechCloneList",{});
        const auto damage=issue["issues"][0]["damagedHash"];
        check("clone_changed_reference_has_deletable_issue",issue["references"].size()==0&&issue["issues"].size()==1
              && damage.toString()==juce::SHA256(changed).toHexString());
        auto damaged=object();put(damaged,"referenceId",ref["id"]);put(damaged,"damagedHash",damage);put(damaged,"confirmed",true);
        auto badHash=damaged.clone();put(badHash,"damagedHash","stale");
        check("clone_wrong_damage_fingerprint_cannot_delete",rejects([&]{libraryAt(root,"speechCloneDelete",badHash);})&&file.existsAsFile());
        juce::String unavailableHash;
        bool deniedAccess=false;
        try
        {
            inspectReference(file,unavailableHash,[]()->juce::var{throw VoiceReferenceProtection::AccessError("Locked fixture");});
        }
        catch (const VoiceReferenceProtection::AccessError&) { deniedAccess=true; }
        check("clone_locked_store_never_offers_deletion",deniedAccess&&unavailableHash.isEmpty()&&file.existsAsFile());
        libraryAt(root,"speechCloneDelete",damaged);
        check("clone_confirmed_damaged_record_can_be_removed",!file.exists());
        file.replaceWithData(encrypted.getData(),encrypted.getSize());
        check("clone_recovered_record_rejects_damage_deletion",rejects([&]{libraryAt(root,"speechCloneDelete",damaged);})&&file.existsAsFile());
        const auto renamedCopy=root.getChildFile(ref["id"].toString()+" - Copy.voice");
        check("clone_unmanaged_copy_does_not_hide_or_replace_healthy_records",
              file.copyFileTo(renamedCopy) && libraryAt(root,"speechCloneList",{})["references"].size()==1
              && referenceRecords(root).size()==1 && renamedCopy.existsAsFile());
        renamedCopy.deleteFile();
        const auto other=root.getChildFile("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.voice");file.copyFileTo(other);check("clone_copied_reference_identity_rejected",rejects([&]{readReference(root,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");}));other.deleteFile();
        const auto remove=confirmDeletion(readReference(root,ref["id"]));
        for (const auto* field:{"confirmed","referenceHash","previousLabel","transcriptRevision"})
        {
            auto incomplete=remove.clone();incomplete.getDynamicObject()->removeProperty(field);
            check(("clone_delete_requires_"+juce::String(field)).toRawUTF8(),
                  rejects([&]{libraryAt(root,"speechCloneDelete",incomplete);})&&file.existsAsFile());
        }
        check("clone_delete_rejects_stale_review",rejects([&]{libraryAt(root,"speechCloneDelete",confirmDeletion(ref));})&&file.existsAsFile());
        libraryAt(root,"speechCloneDelete",remove);
        check("clone_deleted_reference_cannot_be_reused",rejects([&]{readReference(root,ref["id"]);}));
        check("clone_delete_preserves_original_recording",juce::SHA256(source).toHexString()==sourceHash);
        const juce::String designPrompt="An original analytic test voice description.";auto designOrigin=object();put(designOrigin,"version",1);put(designOrigin,"provider","qwen3-voice-design");put(designOrigin,"modelRevision",designRevision);put(designOrigin,"descriptionHash",transcriptHash(designPrompt));put(designOrigin,"sampleSha256",sourceHash);put(designOrigin,"designId",juce::String::repeatedString("b",32));put(designOrigin,"seed",42);
        auto designedOptions=options.clone();put(designedOptions,"rights","designed");put(designedOptions,"origin",designOrigin);
        check("design_origin_cannot_be_forged_by_raw_reference_registration",rejects([&]{addReference(root,designedOptions);}));
        const auto designed=addReference(root,designedOptions,designOrigin,designPrompt);check("design_reference_retains_original_source_origin",designed["rights"].toString()=="designed"&&designed["origin"]["descriptionHash"].toString()==transcriptHash(designPrompt));
        check("design_public_reference_excludes_private_description",!juce::JSON::toString(designed).contains(designPrompt)&&!designed.hasProperty("designPrompt"));
        auto designedPrivate=readReference(root,designed["id"]);check("design_protected_reference_recalls_description",designedPrivate["designPrompt"].toString()==designPrompt);
        auto badOrigin=designOrigin.clone();put(badOrigin,"modelRevision","latest");check("design_unpinned_origin_rejected",rejects([&]{validatedDesignOrigin(badOrigin);}));
        put(designedPrivate,"designPrompt","Changed private prompt");saveReference(root,designedPrivate);check("design_changed_private_prompt_rejected",rejects([&]{readReference(root,designed["id"]);}));referenceFile(root,designed["id"]).deleteFile();
        const auto silent=directory.getChildFile("silent.wav");audio.clear();std::unique_ptr<juce::OutputStream> stream=silent.createOutputStream();writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(16000).withNumChannels(1).withBitsPerSample(16));if(!writer)fail("Fixture write failed.");
        writer->writeFromAudioSampleBuffer(audio,0,audio.getNumSamples());writer.reset();
        invalid=options.clone();put(invalid,"filePath",silent.getFullPathName());check("clone_silent_reference_rejected",rejects([&]{addReference(root,invalid);}));
        std::atomic<bool> cancelled{true};check("clone_cancel_before_worker_start",rejects([&]{worker({},directory.getChildFile("none.json"),cancelled,100);}));
        cancelled.store(false);auto python=speechPython({13,11,10,12,14},cancelled);if(python.isEmpty())fail("Python needed for owned worker cancellation fixture.");
       #if !JUCE_WINDOWS
        {
            using namespace VoiceReferenceProtection;
            const auto proof=inventoryCrypt(juce::MemoryBlock("fixture",7),true);
            check("inventory_proof_cannot_be_used_for_voice_or_collaboration",
                  rejects([&]{VoiceReferenceProtection::crypt(proof,false,Purpose::reference);})
                  && rejects([&]{VoiceReferenceProtection::crypt(proof,false,Purpose::collaboration);}));
            auto args=python;
            args.addArray({"-I","-B","-c",R"PY(import sys
sys.path.insert(0,sys.argv[1])
from desktop_protection import crypt
try: crypt(b'damaged record')
except ValueError: pass
else: sys.exit(1)
if crypt(crypt(b'new inventory',True))!=b'new inventory': sys.exit(2)
)PY",assets().getFullPathName()});
            ProtectedWorkerChannel channel(ProtectedWorkerChannel::Purpose::inventory);
            OwnedChildProcess child;
            const std::atomic<bool> running{true};
            check("inventory_repair_after_rejected_record",channel.start(child,args,0)
                  && child.waitForProcessToFinish(30000,running) && child.getExitCode()==0);
        }
       #endif
        const auto started=directory.getNonexistentChildFile("worker-started",".txt");
        python.addArray({"-I","-c","import sys,time; open(sys.argv[1],'xb').close(); time.sleep(60)",started.getFullPathName()});
        const auto stoppedAsExpected=[&](int limitMs,const char* reason)
        {
            try { worker(python,directory.getChildFile("none.json"),cancelled,limitMs); }
            catch (const std::runtime_error& failure)
            {
                return juce::String::fromUTF8(failure.what()).startsWith(reason)
                    && started.existsAsFile() && !retirementFault.load();
            }
            return false;
        };
        const auto began=juce::Time::getMillisecondCounterHiRes();
        std::thread cancel([&]{
            while (!started.existsAsFile() && juce::Time::getMillisecondCounterHiRes()-began<4000)
                juce::Thread::sleep(10);
            cancelled.store(true);
        });
        const juce::ScopeGuard joinCancel{[&]{ if (cancel.joinable()) cancel.join(); }};
        const bool stopped=stoppedAsExpected(5000,"Local cloning task cancelled.");
        cancel.join();
        check("clone_cancel_retires_worker_promptly",stopped&&juce::Time::getMillisecondCounterHiRes()-began<6000);
        cancelled.store(false);
        check("clone_worker_timeout_retires_process",started.deleteFile() &&
              stoppedAsExpected(2000,"Local cloning exceeded its time bound."));
        python.add("--setup");
        check("speech_setup_timeout_retires_process", started.deleteFile() &&
              stoppedAsExpected(2000, "Speech model setup timed out."));
        python.remove(python.size() - 1);
        started.deleteFile();
        put(result,"quality","not_asserted");put(result,"deadlineQualification","pending");
        if (modelParent.isNotEmpty())
        {
            // Explicit integration test. Use only the analytic fixture above, an isolated
            // profile and an already installed model. Never read the user's voice bank.
            const juce::ScopedValueSetter<juce::File> profile(OpenStudioProductionData::reviewRoot, directory.getChildFile("profile"));
            const juce::ScopeGuard stopWorker{[]{retireInteractive();}};
            auto setting = object();
            put(setting,"parent",modelParent);
            if (base().createDirectory().failed() || !ProjectFileStore::saveJsonDocument(locator("qwen3-local"),juce::JSON::toString(setting)))
                fail("Could not select the test voice pack.");
            const auto status = library("speechCloneStatus",{});
            check("qwen_pack_discovered", static_cast<bool>(status["available"]) && static_cast<bool>(status["ready"]));
           #if JUCE_WINDOWS
            check("qwen_setup_python_discovered",!speechPython({13},cancelled,true).isEmpty());
           #else
            check("qwen_setup_python_discovered",!speechPython({12,13,11},cancelled,true).isEmpty());
           #endif
            const auto fixture = addReference(referenceDirectory(), options);
            auto request = juce::JSON::parse(R"({"provider":"qwen3-local","rate":1,"language":"English","interactive":true,"cue":{"id":"line","start":0,"end":8,"kind":"speech","voiceId":""}})");
            put(request,"projectId",juce::Uuid().toString());
            put(request,"voiceId",fixture["id"]);
            put(request,"referenceId",fixture["id"]);
            put(request,"referenceHash",fixture["sha256"]);
            for (const bool warm : {false,true})
            {
                put(request,"requestId",juce::Uuid().toString());
                put(request,"text",warm ? "Play the next line." : "Good morning.");
                auto cue=request["cue"];
                put(cue,"text",request["text"]);
                const auto job = LocalSpeech::synthesize(request,cancelled)["job"];
                const auto journal = juce::JSON::toString(job);
                check(warm ? "qwen_warm_audio" : "qwen_cold_audio",
                      job["state"].toString()=="done" && static_cast<double>(job["sampleRate"])==24000
                      && static_cast<double>(job["duration"])>0 && static_cast<bool>(job["endOfSpeech"])
                      && static_cast<bool>(job["reusedModel"])==warm && static_cast<bool>(job["reusedPrompt"])==warm
                      && !journal.contains(options["evidence"].toString()) && !job["clone"].hasProperty("audio"));
            }
            check("qwen_remove_fixture", static_cast<bool>(library("speechCloneDelete",confirmDeletion(fixture))["success"]));
        }
        if (banglaSnapshot.isNotEmpty())
        {
            // Explicit integration run. The selected snapshot is read-only. All
            // installation, journal and reference data belong to this fresh fixture.
            if (!juce::File::isAbsolutePath(banglaSnapshot) || !juce::File(banglaSnapshot).isDirectory())
                fail("Choose an existing BanglaBox snapshot for the setup test.");
            const juce::ScopedValueSetter<juce::File> profile(OpenStudioProductionData::reviewRoot, directory.getChildFile("bangla-profile"));
            const auto& pack=SpeechCloneProvider::banglaBox;
            auto install=object();
            put(install,"provider",pack.id);
            put(install,"installParent",directory.getFullPathName());
            put(install,"sourcePath",banglaSnapshot);
            put(install,"confirmed",true);
            put(install,"device","cpu");
            setup(install,directory,cancelled);
            check("banglabox_native_receipt_verified",indicReady(pack));
            const auto fixture=addReference(referenceDirectory(),options);
            auto request=juce::JSON::parse(R"({"rate":1,"language":"Bengali","seed":42,"cue":{"id":"line","start":0,"end":8,"kind":"speech","voiceId":""}})");
            put(request,"provider",pack.id);
            put(request,"modelRevision",pack.revision);
            put(request,"projectId",juce::Uuid().toString());
            put(request,"requestId",juce::Uuid().toString());
            put(request,"referenceId",fixture["id"]);
            put(request,"voiceId",fixture["id"]);
            put(request,"referenceHash",fixture["sha256"]);
            put(request,"text",juce::String::fromUTF8("আজ আকাশ নীল।"));
            auto cue=request["cue"];
            put(cue,"text",request["text"]);
            const auto job=LocalSpeech::synthesize(request,cancelled)["job"];
            check("banglabox_native_synthesis",job["state"].toString()=="done" &&
                  static_cast<double>(job["sampleRate"])==24000 && static_cast<double>(job["duration"])>0 &&
                  !job["clone"].hasProperty("audio"));
            check("banglabox_remove_fixture",static_cast<bool>(library("speechCloneDelete",confirmDeletion(fixture))["success"]));
            uninstall(install,cancelled);
            check("banglabox_snapshot_preserved",juce::File(banglaSnapshot).isDirectory() &&
                  !customPack(pack.id,directory.getFullPathName()).exists());
        }
    }
    catch(const std::exception& e){put(result,"error",juce::String::fromUTF8(e.what()));pass=false;}
    put(result,"checks",checks);put(result,"overallPass",pass);return result;
}
