#include "VoiceReferenceProtection.h"
#include "ProductionDataRoot.h"

#if JUCE_MAC || JUCE_LINUX
#include <monocypher.h>
#include <array>
#include <cstring>
#include <stdexcept>

#if JUCE_MAC
 #include <Security/Security.h>
 #import <LocalAuthentication/LocalAuthentication.h>
#else
 #include <gio/gio.h>
 #include <dlfcn.h>
 #include <fcntl.h>
 #include <sys/file.h>
 #include <sys/random.h>
 #include <sys/stat.h>
 #include <unistd.h>
 #include <cerrno>
 #include <chrono>
 #include <future>
 #include <thread>
#endif

namespace VoiceReferenceProtection
{
namespace
{
// Version 1: authenticated header | XChaCha20 nonce | Poly1305 tag | ciphertext.
constexpr std::array<uint8_t, 8> voiceHeader { 'O', 'S', 'V', 'O', 'I', 'C', 'E', 1 };
constexpr size_t nonceSize = 24, tagSize = 16;
constexpr size_t overhead = voiceHeader.size() + nonceSize + tagSize;
constexpr size_t maxRecord = 8 * 1024 * 1024; // readReference's file size limit

struct Key
{
    Key() = default;
    Key(const Key&) = delete;
    Key& operator=(const Key&) = delete;
    ~Key() { crypto_wipe(bytes.data(), bytes.size()); }
    std::array<uint8_t, 32> bytes {};
};

void randomBytes(uint8_t* bytes, size_t size)
{
   #if JUCE_MAC
    if (SecRandomCopyBytes(kSecRandomDefault, size, bytes) != errSecSuccess)
   #else
    // Both requests are under 256 bytes. Reject partial reads or an unseeded RNG.
    if (::getrandom(bytes, size, GRND_NONBLOCK) != static_cast<ssize_t>(size))
   #endif
        throw std::runtime_error("System randomness is unavailable for voice protection.");
}

#if JUCE_MAC
// The file-based login keychain can still display a trusted-app dialog
// despite LAContext.interactionNotAllowed. Only isolated review processes
// use this path. Never change the interaction policy of a normal session.
static void requireNoninteractiveReview()
{
   #pragma clang diagnostic push
   #pragma clang diagnostic ignored "-Wdeprecated-declarations"
    Boolean allowed = true;
    if (SecKeychainSetUserInteractionAllowed(false) != errSecSuccess
        || SecKeychainGetUserInteractionAllowed(&allowed) != errSecSuccess || allowed)
        throw std::runtime_error("Cannot disable Keychain prompts for isolated review.");
   #pragma clang diagnostic pop
}

void loadKey(Key& key, bool allowCreation)
{
    // Use the user's non-synchronizing login keychain. Developer/ad-hoc builds
    // have no entitlement for a shared data-protection keychain access group.
    auto* query = CFDictionaryCreateMutable(nullptr, 0, &kCFTypeDictionaryKeyCallBacks,
                                          &kCFTypeDictionaryValueCallBacks);
    if (!query) throw std::bad_alloc();
    const juce::ScopeGuard releaseQuery{[&] { CFRelease(query); }};
    CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
    const bool review = OpenStudioProductionData::useReviewCredentials;
    CFDictionarySetValue(query, kSecAttrService, review ? CFSTR("com.openstudio.OpenStudio.VoiceReferences.Review")
                                                      : CFSTR("com.openstudio.OpenStudio.VoiceReferences"));
    if (review)
    {
        requireNoninteractiveReview();
        @autoreleasepool
        {
            LAContext* context = [[LAContext alloc] init];
            if (!context) throw std::runtime_error("Cannot prepare a noninteractive Keychain check.");
            context.interactionNotAllowed = YES;
            CFDictionarySetValue(query, kSecUseAuthenticationContext, (__bridge CFTypeRef) context);
           #if !__has_feature(objc_arc)
            [context release];
           #endif
        }
    }
    CFDictionarySetValue(query, kSecAttrAccount, CFSTR("local-v1"));
    CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
    CFDictionarySetValue(query, kSecMatchLimit, kSecMatchLimitOne);

    const auto read = [&] {
        CFTypeRef result = nullptr;
        const auto status = SecItemCopyMatching(query, &result);
        const juce::ScopeGuard release{[&] { if (result) CFRelease(result); }};
        if (status == errSecItemNotFound) return false;
        if (review && status != errSecSuccess)
            throw std::runtime_error("Isolated review cannot read its Keychain item without interaction. Use the same signing identity for review builds.");
        if (status != errSecSuccess || !result || CFGetTypeID(result) != CFDataGetTypeID())
            throw std::runtime_error("Allow OpenStudio to read its voice key in macOS Keychain.");
        auto data = static_cast<CFDataRef>(result);
        if (CFDataGetLength(data) != static_cast<CFIndex>(key.bytes.size()))
            throw std::runtime_error("The macOS Keychain voice key is invalid.");
        std::memcpy(key.bytes.data(), CFDataGetBytePtr(data), key.bytes.size());
        return true;
    };
    if (read()) return;
    if (!allowCreation)
        throw std::runtime_error("This voice requires its original macOS Keychain key.");

    Key candidate;
    randomBytes(candidate.bytes.data(), candidate.bytes.size());
    auto data = CFDataCreateWithBytesNoCopy(nullptr, candidate.bytes.data(),
                                           static_cast<CFIndex>(candidate.bytes.size()), kCFAllocatorNull);
    if (!data) throw std::bad_alloc();
    const juce::ScopeGuard releaseData{[&] { CFRelease(data); }};
    auto* attributes = CFDictionaryCreateMutableCopy(nullptr, 0, query);
    if (!attributes) throw std::bad_alloc();
    const juce::ScopeGuard releaseAttributes{[&] { CFRelease(attributes); }};
    CFDictionaryRemoveValue(attributes, kSecReturnData);
    CFDictionaryRemoveValue(attributes, kSecMatchLimit);
    CFDictionarySetValue(attributes, kSecAttrLabel, review ? CFSTR("OpenStudio isolated review")
                                                         : CFSTR("OpenStudio voice references"));
    CFDictionarySetValue(attributes, kSecValueData, data);
    // Concurrent first saves converge on the item that won the atomic add.
    // Never update a key, even when the user declines access to the old one.
    const auto status = SecItemAdd(attributes, nullptr);
    if ((status != errSecSuccess && status != errSecDuplicateItem) || !read()
        || (status == errSecSuccess && crypto_verify32(candidate.bytes.data(), key.bytes.data()) != 0))
        throw std::runtime_error("Could not save and verify the voice key in macOS Keychain.");
}
#else
// GTK already supplies GIO. Resolve only libsecret's public C ABI at runtime so
// machines without a desktop keyring can still open the DAW and play saved takes.
struct SecretApi
{
    struct Collection;
    struct Item;
    struct Value;
    struct Service;
    struct Schema;

    template<class Fn>
    static Fn resolve(const char* name)
    {
        auto function = reinterpret_cast<Fn>(::dlsym(openLibrary(), name));
        if (!function) throw std::runtime_error("Install a compatible libsecret-1 runtime for voice references.");
        return function;
    }

    static void* openLibrary()
    {
        // Registered GObject types retain library code for the life of the process.
        static auto* library = ::dlopen("libsecret-1.so.0", RTLD_NOW | RTLD_LOCAL);
        if (!library) throw std::runtime_error("Install libsecret-1 and unlock the desktop keyring to use voice references.");
        return library;
    }

    Service* (*service)(int, GCancellable*, GError**) =
        resolve<decltype(service)>("secret_service_get_sync");
    Collection* (*collection)(Service*, const char*, int, GCancellable*, GError**) =
        resolve<decltype(collection)>("secret_collection_for_alias_sync");
    gboolean (*locked)(Collection*) = resolve<decltype(locked)>("secret_collection_get_locked");
    GList* (*search)(Collection*, const Schema*, GHashTable*, int, GCancellable*, GError**) =
        resolve<decltype(search)>("secret_collection_search_sync");
    Item* (*create)(Collection*, const Schema*, GHashTable*, const char*, Value*, int, GCancellable*, GError**) =
        resolve<decltype(create)>("secret_item_create_sync");
    Value* (*getSecret)(Item*) = resolve<decltype(getSecret)>("secret_item_get_secret");
    Value* (*makeValue)(const char*, gssize, const char*) = resolve<decltype(makeValue)>("secret_value_new");
    const char* (*getValue)(Value*, gsize*) = resolve<decltype(getValue)>("secret_value_get");
    void (*release)(gpointer) = resolve<decltype(release)>("secret_value_unref");
};

void loadKey(Key& key, bool allowCreation)
{
    static const SecretApi api;
    auto* cancellation = g_cancellable_new();
    const juce::ScopeGuard releaseCancellation{[&] { g_object_unref(cancellation); }};
    std::promise<void> done;
    std::thread deadline([&] {
        if (done.get_future().wait_for(std::chrono::seconds(10)) == std::future_status::timeout)
            g_cancellable_cancel(cancellation);
    });
    GError* error = nullptr;
    const juce::ScopeGuard finish{[&] {
        done.set_value();
        deadline.join();
        g_clear_error(&error);
    }};
    // Older libsecret versions require an explicit service for alias queries.
    constexpr int openSession = 1 << 1;
    auto* service = api.service(openSession, cancellation, &error);
    if (!service) throw std::runtime_error("Connect to the desktop Secret Service to use voice references.");
    const juce::ScopeGuard releaseService{[&] { g_object_unref(service); }};
    auto* collection = api.collection(service, "default", 0, cancellation, &error);
    if (!collection) throw std::runtime_error("OpenStudio needs an unlocked default Secret Service keyring.");
    const juce::ScopeGuard releaseCollection{[&] { g_object_unref(collection); }};
    if (error || api.locked(collection))
        throw std::runtime_error("Unlock the default desktop keyring to use voice references.");
    auto* attributes = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
    const juce::ScopeGuard releaseAttributes{[&] { g_hash_table_unref(attributes); }};
    const bool review = OpenStudioProductionData::useReviewCredentials;
    g_hash_table_insert(attributes, g_strdup("application"), g_strdup(review ? "com.openstudio.OpenStudio.VoiceReferences.Review"
                                                                           : "com.openstudio.OpenStudio.VoiceReferences"));
    g_hash_table_insert(attributes, g_strdup("account"), g_strdup("local-v1"));

    const auto read = [&] {
        constexpr int searchAll = 2, loadSecrets = 8;
        auto* items = api.search(collection, nullptr, attributes, searchAll | loadSecrets, cancellation, &error);
        const juce::ScopeGuard releaseItems{[&] { g_list_free_full(items, g_object_unref); }};
        if (g_cancellable_is_cancelled(cancellation))
            throw std::runtime_error("The desktop keyring timed out. Unlock it and try again.");
        if (error || (items && items->next))
            throw std::runtime_error("Could not identify a unique voice key in the desktop keyring.");
        if (!items) return false;
        auto* secret = api.getSecret(static_cast<SecretApi::Item*>(items->data));
        if (!secret) throw std::runtime_error("Unlock the desktop keyring to use this voice.");
        const juce::ScopeGuard releaseSecret{[&] { api.release(secret); }};
        gsize size = 0;
        const auto* bytes = api.getValue(secret, &size);
        if (!bytes || size != key.bytes.size())
            throw std::runtime_error("The desktop keyring voice key is invalid.");
        std::memcpy(key.bytes.data(), bytes, size);
        return true;
    };
    if (read()) return;
    if (!allowCreation)
        throw std::runtime_error("This voice requires its original desktop keyring key.");

    // Secret Service permits duplicate items. Serialize first-use only, then
    // re-read under the lock. This empty lock file never contains key material.
    const auto lockPath = std::string(g_get_user_runtime_dir()) + "/openstudio-voice-key-v1.lock";
    const int fd = ::open(lockPath.c_str(), O_CLOEXEC | O_NOFOLLOW | O_RDWR | O_CREAT | O_NONBLOCK, 0600);
    if (fd < 0) throw std::runtime_error("Cannot lock the voice key in the user runtime folder.");
    const juce::ScopeGuard unlock{[&] { ::close(fd); }};
    struct stat info {};
    if (::fstat(fd, &info) || !S_ISREG(info.st_mode) || info.st_uid != ::geteuid()
        || info.st_nlink != 1 || (info.st_mode & 0077) != 0)
        throw std::runtime_error("The voice key lock is not private to this user.");
    while (::flock(fd, LOCK_EX | LOCK_NB) != 0)
    {
        if (errno != EWOULDBLOCK || g_cancellable_is_cancelled(cancellation))
            throw std::runtime_error("Another voice key operation is in progress. Try again.");
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    if (read()) return;
    Key candidate;
    randomBytes(candidate.bytes.data(), candidate.bytes.size());
    auto* value = api.makeValue(reinterpret_cast<const char*>(candidate.bytes.data()),
                                static_cast<gssize>(candidate.bytes.size()), "application/octet-stream");
    if (!value) throw std::runtime_error("Could not prepare the desktop keyring item.");
    const juce::ScopeGuard releaseValue{[&] { api.release(value); }};
    constexpr int createWithoutReplacement = 0;
    auto* item = api.create(collection, nullptr, attributes, review ? "OpenStudio isolated review" : "OpenStudio voice references",
                            value, createWithoutReplacement, cancellation, &error);
    if (item) g_object_unref(item);
    if (!item || error || !read() || crypto_verify32(candidate.bytes.data(), key.bytes.data()) != 0)
        throw std::runtime_error("Could not save and verify the voice key in the desktop keyring.");
}
#endif
}

juce::MemoryBlock crypt(const juce::MemoryBlock& source, bool protect, Purpose purpose)
{
    // Authenticated domain separation prevents a helper for one purpose from
    // opening records of another, even when they belong to the same account.
    constexpr std::array<uint8_t,8> inventoryHeader { 'O','S','P','A','C','K','S',1 };
    constexpr std::array<uint8_t,8> boardHeader { 'O','S','B','O','A','R','D',1 };
    const auto& header=purpose==Purpose::reference ? voiceHeader
                     : purpose==Purpose::inventory ? inventoryHeader : boardHeader;
    const auto* input = static_cast<const uint8_t*>(source.getData());
    const auto size = source.getSize();
    if (protect ? (size == 0 || size > maxRecord - overhead) : (size <= overhead || size > maxRecord))
        throw std::runtime_error("Invalid protected voice reference length.");
    if (!protect && std::memcmp(input, header.data(), header.size()) != 0)
        throw std::runtime_error("Unsupported voice reference format. Use the original platform and account.");

    Key key;
    try { loadKey(key, protect); }
    catch (const std::runtime_error& error) { throw AccessError(error.what()); }
    juce::MemoryBlock result(protect ? size + overhead : size - overhead);
    auto* output = static_cast<uint8_t*>(result.getData());
    if (protect)
    {
        std::memcpy(output, header.data(), header.size());
        auto* nonce = output + header.size();
        randomBytes(nonce, nonceSize);
        crypto_aead_lock(output + overhead, nonce + nonceSize, key.bytes.data(), nonce,
                         header.data(), header.size(), input, size);
    }
    else
    {
        const auto* nonce = input + header.size();
        if (crypto_aead_unlock(output, nonce + nonceSize, key.bytes.data(), nonce,
                               header.data(), header.size(), input + overhead, size - overhead) != 0)
        {
            crypto_wipe(output, result.getSize());
            throw std::runtime_error("Cannot authenticate this voice reference with the current account.");
        }
    }
    return result;
}
}
#endif
