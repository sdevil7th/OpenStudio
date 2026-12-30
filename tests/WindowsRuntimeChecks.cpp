// This standalone QA target is never staged in the desktop distribution.
#include "WindowsGpuProbe.h"
#include <iostream>
#include <stdexcept>
#include <vector>
#if defined(_WIN32)
 #include "WindowsCollaborationIdentity.h"
#endif

namespace
{
void require(bool value, const char* error)
{
    if (!value) throw std::runtime_error(error);
}

void checkSelection()
{
    using namespace OpenStudioAI;
    const auto choose = [](const std::vector<WindowsAdapter>& devices, bool failed = false)
    {
        return selectNvidiaAdapter([&](unsigned index, WindowsAdapter& out)
        {
            if (index == devices.size()) return failed ? AdapterRead::failed : AdapterRead::end;
            out = devices[index];
            return out.vendor ? AdapterRead::available : AdapterRead::skipped;
        });
    };
    const WindowsAdapter intel{0x8086, false, false, 16384, L"Integrated"};
    const WindowsAdapter amd{0x1002, false, false, 65536, L"AMD"};
    const WindowsAdapter nv{0x10de, false, false, 8192, L"NVIDIA"};
    const WindowsAdapter large{0x10de, false, false, 12288, L"Second"};
    require(choose({nv}).vendor == 0x10de, "NVIDIA");
    require(choose({intel, {}, nv, amd, large}).description == L"Second", "hybrid or multiple");
    require(choose({nv, intel, amd}).dedicatedBytes == 8192, "non-NVIDIA memory");
    require(choose({intel, amd}).vendor == 0 && choose({}).vendor == 0, "CPU fallback");
    require(choose({{0x10de,true,false,65536,L"software"}, {0x10de,false,true,32768,L"remote"}}).vendor == 0,
            "virtual adapter");
    require(choose({},true).vendor == 0 && choose({nv},true).vendor == 0, "partial enumeration");
    require(selectNvidiaAdapter([](unsigned, WindowsAdapter&){ return AdapterRead::skipped; }).vendor == 0,
            "bounded enumeration");
}
}

#if defined(_WIN32)
int wmain(int argc, wchar_t** argv)
#else
int main()
#endif
{
    try
    {
        checkSelection();
       #if defined(_WIN32)
        // Only the test process loses PATH. Exercise production APIs directly.
        SetEnvironmentVariableW(L"PATH", L"");
        (void)OpenStudioAI::windowsNvidiaAdapter();
        if (argc == 2)
        {
            using namespace OpenStudioCollaboration::WindowsIdentity;
            const Path dir(argv[1]);
            bool created = false;
            require(provision(dir, created) && created, "new private localhost identity");
            bool second = false;
            require(!provision(dir, second) && !second, "must not overwrite an existing identity");
        }
       #endif
        return 0;
    }
    catch (const std::exception& e)
    {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
