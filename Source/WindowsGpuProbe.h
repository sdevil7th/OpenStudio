#pragma once

#include <cstdint>
#include <string>

#if defined(_WIN32)
 #include <windows.h>
 #include <dxgi.h>
 #include <wrl/client.h>
#endif

namespace OpenStudioAI
{
struct WindowsAdapter
{
    std::uint32_t vendor = 0;
    bool software = false, remote = false;
    std::uint64_t dedicatedBytes = 0;
    std::wstring description;
};

enum class AdapterRead { available, skipped, end, failed };

// Hybrid laptops often list the display's integrated GPU first. This is an
// installation hint only. The installed runtime must still pass its CUDA probe.
template <typename Read>
WindowsAdapter selectNvidiaAdapter(Read read)
{
    WindowsAdapter best;
    for (unsigned int index = 0; index < 256; ++index)
    {
        WindowsAdapter current;
        switch (read(index, current))
        {
            case AdapterRead::end:     return best;
            case AdapterRead::failed:  return {};
            case AdapterRead::skipped: continue;
            case AdapterRead::available: break;
        }
        if (current.vendor == 0x10de && !current.software && !current.remote
            && (best.vendor == 0 || current.dedicatedBytes > best.dedicatedBytes))
            best = current;
    }
    return {}; // An incomplete or broken enumeration cannot select a runtime.
}

#if defined(_WIN32)
inline WindowsAdapter windowsNvidiaAdapter()
{
    using Microsoft::WRL::ComPtr;
    ComPtr<IDXGIFactory1> factory;
    if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(factory.GetAddressOf()))) || !factory)
        return {};

    return selectNvidiaAdapter([&](unsigned int index, WindowsAdapter& result)
    {
        ComPtr<IDXGIAdapter1> adapter;
        const auto status = factory->EnumAdapters1(index, adapter.GetAddressOf());
        if (status == DXGI_ERROR_NOT_FOUND) return AdapterRead::end;
        if (FAILED(status) || !adapter) return AdapterRead::failed;
        DXGI_ADAPTER_DESC1 info{};
        if (FAILED(adapter->GetDesc1(&info))) return AdapterRead::skipped;
        result.vendor = info.VendorId;
        result.software = (info.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0;
        result.remote = (info.Flags & DXGI_ADAPTER_FLAG_REMOTE) != 0;
        result.dedicatedBytes = info.DedicatedVideoMemory;
        info.Description[127] = L'\0';
        result.description = info.Description;
        return AdapterRead::available;
    });
}
#endif
}
