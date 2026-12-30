#pragma once

#if defined(_WIN32)
#include <windows.h>
#include <aclapi.h>
#include <wincrypt.h>
#include <ncrypt.h>
#include <dpapi.h>
#include <cstring>
#include <filesystem>
#include <vector>

namespace OpenStudioCollaboration::WindowsIdentity
{
using Path = std::filesystem::path;

template <typename Fn> struct OnExit
{
    Fn fn;
    ~OnExit() { fn(); }
};
template <typename Fn> OnExit(Fn) -> OnExit<Fn>;

// Give only the account SID access, with inheritance for the server's files.
// The directory must never exist with the parent directory's broader ACL.
inline bool createPrivateDirectory(const Path& path, bool& created)
{
    HANDLE token = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return false;
    const OnExit close{[&] { CloseHandle(token); }};
    DWORD size = 0;
    GetTokenInformation(token, TokenUser, nullptr, 0, &size);
    if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || size == 0) return false;
    std::vector<BYTE> user(size);
    if (!GetTokenInformation(token, TokenUser, user.data(), size, &size)) return false;
    const auto sid = reinterpret_cast<TOKEN_USER*>(user.data())->User.Sid;
    if (!IsValidSid(sid)) return false;

    SECURITY_DESCRIPTOR security{};
    alignas(ACL) BYTE storage[sizeof(ACL) + sizeof(ACCESS_ALLOWED_ACE) + SECURITY_MAX_SID_SIZE]{};
    const auto acl = reinterpret_cast<PACL>(storage);
    constexpr DWORD inheritance = OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE;
    if (!InitializeAcl(acl, sizeof(storage), ACL_REVISION)
        || !AddAccessAllowedAceEx(acl, ACL_REVISION, inheritance, FILE_ALL_ACCESS, sid)
        || !InitializeSecurityDescriptor(&security, SECURITY_DESCRIPTOR_REVISION)
        || !SetSecurityDescriptorOwner(&security, sid, FALSE)
        || !SetSecurityDescriptorDacl(&security, TRUE, acl, FALSE)
        || !SetSecurityDescriptorControl(&security, SE_DACL_PROTECTED, SE_DACL_PROTECTED))
        return false;
    SECURITY_ATTRIBUTES attributes{sizeof(SECURITY_ATTRIBUTES), &security, FALSE};
    if (!CreateDirectoryW(path.c_str(), &attributes)) return false;
    created = true; // The enclosing host guard now owns failed-start cleanup.

    // Reject storage which silently ignored ACLs before writing anything.
    PSECURITY_DESCRIPTOR actual = nullptr;
    PACL persisted = nullptr;
    PSID owner = nullptr;
    if (GetNamedSecurityInfoW(path.c_str(), SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION, &owner,
            nullptr, &persisted, nullptr, &actual) != ERROR_SUCCESS)
        return false;
    const OnExit release{[&] { LocalFree(actual); }};
    SECURITY_DESCRIPTOR_CONTROL control{};
    DWORD revision = 0;
    void* raw = nullptr;
    if (!owner || !EqualSid(owner, sid) || !persisted || persisted->AceCount != 1
        || !GetSecurityDescriptorControl(actual, &control, &revision) || !(control & SE_DACL_PROTECTED)
        || !GetAce(persisted, 0, &raw))
        return false;
    const auto ace = static_cast<ACCESS_ALLOWED_ACE*>(raw);
    return ace->Header.AceType == ACCESS_ALLOWED_ACE_TYPE
        && (ace->Header.AceFlags & inheritance) == inheritance
        && ace->Mask == FILE_ALL_ACCESS && EqualSid(&ace->SidStart, sid)
        && (GetFileAttributesW(path.c_str()) & FILE_ATTRIBUTE_REPARSE_POINT) == 0;
}

inline bool saveNew(const Path& target, const void* data, DWORD size)
{
    HANDLE file = CreateFileW(target.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                              FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    const OnExit close{[&] { CloseHandle(file); }};
    DWORD written = 0;
    return WriteFile(file, data, size, &written, nullptr) && written == size && FlushFileBuffers(file);
}

inline bool saveProtectedKey(const Path& folder, NCRYPT_KEY_HANDLE key)
{
    DWORD size = 0;
    if (NCryptExportKey(key, 0, NCRYPT_PKCS8_PRIVATE_KEY_BLOB, nullptr, nullptr, 0, &size, 0)
        || size == 0 || size > 65536) return false;
    std::vector<BYTE> der(size);
    const OnExit wipeDer{[&] { SecureZeroMemory(der.data(), der.size()); }};
    if (NCryptExportKey(key, 0, NCRYPT_PKCS8_PRIVATE_KEY_BLOB, nullptr, der.data(), size, &size, 0))
        return false;

    // Existing hosts decrypt directly to a PKCS#8 PEM. Keep the plaintext
    // in fixed-size allocations and never stage it in a store or temp file.
    constexpr char prefix[] = "-----BEGIN PRIVATE KEY-----\n";
    constexpr char suffix[] = "-----END PRIVATE KEY-----\n";
    DWORD chars = 0;
    if (!CryptBinaryToStringA(der.data(), size, CRYPT_STRING_BASE64, nullptr, &chars) || !chars)
        return false;
    std::vector<char> pem(sizeof(prefix) - 1 + chars + sizeof(suffix));
    const OnExit wipePem{[&] { SecureZeroMemory(pem.data(), pem.size()); }};
    std::memcpy(pem.data(), prefix, sizeof(prefix) - 1);
    auto* base64 = pem.data() + sizeof(prefix) - 1;
    if (!CryptBinaryToStringA(der.data(), size, CRYPT_STRING_BASE64, base64, &chars))
        return false;
    std::memcpy(base64 + chars, suffix, sizeof(suffix) - 1);
    DATA_BLOB source{static_cast<DWORD>(sizeof(prefix) - 1 + chars + sizeof(suffix) - 1),
                     reinterpret_cast<BYTE*>(pem.data())};
    DATA_BLOB sealed{};
    if (!CryptProtectData(&source, L"OpenStudio collaboration TLS key", nullptr, nullptr,
                          nullptr, CRYPTPROTECT_UI_FORBIDDEN, &sealed)) return false;
    const OnExit freeBlob{[&] { LocalFree(sealed.pbData); }};
    return saveNew(folder / L"key.dpapi", sealed.pbData, sealed.cbData);
}

inline bool encodeExtension(CERT_EXTENSION& extension, const char* oid, LPCSTR type,
                            const void* input, bool critical, std::vector<BYTE>& encoded)
{
    DWORD size = 0;
    if (!CryptEncodeObjectEx(X509_ASN_ENCODING, type, input, 0, nullptr, nullptr, &size)) return false;
    encoded.resize(size);
    if (!CryptEncodeObjectEx(X509_ASN_ENCODING, type, input, 0, nullptr, encoded.data(), &size)) return false;
    extension = {const_cast<char*>(oid), critical ? TRUE : FALSE, {size, encoded.data()}};
    return true;
}

inline bool provision(const Path& folder, bool& created)
{
    if (created || !createPrivateDirectory(folder, created)) return false;
    NCRYPT_PROV_HANDLE provider = 0;
    if (NCryptOpenStorageProvider(&provider, MS_KEY_STORAGE_PROVIDER, 0)) return false;
    const OnExit closeProvider{[&] { NCryptFreeObject(provider); }};
    NCRYPT_KEY_HANDLE key = 0;
    // NULL key name creates an ephemeral key in the Microsoft software KSP.
    if (NCryptCreatePersistedKey(provider, &key, NCRYPT_RSA_ALGORITHM, nullptr, 0, 0)) return false;
    const OnExit closeKey{[&] { NCryptFreeObject(key); }};
    DWORD bits = 2048;
    DWORD policy = NCRYPT_ALLOW_EXPORT_FLAG | NCRYPT_ALLOW_PLAINTEXT_EXPORT_FLAG;
    if (NCryptSetProperty(key, NCRYPT_LENGTH_PROPERTY, reinterpret_cast<BYTE*>(&bits), sizeof(bits), 0)
        || NCryptSetProperty(key, NCRYPT_EXPORT_POLICY_PROPERTY, reinterpret_cast<BYTE*>(&policy), sizeof(policy), 0)
        || NCryptFinalizeKey(key, 0)) return false;

    BYTE subject[128]{};
    CERT_NAME_BLOB name{sizeof(subject), subject};
    if (!CertStrToNameW(X509_ASN_ENCODING, L"CN=localhost", CERT_X500_NAME_STR, nullptr,
                        name.pbData, &name.cbData, nullptr)) return false;
    wchar_t host[] = L"localhost";
    CERT_ALT_NAME_ENTRY dns{};
    dns.dwAltNameChoice = CERT_ALT_NAME_DNS_NAME;
    dns.pwszDNSName = host;
    CERT_ALT_NAME_INFO names{1, &dns};
    CERT_BASIC_CONSTRAINTS2_INFO constraints{};
    BYTE usage = CERT_DIGITAL_SIGNATURE_KEY_USAGE | CERT_KEY_ENCIPHERMENT_KEY_USAGE;
    CRYPT_BIT_BLOB keyUsage{1, &usage, 5};
    CERT_EXTENSION entries[3]{};
    std::vector<BYTE> buffers[3];
    if (!encodeExtension(entries[0], szOID_SUBJECT_ALT_NAME2, X509_ALTERNATE_NAME, &names, false, buffers[0])
        || !encodeExtension(entries[1], szOID_BASIC_CONSTRAINTS2, X509_BASIC_CONSTRAINTS2, &constraints, true, buffers[1])
        || !encodeExtension(entries[2], szOID_KEY_USAGE, X509_KEY_USAGE, &keyUsage, true, buffers[2]))
        return false;
    CERT_EXTENSIONS extensions{3, entries};
    CRYPT_ALGORITHM_IDENTIFIER algorithm{const_cast<char*>(szOID_RSA_SHA256RSA), {}};
    FILETIME now{};
    GetSystemTimeAsFileTime(&now);
    const auto shifted = [now](LONGLONG seconds, SYSTEMTIME& time)
    {
        ULARGE_INTEGER ticks{};
        ticks.LowPart = now.dwLowDateTime;
        ticks.HighPart = now.dwHighDateTime;
        ticks.QuadPart += seconds * 10000000LL;
        const FILETIME result{ticks.LowPart, ticks.HighPart};
        return FileTimeToSystemTime(&result, &time) != FALSE;
    };
    SYSTEMTIME start{}, end{};
    if (!shifted(-300, start) || !shifted(7 * 86400, end)) return false;
    const auto cert = CertCreateSelfSignCertificate(key, &name, CERT_CREATE_SELFSIGN_NO_KEY_INFO,
                                                    nullptr, &algorithm, &start, &end, &extensions);
    if (!cert) return false;
    const OnExit freeCert{[&] { CertFreeCertificateContext(cert); }};
    DWORD size = 0;
    if (!CryptBinaryToStringA(cert->pbCertEncoded, cert->cbCertEncoded, CRYPT_STRING_BASE64HEADER, nullptr, &size))
        return false;
    std::vector<char> pem(size);
    if (!CryptBinaryToStringA(cert->pbCertEncoded, cert->cbCertEncoded, CRYPT_STRING_BASE64HEADER, pem.data(), &size))
        return false;
    return saveNew(folder / L"cert.pem", pem.data(), size) && saveProtectedKey(folder, key);
}
}
#endif
