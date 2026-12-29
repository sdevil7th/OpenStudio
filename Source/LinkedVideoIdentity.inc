// Hash media once during import or an explicit repair. Project-open checks use file stats.
juce::String linkedMediaDigest(const juce::File& file, const std::atomic<bool>& cancelled)
{
    const auto bytes = file.getSize();
    const auto modified = file.getLastModificationTime();
    juce::FileInputStream input(file);
    if (file.isSymbolicLink() || bytes <= 0 || bytes > juce::int64(8) * 1024 * 1024 * 1024 || !input.openedOk())
        fail("Choose a readable local media file (up to 8 GiB).");
    class HashInput final : public juce::BufferedInputStream {
    public:
        HashInput(juce::InputStream& source, const std::atomic<bool>& token)
            : juce::BufferedInputStream(source, 128 * 1024), stop(token) {}
        int read(void* data, int count) override {
            if (stop.load(std::memory_order_relaxed)) fail("Media verification cancelled.");
            return juce::BufferedInputStream::read(data, count);
        }
    private:
        const std::atomic<bool>& stop;
    } buffered(input, cancelled);
    const auto hash = juce::SHA256(buffered,bytes).toHexString();
    if (cancelled.load() || buffered.getPosition() != bytes || input.getStatus().failed()
        || file.getSize() != bytes || file.getLastModificationTime() != modified)
        fail("The media changed during verification. Select it again.");
    return hash;
}
juce::var linkedPictureStat(const juce::var& options)
{
    auto result = object(); put(result,"success",true);
    const auto path = options["filePath"].toString();
    const auto file = juce::File::isAbsolutePath(path) ? juce::File(path) : juce::File();
    const bool exists = file.existsAsFile() && !file.isSymbolicLink();
    put(result,"exists",exists);
    if (exists) {
        put(result,"sourceBytes",file.getSize());
        put(result,"sourceModified",file.getLastModificationTime().toMilliseconds());
    }
    return result;
}
