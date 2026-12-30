cmake_minimum_required(VERSION 3.22)

# Produce one macOS application that can run natively on both Apple Silicon and
# Intel.  Setting these before project() ensures that compiler checks and every
# source-built dependency use the same deployment contract.  Callers can still
# override either cache value explicitly for a developer-only single-arch build.
if(CMAKE_HOST_SYSTEM_NAME STREQUAL "Darwin")
    if(NOT DEFINED CMAKE_OSX_DEPLOYMENT_TARGET)
        set(CMAKE_OSX_DEPLOYMENT_TARGET "12.0" CACHE STRING
            "Oldest macOS version supported by OpenStudio")
    endif()
    if(NOT DEFINED CMAKE_OSX_ARCHITECTURES)
        set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING
            "macOS architectures built into OpenStudio")
    endif()
endif()

if(POLICY CMP0184)
    cmake_policy(SET CMP0184 NEW)
endif()
if(POLICY CMP0135)
    cmake_policy(SET CMP0135 NEW)
endif()
# YSFX enables the generic ASM language on Windows even though it has no ASM
# sources. CMake 4.1+ otherwise rejects MSVC's driver during that declaration.
if(POLICY CMP0194)
    cmake_policy(SET CMP0194 OLD)
    set(CMAKE_POLICY_DEFAULT_CMP0194 OLD)
endif()

set(OPENSTUDIO_APP_VERSION "0.0.1" CACHE STRING "Application version compiled into OpenStudio")

project(OpenStudio VERSION ${OPENSTUDIO_APP_VERSION})

# Enable Objective-C++ before adding dependencies so their directory scopes
# inherit its compile rules as well as the application's macOS sources.
if(APPLE)
    enable_language(OBJCXX)
endif()

# Visual Studio's Debug CRT defaults to checked STL iterators. Their
# construction/destruction is serialized by a process-wide lock, so unrelated
# UI/background container work can priority-invert a 16-sample ASIO callback.
# This must be directory-wide (including source-built dependencies) because
# mixing iterator debug levels across linked C++ targets is ABI-incompatible.
if(MSVC)
    add_compile_definitions(
        $<$<CONFIG:Debug>:_ITERATOR_DEBUG_LEVEL=0>
    )
    # Opt-in diagnostic configuration, not a production feature switch. Keep
    # instrumented binaries/objects separate from the user's Debug/Release app.
    if(CMAKE_CONFIGURATION_TYPES)
        list(APPEND CMAKE_CONFIGURATION_TYPES ASan)
        list(REMOVE_DUPLICATES CMAKE_CONFIGURATION_TYPES)
        set(CMAKE_CONFIGURATION_TYPES "${CMAKE_CONFIGURATION_TYPES}" CACHE STRING "Build configurations" FORCE)
    endif()
    set(CMAKE_C_FLAGS_ASAN "/Zi /O1 /DNDEBUG" CACHE STRING "ASan C flags")
    set(CMAKE_CXX_FLAGS_ASAN "/Zi /O1 /DNDEBUG" CACHE STRING "ASan C++ flags")
    add_compile_options($<$<CONFIG:ASan>:/fsanitize=address>)
    add_link_options($<$<CONFIG:ASan>:/INCREMENTAL:NO> $<$<CONFIG:ASan>:/DEBUG>)
endif()

option(OPENSTUDIO_ENABLE_EXTERNAL_PYTHON_AI_FALLBACK "Allow dev/unbundled builds to bootstrap AI tools from a system Python interpreter" ON)
option(OPENSTUDIO_REQUIRE_ARA "Fail configuration when the ARA SDK is unavailable" ON)
option(OPENSTUDIO_REQUIRE_ASIO "Fail configuration when the ASIO SDK is unavailable for a Windows build" OFF)
option(OPENSTUDIO_ENABLE_LINUX_ASIO "Build the experimental Linux ASIO host (requires an external driver)" OFF)
set(OPENSTUDIO_LINUX_ASIO_SDK "" CACHE PATH "ASIO 2.3.5 SDK directory containing common/asiodrvr.h")
if(OPENSTUDIO_ENABLE_LINUX_ASIO)
    if(NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
        message(FATAL_ERROR "OPENSTUDIO_ENABLE_LINUX_ASIO requires a Linux target")
    endif()
    foreach(header asiodrvr.h asio.h asiosys.h)
        if(NOT EXISTS "${OPENSTUDIO_LINUX_ASIO_SDK}/common/${header}")
            message(FATAL_ERROR "Set OPENSTUDIO_LINUX_ASIO_SDK to the extracted ASIOSDK root (missing common/${header})")
        endif()
    endforeach()
endif()
option(OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS "Instrument audio callbacks for explicit diagnostic builds (never release packages)" OFF)

# Some third-party dependencies still expect CMAKE_BUILD_TYPE to exist even
# under multi-config generators like Visual Studio. Seed a harmless default
# cache entry so imported subprojects can configure cleanly.
if(CMAKE_CONFIGURATION_TYPES AND NOT DEFINED CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE "Release" CACHE STRING "Build type placeholder for multi-config generators" FORCE)
endif()

# ==============================================================================
# Phase 20.1: Cross-platform CMake guards
# ==============================================================================

# Set ASIO SDK path for JUCE (Windows only)
set(OPENSTUDIO_HAS_ASIO_SDK OFF)
if(WIN32)
    set(_OPENSTUDIO_LOCAL_ASIO_SDK "C:/SDKs/ASIO-SDK_2.3.4_2025-10-15/ASIOSDK")
    set(_OPENSTUDIO_REPO_ASIO_SDK "${CMAKE_SOURCE_DIR}/thirdparty/asio")

    if(NOT DEFINED JUCE_ASIOSDK_PATH OR JUCE_ASIOSDK_PATH STREQUAL "")
        if(EXISTS "${_OPENSTUDIO_REPO_ASIO_SDK}/common/iasiodrv.h")
            set(JUCE_ASIOSDK_PATH "${_OPENSTUDIO_REPO_ASIO_SDK}" CACHE PATH "Path to ASIO SDK" FORCE)
        else()
            set(JUCE_ASIOSDK_PATH "${_OPENSTUDIO_LOCAL_ASIO_SDK}" CACHE PATH "Path to ASIO SDK" FORCE)
        endif()
    endif()

    # A regeneration can run from the build directory. Resolve user-supplied
    # relative SDK paths against the source tree once, not the caller's cwd.
    if(NOT IS_ABSOLUTE "${JUCE_ASIOSDK_PATH}")
        get_filename_component(_OPENSTUDIO_ABSOLUTE_ASIO_SDK "${JUCE_ASIOSDK_PATH}"
            ABSOLUTE BASE_DIR "${CMAKE_SOURCE_DIR}")
        set(JUCE_ASIOSDK_PATH "${_OPENSTUDIO_ABSOLUTE_ASIO_SDK}"
            CACHE PATH "Path to ASIO SDK" FORCE)
    endif()
    set(OPENSTUDIO_ASIO_HEADER "${JUCE_ASIOSDK_PATH}/common/iasiodrv.h")

    if(EXISTS "${OPENSTUDIO_ASIO_HEADER}")
        set(OPENSTUDIO_HAS_ASIO_SDK ON)
        message(STATUS "ASIO SDK found at ${JUCE_ASIOSDK_PATH}")
    else()
        if(OPENSTUDIO_REQUIRE_ASIO)
            message(FATAL_ERROR
                "ASIO SDK not found at ${JUCE_ASIOSDK_PATH}. "
                "ASIO support is required for this Windows build.")
        else()
            message(WARNING "ASIO SDK not found at ${JUCE_ASIOSDK_PATH}; Windows builds will continue with ASIO support disabled.")
        endif()
    endif()
endif()

# Check if JUCE folder exists, otherwise fetch it (or use CPM if preferred, but standard FetchContent is fine).
# JUCE is intentionally pinned to one repository-wide release.  Dependency
# upgrades must change this tag directly and pass the complete platform matrix;
# a cache override is deliberately not exposed because it allows local and CI
# builds to silently use different framework versions.
include(FetchContent)
FetchContent_Declare(
    juce
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG        9.0.1
    GIT_SHALLOW    TRUE
    PATCH_COMMAND
        "${CMAKE_COMMAND}"
        "-DJUCE_SOURCE_DIR=<SOURCE_DIR>"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCERealtimePatches.cmake"
)
FetchContent_MakeAvailable(juce)

# FetchContent's PATCH_COMMAND runs when the dependency is populated. Existing
# checkouts also need updated recipes applied before compiling host code.
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCERealtimePatches.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCEHeapBlockPatch.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCEConvolutionPatch.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCEStreamingPatches.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCEVST3StatePatch.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCEAutomationPatch.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCELV2IdentifierPatch.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCEVorbisMetadataPatch.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCERF64Patch.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCEMacBrowserNavigationPatch.cmake"
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCELinuxBrowserPatch.cmake")
execute_process(
    COMMAND "${CMAKE_COMMAND}" "-DJUCE_SOURCE_DIR=${juce_SOURCE_DIR}"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyJUCERealtimePatches.cmake"
    RESULT_VARIABLE OPENSTUDIO_JUCE_PATCH_RESULT
    OUTPUT_VARIABLE OPENSTUDIO_JUCE_PATCH_OUTPUT
    ERROR_VARIABLE OPENSTUDIO_JUCE_PATCH_ERROR)
if(NOT OPENSTUDIO_JUCE_PATCH_RESULT EQUAL 0)
    message(FATAL_ERROR "Pinned JUCE patch verification failed: ${OPENSTUDIO_JUCE_PATCH_ERROR}")
endif()
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    # Run on every configure too: an existing populated dependency may predate
    # this patch, and FetchContent's PATCH_COMMAND alone would not revisit it.
    set(JUCE_SOURCE_DIR "${juce_SOURCE_DIR}")
    include(cmake/ApplyJUCELinuxBrowserPatch.cmake)
endif()
if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU")
    # JUCE's bundled libjpeg uses intentional C switch fallthrough. Restrict the
    # vendor diagnostic exception to its amalgamation, preserving app warnings.
    set_property(SOURCE
        "${juce_SOURCE_DIR}/modules/juce_graphics/juce_graphics_libjpg_1.c"
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-implicit-fallthrough")
    # Vendor aggregates contain intentional VST FOURCCs and a Release-only
    # warnOnFailure expression. GCC 11 also warns across Lilv/HarfBuzz enum and
    # iterator paths; keep these exceptions out of first-party translation units.
    set_property(SOURCE
        "${juce_SOURCE_DIR}/modules/juce_audio_processors_headless/juce_audio_processors_headless.cpp"
        "${juce_SOURCE_DIR}/modules/juce_audio_processors/juce_audio_processors.cpp"
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-multichar;-Wno-unused-value")
    if(CMAKE_CXX_COMPILER_VERSION VERSION_LESS 12)
        set_property(SOURCE
            "${juce_SOURCE_DIR}/modules/juce_audio_processors_headless/juce_audio_processors_headless.cpp"
            "${juce_SOURCE_DIR}/modules/juce_audio_processors_headless/juce_audio_processors_headless_lv2_libs.cpp"
            "${juce_SOURCE_DIR}/modules/juce_graphics/juce_graphics_Harfbuzz.cpp"
            APPEND PROPERTY COMPILE_OPTIONS "-Wno-maybe-uninitialized")
    endif()
    if(CMAKE_CXX_COMPILER_VERSION VERSION_GREATER_EQUAL 15)
        # GCC 15's inlined atomic diagnostic treats JUCE's factory-owned IIR
        # coefficient references as null. Limit it to the vendor DSP module.
        set_property(SOURCE "${juce_SOURCE_DIR}/modules/juce_dsp/juce_dsp.cpp"
            APPEND PROPERTY COMPILE_OPTIONS "-Wno-stringop-overflow")
    endif()
endif()
if(APPLE AND CMAKE_CXX_COMPILER_ID MATCHES "^(AppleClang|Clang)$")
    # The pinned VST3 wrapper intentionally discards warnOnFailure's Release
    # expression. Apple builds compile JUCE's Objective-C++ aggregates.
    set_property(SOURCE
        "${juce_SOURCE_DIR}/modules/juce_audio_processors_headless/juce_audio_processors_headless.mm"
        "${juce_SOURCE_DIR}/modules/juce_audio_processors/juce_audio_processors.mm"
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-unused-value")
endif()
if(MSVC)
    # JUCE's VST3 wrapper has two benign C4458 warnings in vendor code.
    set_source_files_properties(
        "${juce_SOURCE_DIR}/modules/juce_audio_processors/juce_audio_processors.cpp"
        PROPERTIES COMPILE_OPTIONS "/wd4458"
    )

    # MSVC /O2 and /Ox can break WRL callback dispatch in JUCE's WebView2
    # resource-provider path, leaving Release builds on about:blank even though
    # the controller was created successfully.  Restrict /O1 to JUCE's GUI-extra
    # translation unit so audio/DSP code keeps its normal optimisation. Debug
    # uses an optimized host too; retain the same WebView-specific exception.
    set_property(SOURCE
        "${juce_SOURCE_DIR}/modules/juce_gui_extra/juce_gui_extra.cpp"
        APPEND PROPERTY COMPILE_OPTIONS
        $<$<OR:$<CONFIG:Debug>,$<CONFIG:Release>,$<CONFIG:RelWithDebInfo>>:/O1>
    )
endif()

# Fetch YSFX — open-source JSFX runtime (Apache 2.0)
FetchContent_Declare(
    ysfx
    GIT_REPOSITORY https://github.com/jpcima/ysfx.git
    GIT_TAG        8077347ccf4115567aed81400281dca57acbb0cc
    GIT_SUBMODULES thirdparty/dr_libs
    GIT_SUBMODULES_RECURSE FALSE
)
set(YSFX_PLUGIN OFF CACHE BOOL "" FORCE)
set(YSFX_TOOLS OFF CACHE BOOL "" FORCE)
set(YSFX_TESTS OFF CACHE BOOL "" FORCE)
FetchContent_GetProperties(ysfx)
set(_ysfx_deps_dir "${CMAKE_BINARY_DIR}/_deps")
set(_ysfx_subbuild_dir "${_ysfx_deps_dir}/ysfx-subbuild")
set(_ysfx_is_valid FALSE)
if (DEFINED ysfx_SOURCE_DIR
    AND EXISTS "${ysfx_SOURCE_DIR}/CMakeLists.txt"
    AND EXISTS "${ysfx_SOURCE_DIR}/thirdparty/WDL/source/WDL/fft.c"
    AND EXISTS "${ysfx_SOURCE_DIR}/sources/ysfx.cpp")
    set(_ysfx_is_valid TRUE)
elseif (DEFINED ysfx_SOURCE_DIR AND EXISTS "${ysfx_SOURCE_DIR}")
    message(WARNING "Cached ysfx dependency at '${ysfx_SOURCE_DIR}' is incomplete. Removing it so FetchContent can repopulate a clean copy.")
    file(REMOVE_RECURSE "${ysfx_SOURCE_DIR}")
    if (DEFINED ysfx_BINARY_DIR AND EXISTS "${ysfx_BINARY_DIR}")
        file(REMOVE_RECURSE "${ysfx_BINARY_DIR}")
    endif()
    if (EXISTS "${_ysfx_subbuild_dir}")
        file(REMOVE_RECURSE "${_ysfx_subbuild_dir}")
    endif()
endif()
if (_ysfx_is_valid)
    add_subdirectory("${ysfx_SOURCE_DIR}" "${ysfx_BINARY_DIR}")
else()
    FetchContent_MakeAvailable(ysfx)
endif()
if(MSVC AND TARGET ysfx-private)
    # Third-party YSFX currently emits C4297 from its public noexcept C API.
    target_compile_options(ysfx-private PRIVATE /W0)
endif()
if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU" AND TARGET ysfx-private)
    # WDL uses the intentional 'YUVx' FOURCC in its bitmap extension protocol.
    # Keep this exception on that vendor translation unit only.
    set_property(SOURCE
        "${ysfx_SOURCE_DIR}/thirdparty/WDL/source/WDL/lice/lice_textnew.cpp"
        TARGET_DIRECTORY ysfx-private
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-multichar")
    # EEL_F intentionally carries alignment attributes; this static assertion
    # compares its underlying scalar type with the public YSFX real type.
    set_property(SOURCE "${ysfx_SOURCE_DIR}/sources/ysfx.cpp"
        TARGET_DIRECTORY ysfx-private
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-ignored-attributes")
endif()
if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU" AND TARGET lice)
    # SWELL checks opendir immediately after CreateDirectory, intentionally
    # discarding the macro's boolean result.
    set_property(SOURCE
        "${ysfx_SOURCE_DIR}/thirdparty/WDL/source/WDL/swell/swell-miscdlg-generic.cpp"
        TARGET_DIRECTORY lice
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-unused-value")
    if(CMAKE_CXX_COMPILER_VERSION VERSION_GREATER_EQUAL 15)
        # At the pinned YSFX revision, PNG tRNS rejects alpha/even channel
        # counts before writing tc[3]. GCC 15 loses that bound after inlining.
        set_property(SOURCE "${ysfx_SOURCE_DIR}/sources/lice_stb/lice_stb_png.cpp"
            TARGET_DIRECTORY lice
            APPEND PROPERTY COMPILE_OPTIONS "-Wno-stringop-overflow")
        # The empty-token fallback cannot satisfy n[0] == '('; short-circuit
        # evaluation protects n[1] in WDL_hasStringsEx.
        set_property(SOURCE
            "${ysfx_SOURCE_DIR}/thirdparty/WDL/source/WDL/swell/swell-miscdlg-generic.cpp"
            TARGET_DIRECTORY lice
            APPEND PROPERTY COMPILE_OPTIONS "-Wno-array-bounds")
    endif()
endif()
if(APPLE AND CMAKE_CXX_COMPILER_ID MATCHES "^(AppleClang|Clang)$" AND TARGET lice)
    # Pinned WDL/SWELL supports legacy AppKit APIs, and stb's writer uses
    # sprintf internally. Limit deprecation exceptions to their vendor sources;
    # OpenStudio and the rest of YSFX retain normal compiler diagnostics.
    foreach(_openstudio_swell_source IN ITEMS
            swell-appstub.mm swell-dlg.mm swell-gdi.mm swell-kb.mm
            swell-menu.mm swell-misc.mm swell-miscdlg.mm swell-modstub.mm
            swell-wnd.mm swell-ini.cpp)
        set_property(SOURCE
            "${ysfx_SOURCE_DIR}/thirdparty/WDL/source/WDL/swell/${_openstudio_swell_source}"
            TARGET_DIRECTORY lice
            APPEND PROPERTY COMPILE_OPTIONS "-Wno-deprecated-declarations")
    endforeach()
    set_property(SOURCE "${ysfx_SOURCE_DIR}/sources/lice_stb/lice_stb_write.cpp"
        TARGET_DIRECTORY lice
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-deprecated-declarations")
    # WDL records the native drag mask for compatibility without consuming it.
    set_property(SOURCE "${ysfx_SOURCE_DIR}/thirdparty/WDL/source/WDL/swell/swell-dlg.mm"
        TARGET_DIRECTORY lice
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-unused-but-set-variable")
    # WDL's key mapper uses Clang's supported variable-length array extension.
    set_property(SOURCE "${ysfx_SOURCE_DIR}/thirdparty/WDL/source/WDL/swell/swell-kb.mm"
        TARGET_DIRECTORY lice
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-vla-extension")
endif()

if(APPLE AND CMAKE_C_COMPILER_ID STREQUAL "AppleClang" AND TARGET eel2)
    # The pinned WDL generated parser tracks syntax errors without reading the
    # counter. Keep this exception on its including C translation unit only.
    set_property(SOURCE "${ysfx_SOURCE_DIR}/thirdparty/WDL/source/WDL/eel2/nseel-yylex.c"
        TARGET_DIRECTORY eel2
        APPEND PROPERTY COMPILE_OPTIONS "-Wno-unused-but-set-variable")
endif()

# Fetch Lua 5.4 — scripting engine (MIT license)
FetchContent_Declare(
    lua
    URL
        "https://www.lua.org/ftp/lua-5.4.7.tar.gz"
        "https://deb.debian.org/debian/pool/main/l/lua5.4/lua5.4_5.4.7.orig.tar.gz"
    DOWNLOAD_NAME lua-5.4.7.tar.gz
    URL_HASH SHA256=9fbf5e28ef86c69858f6d3d34eccc32e911c1a28b4120ff3e84aaa70cfbf1e30
)
FetchContent_MakeAvailable(lua)

# Fetch CLAP SDK — C plugin API headers (MIT license)
FetchContent_Declare(
    clap
    GIT_REPOSITORY https://github.com/free-audio/clap.git
    GIT_TAG        1.2.2
    GIT_SHALLOW    TRUE
)
FetchContent_MakeAvailable(clap)

# NeuralAmpModelerCore v0.5.4 -- native NAM/A1/A2 DSP loader.
# The upstream project primarily builds tools, so OpenStudio wraps the NAM source
# files in a local static library and links that into the native rack processor.
# Invalidate FetchContent's stamp when the patch list or its contents change. Otherwise
# existing build trees can silently keep the previous dependency sources.
set(OPENSTUDIO_NAM_PATCH_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/cmake/ApplyNAMCorePatches.cmake")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${OPENSTUDIO_NAM_PATCH_SCRIPT}")
file(SHA256 "${OPENSTUDIO_NAM_PATCH_SCRIPT}" OPENSTUDIO_NAM_PATCH_REVISION)
file(GLOB OPENSTUDIO_NAM_PATCH_FILES CONFIGURE_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/cmake/patches/NAMCore*.patch")
foreach(patch IN LISTS OPENSTUDIO_NAM_PATCH_FILES)
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${patch}")
    file(SHA256 "${patch}" patch_hash)
    string(SHA256 OPENSTUDIO_NAM_PATCH_REVISION "${OPENSTUDIO_NAM_PATCH_REVISION}${patch_hash}")
endforeach()
FetchContent_Declare(
    neural_amp_modeler_core
    GIT_REPOSITORY https://github.com/sdatkinson/NeuralAmpModelerCore.git
    GIT_TAG        v0.5.4
    GIT_SHALLOW    TRUE
    GIT_SUBMODULES Dependencies/eigen
    # NAM Core pins Eigen 5.0.1 as a submodule. Use Eigen's official GitHub
    # mirror for that exact commit so builds do not depend on GitLab uptime.
    GIT_CONFIG
        submodule.Dependencies/eigen.url=https://github.com/eigen-mirror/eigen.git
    # Keep OpenStudio's verified v0.5.4 real-time fixes reproducible:
    # active-column WaveNet clearing, a lock-free SlimmableWavenet pending
    # fast path, allocation-free ConvNet processing after Reset(), and an A2
    # tail mirror whose work scales with the current callback rather than the
    # prepared maximum block size. Use the short eight-channel A2 multiply
    # on MSVC x64 with runtime AVX detection and an SSE2 fallback. Both
    # preserve the model's accumulation order.
    PATCH_COMMAND
        "${CMAKE_COMMAND}"
        "-DNAM_SOURCE_DIR=<SOURCE_DIR>"
        "-DNAM_PATCH_REVISION=${OPENSTUDIO_NAM_PATCH_REVISION}"
        -P "${OPENSTUDIO_NAM_PATCH_SCRIPT}"
)
FetchContent_GetProperties(neural_amp_modeler_core)
if(NOT neural_amp_modeler_core_POPULATED)
    if(POLICY CMP0169)
        cmake_policy(PUSH)
        cmake_policy(SET CMP0169 OLD)
    endif()
    FetchContent_Populate(neural_amp_modeler_core)
    if(POLICY CMP0169)
        cmake_policy(POP)
    endif()
endif()

file(GLOB OPENSTUDIO_NAMCORE_SOURCES CONFIGURE_DEPENDS
    "${neural_amp_modeler_core_SOURCE_DIR}/NAM/*.cpp"
    "${neural_amp_modeler_core_SOURCE_DIR}/NAM/*/*.cpp"
)
add_library(openstudio_namcore STATIC ${OPENSTUDIO_NAMCORE_SOURCES})
if(MSVC)
    # This target is intentionally optimized in Debug and cannot use /RTC1.
    set_property(TARGET openstudio_namcore PROPERTY MSVC_RUNTIME_CHECKS "")
endif()
target_include_directories(openstudio_namcore SYSTEM PUBLIC
    "${neural_amp_modeler_core_SOURCE_DIR}"
    "${neural_amp_modeler_core_SOURCE_DIR}/NAM"
    "${neural_amp_modeler_core_SOURCE_DIR}/Dependencies/eigen"
    "${neural_amp_modeler_core_SOURCE_DIR}/Dependencies/nlohmann"
)
target_compile_features(openstudio_namcore PRIVATE cxx_std_20)
target_compile_definitions(openstudio_namcore PUBLIC
    NAM_SAMPLE_FLOAT
    NAM_ENABLE_A2_FAST
    # Upstream's supported small-matrix kernels avoid generic Eigen dispatch
    # overhead for the tiny channel counts used by realtime NAM WaveNets. The
    # NeuralAmpModelerCore CI builds this path as well.
    NAM_USE_INLINE_GEMM
    NAM_DEFAULT_MAX_BUFFER_SIZE=8192
)
target_compile_definitions(openstudio_namcore PRIVATE
    $<$<CONFIG:Debug>:NDEBUG>
)
if(MSVC)
    target_compile_options(openstudio_namcore PRIVATE
        /W0
        $<$<CONFIG:Debug>:/O2>
        $<$<CONFIG:Debug>:/Ob2>
        $<$<CONFIG:Debug>:/Oi>
        $<$<CONFIG:Debug>:/Ot>
    )
else()
    target_compile_options(openstudio_namcore PRIVATE
        -w
        $<$<CONFIG:Debug>:-O3>
    )
endif()


# Build Lua as a static library (it ships as raw C sources)
file(GLOB LUA_CORE_SOURCES "${lua_SOURCE_DIR}/src/*.c")
# Remove lua.c and luac.c (standalone interpreter/compiler, not needed)
list(FILTER LUA_CORE_SOURCES EXCLUDE REGEX "lua\\.c$|luac\\.c$")
add_library(lua_static STATIC ${LUA_CORE_SOURCES})
target_include_directories(lua_static PUBLIC "${lua_SOURCE_DIR}/src")
if(UNIX AND NOT APPLE)
    target_compile_definitions(lua_static PRIVATE LUA_USE_LINUX)
endif()
if(MSVC)
    target_compile_definitions(lua_static PRIVATE _CRT_SECURE_NO_WARNINGS)
    # Suppress Lua C code warnings (third-party code)
    target_compile_options(lua_static PRIVATE /W0)
else()
    target_compile_options(lua_static PRIVATE -w)
endif()

# ==============================================================================
# ONNX Runtime — pre-built binary for neural network inference (optional)
# Download CPU-only: https://github.com/microsoft/onnxruntime/releases
# Extract to thirdparty/onnxruntime/ with include/ and lib/ subdirectories
# ==============================================================================
set(ONNXRUNTIME_ROOT "${CMAKE_SOURCE_DIR}/thirdparty/onnxruntime")
if(EXISTS "${ONNXRUNTIME_ROOT}/include/onnxruntime_cxx_api.h")
    set(HAS_ONNXRUNTIME ON)
    message(STATUS "ONNX Runtime found at ${ONNXRUNTIME_ROOT}")
else()
    set(HAS_ONNXRUNTIME OFF)
    message(STATUS "ONNX Runtime not found — polyphonic pitch detection disabled")
endif()

# ==============================================================================
# ARA SDK — Vendored ARA 2.2.0 plugin-hosting SDK
# OpenStudio's host adapter is intentionally aligned with the vendored tree at thirdparty/ARA_SDK.
# ==============================================================================
set(ARA_SDK_ROOT "${CMAKE_SOURCE_DIR}/thirdparty/ARA_SDK")
if(EXISTS "${ARA_SDK_ROOT}/ARA_API/ARAInterface.h")
    set(HAS_ARA ON)
    message(STATUS "ARA SDK found at ${ARA_SDK_ROOT}")
else()
    set(HAS_ARA OFF)
    if(OPENSTUDIO_REQUIRE_ARA)
        message(FATAL_ERROR
            "ARA SDK not found at ${ARA_SDK_ROOT}. "
            "ARA support is required for this build. "
            "Clone or place the ARA SDK at thirdparty/ARA_SDK before configuring.")
    else()
        message(WARNING "ARA SDK not found — ARA plugin hosting disabled")
    endif()
endif()

# Define the JUCE application
juce_add_gui_app(OpenStudio
    PRODUCT_NAME "OpenStudio"
    VERSION ${PROJECT_VERSION}
    ICON_BIG "${CMAKE_CURRENT_SOURCE_DIR}/assets/icon-1024x1024.png"
    ICON_SMALL "${CMAKE_CURRENT_SOURCE_DIR}/assets/icon-16x16.png"
    NEEDS_WEB_BROWSER TRUE
    # JUCE disables HTTPS on Linux unless this is explicitly requested, even
    # when libcurl is linked separately. AI downloads and updates require it.
    NEEDS_CURL TRUE
    MICROPHONE_PERMISSION_ENABLED TRUE
    MICROPHONE_PERMISSION_TEXT "OpenStudio needs access to your audio input to record from microphones and audio interfaces."
)
if(WIN32)
    # JUCE's RC generator depends on the icon but omits Info.txt. Without this
    # dependency, reconfiguring an existing build with a new release version
    # leaves the executable's Windows ProductVersion at the previous value.
    get_target_property(openstudio_generated_sources OpenStudio JUCE_GENERATED_SOURCES_DIRECTORY)
    get_target_property(openstudio_resource_info OpenStudio JUCE_INFO_FILE)
    add_custom_command(
        OUTPUT "${openstudio_generated_sources}/OpenStudio_resources.rc"
        APPEND DEPENDS "${openstudio_resource_info}"
    )
endif()
if(MSVC)
    # C++/WinRT requires standard coroutine library support even though the
    # Store transport uses callbacks. Keep these C++17 WinRT units on the
    # supported ABI instead of the removed experimental coroutine headers.
    set_property(SOURCE Source/StoreUpdater.cpp Source/LocalSpeech.cpp APPEND PROPERTY
        COMPILE_OPTIONS /await:strict)
    # Optimize the entire Debug host, including JUCE core and UI/regression
    # translation units. Header-defined COMDAT helpers are shared at link time:
    # a /Od definition emitted by a non-audio file can otherwise replace an
    # optimized definition called by /O2 realtime code. Keep Debug symbols,
    # _DEBUG, the Debug CRT and assertions; only code generation changes.
    target_compile_options(OpenStudio PRIVATE
        $<$<CONFIG:Debug>:/O2>
        $<$<CONFIG:Debug>:/Ob2>
        $<$<CONFIG:Debug>:/Oi>
        $<$<CONFIG:Debug>:/Ot>
    )
    # CMP0184 controls runtime checks at target scope. /RTC1 is incompatible
    # with optimized code; leave those checks disabled as before.
    set_property(TARGET OpenStudio PROPERTY MSVC_RUNTIME_CHECKS "")
    # Re-select COMDATs from the current objects rather than retaining an
    # earlier unoptimized selection in an incremental-link database.
    target_link_options(OpenStudio PRIVATE $<$<CONFIG:Debug>:/INCREMENTAL:NO>)
    # The headless aggregate regression nests the complete NAM DSP suite
    # inside the host suite. Both deliberately keep sizeable fixed DSP state
    # on the calling thread, which exceeds Windows' 1 MiB executable default
    # even though either suite is safe in isolation. Reserve virtual stack
    # headroom for that supported diagnostic path; pages remain demand-
    # committed, so normal UI/audio memory use is unchanged.
    target_link_options(OpenStudio PRIVATE /STACK:8388608)
endif()
# Source files
target_sources(OpenStudio PRIVATE
    Source/Main.cpp
    Source/ApplicationLaunchState.cpp
    Source/MainComponent.cpp
    Source/DesktopCloud.cpp
    Source/MixerWindowManager.cpp
    Source/AppUpdater.cpp
    Source/UpdateManifest.cpp
    Source/UpdateInstaller.cpp
    Source/StoreUpdater.cpp
    Source/CrashDiagnostics.cpp
    Source/CrashReportWriter.cpp
    Source/RuntimeSafetyRegression.cpp
    Source/AIQualificationHarness.cpp
    Source/AIRuntimeSession.cpp
    Source/AIRuntimeMaintenanceWindow.cpp
    Source/ProjectFileStore.cpp
    Source/RecoveryJournal.cpp
    Source/RecordingRecovery.cpp
    Source/RecordingRecoveryRegression.cpp
    Source/AudioEngine.cpp
    Source/ProjectQualification.cpp
    Source/ProjectRateCopy.cpp
    Source/ClipPreviewData.cpp
    Source/RecordingQualification.cpp
    Source/RecordingStartRegression.cpp
    Source/RealtimeSourceReadWindowRegression.cpp
    Source/PlaybackTinyBlockRegression.cpp
    Source/RealtimeCallbackTraceRegression.cpp
    Source/RecordingDiskWriterRegression.cpp
    Source/InlineEQDryRegression.cpp
    Source/IntegerPDCRegression.cpp
    Source/PackedWaveformPeaksRegression.cpp
    Source/PeakCacheGenerationRegression.cpp
    Source/RealtimeTrackExecutor.cpp
    Source/MetronomeRegression.cpp
    Source/TempoDetectionRegression.cpp
    Source/EditingWorkflowRegression.cpp
    Source/EditingWorkflowRegression.h
    Source/LatestAnalysisQueue.h
    Source/MixerGain.h
    Source/TempoDetectionRegression.h
    Source/FreePluginRegression.cpp
    Source/NAMDelayRegression.h
    Source/NAMDelayRegression.cpp
    Source/NAMDelayRegressionLifecycle.cpp
    Source/NAMDelayRegressionRackTail.cpp
    Source/AudioRecorder.cpp
    Source/RecordingDiskWriter.cpp
    Source/PlaybackEngine.cpp
    Source/ProjectMedia.cpp
    Source/DurableRenderQueue.cpp
    Source/ProjectMediaRegression.cpp
    Source/MediaPreviewPlayer.cpp
    Source/CompositionMIDIRegression.cpp
    Source/DrumPatternPreview.cpp
    Source/DrumPatternRegression.cpp
    Source/AudioWarp.cpp
    Source/AudioWarpRegression.cpp
    Source/MediaPreviewRegression.cpp
    Source/PeakCache.cpp
    Source/AudioConverter.cpp
    Source/AudioFileConversion.cpp
    Source/AudioFileConversionRegression.cpp
    Source/MIDIManager.cpp
    Source/MIDIClip.cpp
    Source/PluginManager.cpp
    Source/IsolatedPlugin.cpp
    Source/IsolatedPluginWorker.cpp
    Source/IsolatedPluginRegression.cpp
    Source/PluginWindowManager.cpp
    Source/TrackProcessor.cpp
    Source/Metronome.cpp
    Source/AudioAnalyzer.cpp
    Source/JSFXProcessor.cpp
    Source/JSFXGfxEditor.cpp
    Source/OpenStudioScriptWindow.cpp
    Source/ScriptEngine.cpp
    Source/AutomationList.cpp
    Source/MIDIRecorder.cpp
    Source/CLAPPluginFormat.cpp
    Source/ControlSurfaceManager.cpp
    Source/TimecodeSync.cpp
    Source/VideoReader.cpp
    Source/DDPExporter.cpp
    Source/VBAPPanner.cpp
    Source/BuiltInEffects.cpp
    Source/BuiltInEffects2.cpp
    Source/NAMCabPresentation.h
    Source/NAMCabPresentation.cpp
    Source/NAMPolyOctaver.h
    Source/NAMPolyOctaver.cpp
    Source/OpenStudioPluginEditors.cpp
    Source/TunerPitchTracker.cpp
    Source/PitchDetector.cpp
    Source/PitchMapper.cpp
    Source/OpenStudioPitchCorrector.cpp
    Source/PitchAnalyzer.cpp
    Source/PitchResynthesizer.cpp
    Source/LpcEnvelopeTransfer.cpp
    Source/OwnPitchEngine.cpp
    Source/FXRack.cpp
    Source/FXRackRegression.cpp
    Source/ClipLauncher.cpp
    Source/ClipLauncherRegression.cpp
    Source/TriggerEngine.cpp
    Source/SessionInterchange.cpp
    Source/SessionExchange.cpp
    Source/ProductionTools.cpp
    Source/LocalSpeech.cpp
    Source/VoiceCloning.cpp
    Source/VoiceReferenceProtection.cpp
    Source/CollaborationPrototype.cpp
    Source/PolyPitchDetector.cpp
    Source/StemSeparator.cpp
    Source/AITrackEngine.cpp
    Source/AceMusicManager.cpp
    Source/LocalAssistant.cpp
    Source/OwnedChildProcess.cpp
    Source/ARAHostController.cpp
)

target_compile_definitions(OpenStudio PRIVATE OPENSTUDIO_BUILD_CONFIGURATION="$<CONFIG>"
    OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS=$<BOOL:${OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS}>)
if(WIN32)
    # Tiny hidden helper: no JUCE, WebView, audio device, plug-in or Python startup.
    add_executable(OpenStudioCrashReporter Source/CrashReporterMain.cpp Source/CrashReportWriter.cpp)
    # SignPath enforces the same product name/version on every first-party binary.
    configure_file(packaging/windows/CrashReporter.rc.in
        "${CMAKE_CURRENT_BINARY_DIR}/OpenStudioCrashReporter.rc" @ONLY)
    target_sources(OpenStudioCrashReporter PRIVATE
        "${CMAKE_CURRENT_BINARY_DIR}/OpenStudioCrashReporter.rc")
    target_compile_features(OpenStudioCrashReporter PRIVATE cxx_std_17)
    target_link_libraries(OpenStudioCrashReporter PRIVATE dbghelp)
    if(MSVC)
        target_compile_options(OpenStudioCrashReporter PRIVATE /W4)
    endif()
    add_dependencies(OpenStudio OpenStudioCrashReporter)
    foreach(diagnostic_target IN ITEMS OpenStudio OpenStudioCrashReporter)
        if(MSVC)
            target_compile_options(${diagnostic_target} PRIVATE $<$<CONFIG:Release>:/Zi>)
            target_link_options(${diagnostic_target} PRIVATE $<$<CONFIG:Release>:/DEBUG> $<$<CONFIG:Release>:/INCREMENTAL:NO>)
        endif()
        add_custom_command(TARGET ${diagnostic_target} POST_BUILD
            COMMAND ${CMAKE_COMMAND} "-DCONFIG=$<CONFIG>" "-DCOMPILER=${CMAKE_CXX_COMPILER}"
                "-DDESTINATION=$<TARGET_FILE_DIR:${diagnostic_target}>"
                -P "${CMAKE_CURRENT_SOURCE_DIR}/tools/copy-asan-runtime.cmake")
    endforeach()
    add_custom_command(TARGET OpenStudio POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
            $<TARGET_FILE:OpenStudioCrashReporter> $<TARGET_FILE_DIR:OpenStudio>
        COMMENT "Copying out-of-process crash reporter")
endif()

# Release debug information is retained separately at packaging time.
if(NOT MSVC)
    target_compile_options(OpenStudio PRIVATE $<$<CONFIG:Release>:-g>)
    if(NOT APPLE)
        target_link_options(OpenStudio PRIVATE "-Wl,--build-id=sha1")
    endif()
endif()

if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    target_sources(OpenStudio PRIVATE Source/LinuxASIODevice.cpp)
    if(OPENSTUDIO_ENABLE_LINUX_ASIO)
        set_property(SOURCE Source/LinuxASIODevice.cpp APPEND PROPERTY
            COMPILE_DEFINITIONS OPENSTUDIO_ENABLE_LINUX_ASIO=1)
        set_property(SOURCE Source/LinuxASIODevice.cpp APPEND PROPERTY
            INCLUDE_DIRECTORIES "${OPENSTUDIO_LINUX_ASIO_SDK}")
        # Synthetic fixture and checks are excluded from the app and normal builds.
        add_library(openstudio_asio_fixture MODULE EXCLUDE_FROM_ALL
            tools/LinuxAsioFactory.cpp tools/LinuxAsioTestDriver.cpp)
        target_include_directories(openstudio_asio_fixture SYSTEM PRIVATE "${OPENSTUDIO_LINUX_ASIO_SDK}")
        target_link_libraries(openstudio_asio_fixture PRIVATE pthread)
        add_executable(openstudio_asio_checks EXCLUDE_FROM_ALL
            tools/LinuxAsioChecks.cpp Source/LinuxASIODevice.cpp)
        target_include_directories(openstudio_asio_checks PRIVATE Source)
        target_compile_definitions(openstudio_asio_checks PRIVATE
            JUCE_JACK=1 JUCE_ALSA=1 JUCE_USE_CURL=0 JUCE_MODAL_LOOPS_PERMITTED=1)
        target_link_libraries(openstudio_asio_checks PRIVATE juce::juce_audio_devices)
        add_custom_target(check_linux_asio
            COMMAND openstudio_asio_checks $<TARGET_FILE:openstudio_asio_fixture>
            DEPENDS openstudio_asio_checks openstudio_asio_fixture
            VERBATIM)
    endif()
endif()

# Non-MSVC developer builds keep the production audio callback path optimized
# with source-local options. MSVC optimizes the full Debug host above so that
# shared header COMDAT helpers cannot come from an unoptimized translation unit.
set(OPENSTUDIO_REALTIME_AUDIO_SOURCES
    Source/LinuxASIODevice.cpp
    Source/AudioEngine.cpp
    Source/RealtimeTrackExecutor.cpp
    Source/AudioRecorder.cpp
    Source/RecordingDiskWriter.cpp
    Source/PlaybackEngine.cpp
    Source/TrackProcessor.cpp
    Source/Metronome.cpp
    Source/MIDIRecorder.cpp
    Source/AutomationList.cpp
    Source/TimecodeSync.cpp
    Source/TriggerEngine.cpp
    Source/BuiltInEffects.cpp
    Source/InlineEQDryRegression.cpp
    Source/IntegerPDCRegression.cpp
    Source/PackedWaveformPeaksRegression.cpp
    Source/PeakCacheGenerationRegression.cpp
    Source/BuiltInEffects2.cpp
    Source/NAMCabPresentation.cpp
    Source/NAMPolyOctaver.cpp
    Source/OpenStudioPitchCorrector.cpp
    Source/PitchDetector.cpp
    Source/PitchMapper.cpp
    Source/TunerPitchTracker.cpp
    "${juce_SOURCE_DIR}/modules/juce_audio_basics/juce_audio_basics.cpp"
    "${juce_SOURCE_DIR}/modules/juce_audio_devices/juce_audio_devices.cpp"
    "${juce_SOURCE_DIR}/modules/juce_audio_formats/juce_audio_formats.cpp"
    "${juce_SOURCE_DIR}/modules/juce_audio_processors/juce_audio_processors.cpp"
    "${juce_SOURCE_DIR}/modules/juce_audio_utils/juce_audio_utils.cpp"
    "${juce_SOURCE_DIR}/modules/juce_dsp/juce_dsp.cpp"
)
if(NOT MSVC)
    set_property(SOURCE
        ${OPENSTUDIO_REALTIME_AUDIO_SOURCES}
        APPEND PROPERTY COMPILE_OPTIONS
        $<$<CONFIG:Debug>:-O3>
    )
endif()

# Include directories — common to all platforms
target_include_directories(OpenStudio PRIVATE
    Source
    # YSFX include paths
    "${ysfx_SOURCE_DIR}/include"
    "${ysfx_SOURCE_DIR}/sources"
    # CLAP SDK headers
    "${clap_SOURCE_DIR}/include"
)

# Keep diagnostics for vendored header-only DSP separate from first-party code.
target_include_directories(OpenStudio SYSTEM PRIVATE "${CMAKE_SOURCE_DIR}/thirdparty")

# ONNX Runtime include (optional)
if(HAS_ONNXRUNTIME)
    target_include_directories(OpenStudio PRIVATE "${ONNXRUNTIME_ROOT}/include")
endif()

# ARA SDK include (optional)
if(HAS_ARA)
    target_include_directories(OpenStudio PRIVATE
        "${ARA_SDK_ROOT}"
        "${ARA_SDK_ROOT}/ARA_Library"
    )
    target_compile_definitions(OpenStudio PRIVATE JUCE_PLUGINHOST_ARA=1)
endif()

# Platform-specific include directories
if(WIN32 AND OPENSTUDIO_HAS_ASIO_SDK)
    target_include_directories(OpenStudio PRIVATE
        # ASIO SDK include paths (Windows only)
        "${JUCE_ASIOSDK_PATH}/common"
        "${JUCE_ASIOSDK_PATH}/host"
        "${JUCE_ASIOSDK_PATH}/host/pc"
    )
endif()

# Link against JUCE modules (common to all platforms)
target_link_libraries(OpenStudio PRIVATE
    juce::juce_core
    juce::juce_data_structures
    juce::juce_events
    juce::juce_graphics
    juce::juce_gui_basics
    juce::juce_gui_extra
    juce::juce_audio_basics
    juce::juce_audio_devices
    juce::juce_audio_formats
    juce::juce_audio_processors
    juce::juce_audio_utils
    juce::juce_dsp
    juce::juce_cryptography
    juce::juce_osc
    ysfx
    lua_static
    openstudio_namcore
)
if(WIN32)
    # AudioEngine registers ASIO callback threads with the Windows Multimedia
    # Class Scheduler Service's "Pro Audio" task.
    # cfgmgr32 watches the selected MIDI device for same-name USB reconnects.
    target_link_libraries(OpenStudio PRIVATE avrt windowsapp cfgmgr32)
endif()

# ONNX Runtime link (optional)
if(HAS_ONNXRUNTIME)
    target_link_directories(OpenStudio PRIVATE "${ONNXRUNTIME_ROOT}/lib")
    target_link_libraries(OpenStudio PRIVATE onnxruntime)
    target_compile_definitions(OpenStudio PRIVATE OPENSTUDIO_HAS_ONNXRUNTIME=1)
endif()

# ==============================================================================
# Platform-specific compile definitions
# ==============================================================================

# Common updater/release URL defaults (override at configure time for production)
add_library(openstudio_update_crypto STATIC
    thirdparty/monocypher/monocypher.c
    thirdparty/monocypher/monocypher-ed25519.c)
set_target_properties(openstudio_update_crypto PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_include_directories(openstudio_update_crypto PUBLIC thirdparty/monocypher)
target_link_libraries(OpenStudio PRIVATE openstudio_update_crypto)
set(OPENSTUDIO_UPDATE_MANIFEST_URL_VALUE "https://openstudio.org.in/releases/stable/latest.json" CACHE STRING "Updater manifest URL compiled into OpenStudio")
set(OPENSTUDIO_RELEASES_PAGE_URL_VALUE "https://openstudio.org.in/download" CACHE STRING "Release/download page URL compiled into OpenStudio")
set(OPENSTUDIO_UPDATE_CHANNEL_VALUE "stable" CACHE STRING "Updater channel compiled into OpenStudio")
target_compile_definitions(OpenStudio PRIVATE
    OPENSTUDIO_INSTALLER_VERSION="${PROJECT_VERSION}"
    OPENSTUDIO_INSTALLER_CHANNEL="${OPENSTUDIO_UPDATE_CHANNEL_VALUE}")
if(APPLE OR CMAKE_SYSTEM_NAME STREQUAL "Linux")
    # Independent helper stays alive after the DAW and its AppImage mount exit.
    juce_add_console_app(OpenStudioUpdateInstaller PRODUCT_NAME "OpenStudio Update Installer")
    target_sources(OpenStudioUpdateInstaller PRIVATE
        Source/UpdateInstallerMain.cpp Source/UpdateInstaller.cpp Source/UpdateManifest.cpp)
    target_link_libraries(OpenStudioUpdateInstaller PRIVATE
        juce::juce_core juce::juce_cryptography openstudio_update_crypto)
    target_compile_definitions(OpenStudioUpdateInstaller PRIVATE
        JUCE_USE_CURL=0 JUCE_WEB_BROWSER=0
        OPENSTUDIO_INSTALLER_VERSION="${PROJECT_VERSION}"
        OPENSTUDIO_INSTALLER_CHANNEL="${OPENSTUDIO_UPDATE_CHANNEL_VALUE}")
    target_compile_features(OpenStudioUpdateInstaller PRIVATE cxx_std_17)
    target_compile_options(OpenStudioUpdateInstaller PRIVATE -Wall -Wextra -Wpedantic)
    add_dependencies(OpenStudio OpenStudioUpdateInstaller)
    if(APPLE)
        set(updater_helper_destination "$<TARGET_BUNDLE_CONTENT_DIR:OpenStudio>/Helpers")
    else()
        set(updater_helper_destination "$<TARGET_FILE_DIR:OpenStudio>")
    endif()
    add_custom_command(TARGET OpenStudio POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E make_directory "${updater_helper_destination}"
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
            "$<TARGET_FILE:OpenStudioUpdateInstaller>" "${updater_helper_destination}/OpenStudioUpdateInstaller")
endif()

if(WIN32)
    set(_OPENSTUDIO_DEFAULT_APPCAST_URL "https://openstudio.org.in/appcast/windows-stable.xml")
elseif(APPLE)
    set(_OPENSTUDIO_DEFAULT_APPCAST_URL "https://openstudio.org.in/appcast/macos-stable.xml")
else()
    set(_OPENSTUDIO_DEFAULT_APPCAST_URL "https://openstudio.org.in/appcast/linux-stable.xml")
endif()

set(OPENSTUDIO_UPDATE_APPCAST_URL_VALUE "${_OPENSTUDIO_DEFAULT_APPCAST_URL}" CACHE STRING "Updater appcast URL compiled into OpenStudio")
set(OPENSTUDIO_AI_RUNTIME_MANIFEST_URL_VALUE "https://openstudio.org.in/releases/ai-runtime/stable/latest.json" CACHE STRING "AI runtime manifest URL compiled into OpenStudio")
set(OPENSTUDIO_TONE3000_CLIENT_ID_VALUE "" CACHE STRING "TONE3000 publishable OAuth client_id compiled into OpenStudio")

# Common definitions (all platforms)
target_compile_definitions(OpenStudio PRIVATE
    # Enable plugin hosting: VST3 + LV2
    JUCE_PLUGINHOST_VST3=1
    JUCE_PLUGINHOST_LV2=1
    JUCE_PLUGINHOST_VST=0
    # Required for JSFX gfx_showmenu() synchronous popup menus
    JUCE_MODAL_LOOPS_PERMITTED=1
    # Route Debug assertions through Logger so native regression observers and
    # narrowly scoped injected-I/O diagnostics see the actual JUCE failures.
    $<$<CONFIG:Debug>:JUCE_LOG_ASSERTIONS=1>
    OPENSTUDIO_UPDATE_MANIFEST_URL="${OPENSTUDIO_UPDATE_MANIFEST_URL_VALUE}"
    OPENSTUDIO_UPDATE_APPCAST_URL="${OPENSTUDIO_UPDATE_APPCAST_URL_VALUE}"
    OPENSTUDIO_RELEASES_PAGE_URL="${OPENSTUDIO_RELEASES_PAGE_URL_VALUE}"
    OPENSTUDIO_UPDATE_CHANNEL="${OPENSTUDIO_UPDATE_CHANNEL_VALUE}"
    OPENSTUDIO_AI_RUNTIME_MANIFEST_URL="${OPENSTUDIO_AI_RUNTIME_MANIFEST_URL_VALUE}"
    OPENSTUDIO_TONE3000_CLIENT_ID="${OPENSTUDIO_TONE3000_CLIENT_ID_VALUE}"
    OPENSTUDIO_ENABLE_EXTERNAL_PYTHON_AI_FALLBACK=$<IF:$<BOOL:${OPENSTUDIO_ENABLE_EXTERNAL_PYTHON_AI_FALLBACK}>,1,0>
)

if(WIN32)
    # Windows: WebView2, ASIO, WASAPI, DirectSound
    target_compile_definitions(OpenStudio PRIVATE
        JUCE_WEB_BROWSER=1
        JUCE_USE_WIN_WEBVIEW2=1
        JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1
        JUCE_ASIO=$<IF:$<BOOL:${OPENSTUDIO_HAS_ASIO_SDK}>,1,0>
        JUCE_WASAPI=1
        JUCE_DIRECTSOUND=1
        JUCE_PLUGINHOST_AU=0
    )
elseif(APPLE)
    # macOS: WebKit browser, CoreAudio
    target_compile_definitions(OpenStudio PRIVATE
        JUCE_WEB_BROWSER=1
        JUCE_USE_WIN_WEBVIEW2=0
        JUCE_ASIO=0
        JUCE_WASAPI=0
        JUCE_DIRECTSOUND=0
        JUCE_PLUGINHOST_AU=0
    )
elseif(UNIX)
    # Linux: WebKit/GTK browser, ALSA, JACK
    target_compile_definitions(OpenStudio PRIVATE
        JUCE_WEB_BROWSER=1
        JUCE_USE_WIN_WEBVIEW2=0
        JUCE_ASIO=0
        JUCE_WASAPI=0
        JUCE_DIRECTSOUND=0
        JUCE_PLUGINHOST_AU=0
        JUCE_ALSA=1
        JUCE_JACK=1
        JUCE_USE_MP3AUDIOFORMAT=1
    )
endif()

# ==============================================================================
# Windows-only: WebView2 SDK
# ==============================================================================
if(WIN32)
    FetchContent_Declare(
        webview2
        URL "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.1901.177"
        URL_HASH SHA256=464360d5eedcae0e95b0a3fe13c74b496bc9b542980ff8ecebd9ff7ea37ca39e
    )
    FetchContent_MakeAvailable(webview2)

    target_include_directories(OpenStudio PRIVATE
        "${webview2_SOURCE_DIR}/build/native/include"
    )

    if(MSVC)
        target_link_libraries(OpenStudio PRIVATE
            "${webview2_SOURCE_DIR}/build/native/x64/WebView2LoaderStatic.lib"
            dbghelp
            dwmapi
            crypt32
        )
    endif()
endif()

# ==============================================================================
# macOS-only: Link system frameworks
# ==============================================================================
if(APPLE)
    set_target_properties(OpenStudio PROPERTIES OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED YES)
    set_source_files_properties(Source/VoiceReferenceProtection.cpp PROPERTIES LANGUAGE OBJCXX)
    target_sources(OpenStudio PRIVATE Source/MicrophoneAccess.mm)
    find_library(AVFOUNDATION_FRAMEWORK AVFoundation REQUIRED)
    find_library(SECURITY_FRAMEWORK Security REQUIRED)
    find_library(LOCAL_AUTHENTICATION_FRAMEWORK LocalAuthentication REQUIRED)
    find_library(WEBKIT_FRAMEWORK WebKit)
    find_library(COREAUDIO_FRAMEWORK CoreAudio)
    find_library(COREMIDI_FRAMEWORK CoreMIDI)
    find_library(ACCELERATE_FRAMEWORK Accelerate)
    target_link_libraries(OpenStudio PRIVATE
        ${AVFOUNDATION_FRAMEWORK}
        ${SECURITY_FRAMEWORK}
        ${LOCAL_AUTHENTICATION_FRAMEWORK}
        ${WEBKIT_FRAMEWORK}
        ${COREAUDIO_FRAMEWORK}
        ${COREMIDI_FRAMEWORK}
        ${ACCELERATE_FRAMEWORK}
    )
endif()

# ==============================================================================
# Linux-only: Link system libraries
# ==============================================================================
if(UNIX AND NOT APPLE)
    find_package(PkgConfig REQUIRED)
    find_package(CURL REQUIRED)
    pkg_check_modules(ALSA REQUIRED alsa)
    pkg_check_modules(JACK REQUIRED jack)
    # Native Linux packages declare this same maintained runtime stack. Do not
    # silently configure an application whose embedded interface cannot load.
    pkg_check_modules(WEBKIT REQUIRED webkit2gtk-4.1>=2.40)
    pkg_check_modules(GTK REQUIRED gtk+-3.0)
    target_link_libraries(OpenStudio PRIVATE ${CMAKE_DL_LIBS} rt)
    if(ALSA_FOUND)
        target_link_libraries(OpenStudio PRIVATE ${ALSA_LIBRARIES})
        target_include_directories(OpenStudio PRIVATE ${ALSA_INCLUDE_DIRS})
    endif()
    if(JACK_FOUND)
        target_link_libraries(OpenStudio PRIVATE ${JACK_LIBRARIES})
        target_include_directories(OpenStudio PRIVATE ${JACK_INCLUDE_DIRS})
    endif()
    if(WEBKIT_FOUND)
        target_link_libraries(OpenStudio PRIVATE ${WEBKIT_LIBRARIES})
        target_include_directories(OpenStudio PRIVATE ${WEBKIT_INCLUDE_DIRS})
    endif()
    if(GTK_FOUND)
        target_link_libraries(OpenStudio PRIVATE ${GTK_LIBRARIES})
        target_include_directories(OpenStudio PRIVATE ${GTK_INCLUDE_DIRS})
    endif()
    target_link_libraries(OpenStudio PRIVATE CURL::libcurl)
endif()

# Generate the JuceHeader.h
juce_generate_juce_header(OpenStudio)

# Standard strict warnings
if(MSVC)
    target_compile_options(OpenStudio PRIVATE /W4 /FS)
else()
    target_compile_options(OpenStudio PRIVATE -Wall -Wextra)
endif()

# On Linux, set RPATH to $ORIGIN so the binary finds libonnxruntime.so etc. next to it
if(UNIX AND NOT APPLE)
    set_target_properties(OpenStudio PROPERTIES
        INSTALL_RPATH "$ORIGIN"
        BUILD_WITH_INSTALL_RPATH TRUE
    )
endif()

# ==============================================================================
# Post-build copy steps
# ==============================================================================

# Copy bundled FFmpeg to build output (Windows only — .exe)
if(APPLE)
    set(OPENSTUDIO_RUNTIME_ASSET_ROOT "$<TARGET_BUNDLE_CONTENT_DIR:OpenStudio>/Resources")
else()
    set(OPENSTUDIO_RUNTIME_ASSET_ROOT "$<TARGET_FILE_DIR:OpenStudio>")
endif()

function(openstudio_copy_runtime_file source destination_relative_path copy_comment)
    if(EXISTS "${source}")
        get_filename_component(destination_directory "${destination_relative_path}" DIRECTORY)
        set(runtime_destination_directory "${OPENSTUDIO_RUNTIME_ASSET_ROOT}")
        if(NOT destination_directory STREQUAL "")
            set(runtime_destination_directory
                "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/${destination_directory}")
        endif()
        add_custom_command(TARGET OpenStudio POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E make_directory
                "${runtime_destination_directory}"
            COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "${source}"
                "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/${destination_relative_path}"
            COMMENT "${copy_comment}"
        )
    endif()
endfunction()

function(openstudio_copy_runtime_directory source destination_relative_path copy_comment)
    if(EXISTS "${source}")
        add_custom_command(TARGET OpenStudio POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E make_directory
                "${OPENSTUDIO_RUNTIME_ASSET_ROOT}"
            COMMAND ${CMAKE_COMMAND} -E remove_directory
                "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/${destination_relative_path}"
            COMMAND ${CMAKE_COMMAND} -E copy_directory
                "${source}"
                "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/${destination_relative_path}"
            COMMENT "${copy_comment}"
        )
    endif()
endfunction()

function(openstudio_remove_runtime_path destination_relative_path remove_comment)
    add_custom_command(TARGET OpenStudio POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E remove_directory
            "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/${destination_relative_path}"
        COMMENT "${remove_comment}"
    )
endfunction()

function(openstudio_remove_runtime_file destination_relative_path remove_comment)
    add_custom_command(TARGET OpenStudio POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E rm -f
            "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/${destination_relative_path}"
        COMMENT "${remove_comment}"
    )
endfunction()

# Verify text notices after normalizing line endings so the same pinned source
# is accepted on Windows, macOS, and Linux checkouts. The original upstream
# file is still copied byte-for-byte into the runtime bundle.
function(openstudio_require_and_copy_notice source expected_normalized_sha256 destination_relative_path description)
    if(NOT EXISTS "${source}")
        message(FATAL_ERROR "Required ${description} is missing: ${source}")
    endif()

    file(READ "${source}" notice_contents)
    string(REPLACE "\r\n" "\n" notice_contents "${notice_contents}")
    string(REPLACE "\r" "\n" notice_contents "${notice_contents}")
    string(SHA256 notice_actual_sha256 "${notice_contents}")
    if(NOT "${notice_actual_sha256}" STREQUAL "${expected_normalized_sha256}")
        message(FATAL_ERROR
            "${description} checksum mismatch. Expected ${expected_normalized_sha256}, "
            "received ${notice_actual_sha256}.")
    endif()

    openstudio_copy_runtime_file(
        "${source}"
        "${destination_relative_path}"
        "Copying ${description} to output directory"
    )
endfunction()

# Give bundle validation a display-server-independent version source. Launching
# the JUCE GUI binary just to query its version can initialise a platform GUI
# backend on headless Linux runners, so the release contract uses this manifest
# generated from the exact CMake version compiled into the target.
set(OPENSTUDIO_VERSION_MANIFEST
    "${CMAKE_CURRENT_BINARY_DIR}/OpenStudio.version")
file(WRITE "${OPENSTUDIO_VERSION_MANIFEST}" "${OPENSTUDIO_APP_VERSION}\n")
if(OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS)
    set(OPENSTUDIO_CALLBACK_DIAGNOSTICS_JSON true)
else()
    set(OPENSTUDIO_CALLBACK_DIAGNOSTICS_JSON false)
endif()
set(OPENSTUDIO_BUILD_POLICY "${CMAKE_CURRENT_BINARY_DIR}/OpenStudio.build-policy.json")
file(WRITE "${OPENSTUDIO_BUILD_POLICY}"
    "{\"version\":\"${OPENSTUDIO_APP_VERSION}\",\"callbackDiagnostics\":${OPENSTUDIO_CALLBACK_DIAGNOSTICS_JSON},\"araDiagnostics\":${OPENSTUDIO_CALLBACK_DIAGNOSTICS_JSON},\"hangMonitoring\":${OPENSTUDIO_CALLBACK_DIAGNOSTICS_JSON}}\n")
openstudio_copy_runtime_file("${OPENSTUDIO_BUILD_POLICY}" "OpenStudio.build-policy.json"
    "Copying callback instrumentation build policy")
openstudio_copy_runtime_file(
    "${OPENSTUDIO_VERSION_MANIFEST}"
    "OpenStudio.version"
    "Copying OpenStudio version manifest to output directory"
)

# Ship the application license and third-party notices with every binary
openstudio_copy_runtime_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/monocypher/LICENCE.md"
    "licenses/Monocypher-LICENCE.md"
    "Copying Monocypher license to output directory"
)
# bundle. On macOS these land in Contents/Resources; on Windows and Linux they
# sit beside the executable and are consequently included by the packagers.
openstudio_copy_runtime_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/LICENSE"
    "LICENSE"
    "Copying OpenStudio license to output directory"
)
openstudio_copy_runtime_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/THIRD_PARTY_LICENSES.md"
    "THIRD_PARTY_LICENSES.md"
    "Copying third-party notices to output directory"
)
openstudio_copy_runtime_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/frontend/THIRD_PARTY_NOTICES.txt"
    "licenses/Frontend-THIRD_PARTY_NOTICES.txt"
    "Copying frontend dependency notices to output directory"
)

openstudio_require_and_copy_notice(
    "${ysfx_SOURCE_DIR}/LICENSE"
    "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"
    "licenses/YSFX-LICENSE.txt"
    "YSFX Apache-2.0 license"
)
openstudio_require_and_copy_notice(
    "${ysfx_SOURCE_DIR}/thirdparty/WDL/LICENSE.txt"
    "aeb30b800c5b402a52e4a8960601bc56a74bed26ff6356f459f88d902998f4f4"
    "licenses/WDL-LICENSE.txt"
    "WDL zlib-style license"
)
openstudio_require_and_copy_notice(
    "${ysfx_SOURCE_DIR}/thirdparty/dr_libs/LICENSE"
    "dd1c647e6f767f8ff4b2dfae0fed314726600a01e0cf1ef556afddd5fa96ff15"
    "licenses/dr_libs-LICENSE.txt"
    "dr_libs dual license"
)
openstudio_require_and_copy_notice(
    "${ysfx_SOURCE_DIR}/thirdparty/stb/LICENSE"
    "bebfe904b14301657e4e5d655c811d51fd31b97c455b9cc2d8600d6bac6cff63"
    "licenses/stb-LICENSE.txt"
    "stb dual license"
)
openstudio_require_and_copy_notice(
    "${clap_SOURCE_DIR}/LICENSE"
    "ced49f9ef950277afdb56199369ea6e8165ebfdbfbb37ebfe1827e0de892088d"
    "licenses/CLAP-LICENSE.txt"
    "CLAP SDK MIT license"
)
openstudio_require_and_copy_notice(
    "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/signalsmith/LICENSE.txt"
    "7154ecf162d91232235c9ba4619d95b30c7f1f904a39e0f22eaf914e208cb69b"
    "licenses/Signalsmith-Stretch-LICENSE.txt"
    "Signalsmith Stretch MIT license"
)
openstudio_require_and_copy_notice(
    "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/signalsmith/signalsmith-linear/LICENSE.txt"
    "072b5e9eb5b22880bdf6256324654cf3ce53dba828edb911921121e1be09d9c3"
    "licenses/Signalsmith-Linear-LICENSE.txt"
    "Signalsmith Linear MIT license"
)
openstudio_require_and_copy_notice(
    "${ARA_SDK_ROOT}/NOTICE.txt"
    "c2cb0f6d2e7142c4eaa437c658e2fef1aa6d304b9eb75e5de8a9be09f317cdd3"
    "licenses/ARA-NOTICE.txt"
    "ARA SDK notice"
)
openstudio_require_and_copy_notice(
    "${ARA_SDK_ROOT}/ARA_API/LICENSE.txt"
    "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4"
    "licenses/ARA-API-LICENSE.txt"
    "ARA API Apache-2.0 license"
)
openstudio_require_and_copy_notice(
    "${ARA_SDK_ROOT}/ARA_Library/LICENSE.txt"
    "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4"
    "licenses/ARA-Library-LICENSE.txt"
    "ARA Library Apache-2.0 license"
)

# These files are pinned to Spotify Basic Pitch v0.4.0. Verify their contents
# before packaging so an HTTP/API error page can never be shipped as a notice.
set(OPENSTUDIO_BASIC_PITCH_LICENSE
    "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/basic-pitch/LICENSE")
set(OPENSTUDIO_BASIC_PITCH_NOTICE
    "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/basic-pitch/NOTICE")
set(OPENSTUDIO_BASIC_PITCH_LICENSE_SHA256
    "929c910bae2152fa87199a5d0660e09263419b7eee6d4b301d05ee2aaf211c37")
set(OPENSTUDIO_BASIC_PITCH_NOTICE_SHA256
    "b810e55c0e3b520fabb45fc2ccc74880187bf84e309971968541cc812dcde905")
foreach(basic_pitch_legal_file IN ITEMS LICENSE NOTICE)
    set(basic_pitch_legal_path "${OPENSTUDIO_BASIC_PITCH_${basic_pitch_legal_file}}")
    if(NOT EXISTS "${basic_pitch_legal_path}")
        message(FATAL_ERROR "Required Basic Pitch ${basic_pitch_legal_file} is missing: ${basic_pitch_legal_path}")
    endif()
    file(SHA256 "${basic_pitch_legal_path}" basic_pitch_legal_actual_sha256)
    if(NOT "${basic_pitch_legal_actual_sha256}" STREQUAL
           "${OPENSTUDIO_BASIC_PITCH_${basic_pitch_legal_file}_SHA256}")
        message(FATAL_ERROR
            "Basic Pitch ${basic_pitch_legal_file} checksum mismatch. Refusing to package an unverified legal file.")
    endif()
endforeach()
openstudio_copy_runtime_file(
    "${OPENSTUDIO_BASIC_PITCH_LICENSE}"
    "licenses/BasicPitch-LICENSE.txt"
    "Copying Basic Pitch license to output directory"
)
openstudio_copy_runtime_file(
    "${OPENSTUDIO_BASIC_PITCH_NOTICE}"
    "licenses/BasicPitch-NOTICE.txt"
    "Copying Basic Pitch notice to output directory"
)
openstudio_copy_runtime_file(
    "${neural_amp_modeler_core_SOURCE_DIR}/LICENSE"
    "licenses/NeuralAmpModelerCore-LICENSE.txt"
    "Copying NeuralAmpModelerCore license to output directory"
)
foreach(eigen_notice IN ITEMS COPYING.MPL2 COPYING.BSD COPYING.APACHE COPYING.MINPACK COPYING.README)
    openstudio_copy_runtime_file(
        "${neural_amp_modeler_core_SOURCE_DIR}/Dependencies/eigen/${eigen_notice}"
        "licenses/Eigen-${eigen_notice}.txt"
        "Copying Eigen ${eigen_notice} notice to output directory"
    )
endforeach()

if(WIN32)
    set(OPENSTUDIO_FFMPEG_RUNTIME_DIR
        "${CMAKE_CURRENT_SOURCE_DIR}/tools/ffmpeg-runtime")
    set(OPENSTUDIO_FFMPEG_RUNTIME_LOCK
        "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/ffmpeg/runtime-lock.json")
    set(ffmpeg_development_runtime OFF)
    file(READ "${OPENSTUDIO_FFMPEG_RUNTIME_LOCK}" ffmpeg_published_lock_json)
    string(JSON ffmpeg_published_version GET "${ffmpeg_published_lock_json}" runtimeVersion)
    if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/ffmpeg/development-runtime-lock.json" AND
       EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tools/ffmpeg-runtime-development/runtime-manifest.json")
        file(READ "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/ffmpeg/development-runtime-lock.json" ffmpeg_candidate_lock_json)
        string(JSON ffmpeg_candidate_version GET "${ffmpeg_candidate_lock_json}" runtimeVersion)
        # Once promoted, the published asset is authoritative even if an old
        # local candidate installation remains for evidence/reproduction.
        if(NOT ffmpeg_candidate_version STREQUAL ffmpeg_published_version)
            set(OPENSTUDIO_FFMPEG_RUNTIME_DIR "${CMAKE_CURRENT_SOURCE_DIR}/tools/ffmpeg-runtime-development")
            set(OPENSTUDIO_FFMPEG_RUNTIME_LOCK "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/ffmpeg/development-runtime-lock.json")
            set(ffmpeg_development_runtime ON)
        endif()
    endif()
    set(OPENSTUDIO_FFMPEG_RUNTIME_MANIFEST
        "${OPENSTUDIO_FFMPEG_RUNTIME_DIR}/runtime-manifest.json")
    set(OPENSTUDIO_FFMPEG_SOURCE_LOCK
        "${OPENSTUDIO_FFMPEG_RUNTIME_DIR}/source-lock.json")
    # Revalidate pins and files on a direct `cmake --build`, not only build.py.
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
        "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/ffmpeg/runtime-lock.json"
        "${OPENSTUDIO_FFMPEG_RUNTIME_LOCK}"
        "${OPENSTUDIO_FFMPEG_RUNTIME_MANIFEST}"
        "${OPENSTUDIO_FFMPEG_SOURCE_LOCK}")

    if(NOT EXISTS "${OPENSTUDIO_FFMPEG_RUNTIME_LOCK}" OR
       NOT EXISTS "${OPENSTUDIO_FFMPEG_RUNTIME_MANIFEST}" OR
       NOT EXISTS "${OPENSTUDIO_FFMPEG_SOURCE_LOCK}")
        message(FATAL_ERROR
            "The pinned Windows FFmpeg runtime is missing or incomplete. Run: "
            "powershell -ExecutionPolicy Bypass -File tools/setup-ffmpeg.ps1")
    endif()

    file(READ "${OPENSTUDIO_FFMPEG_RUNTIME_LOCK}" ffmpeg_runtime_lock_json)
    file(READ "${OPENSTUDIO_FFMPEG_RUNTIME_MANIFEST}" ffmpeg_runtime_manifest_json)
    if(ffmpeg_development_runtime)
        string(JSON ffmpeg_runtime_status GET "${ffmpeg_runtime_lock_json}" status)
        if(NOT ffmpeg_runtime_status STREQUAL "development")
            message(FATAL_ERROR "The local FFmpeg candidate is not marked as development.")
        endif()
    endif()
    string(JSON ffmpeg_has_probe ERROR_VARIABLE ffmpeg_probe_error GET "${ffmpeg_runtime_manifest_json}" capabilities ffprobe)
    string(JSON ffmpeg_has_h264 ERROR_VARIABLE ffmpeg_h264_error GET "${ffmpeg_runtime_manifest_json}" capabilities h264MediaFoundation)
    set(ffmpeg_has_video_runtime OFF)
    if(NOT ffmpeg_probe_error AND NOT ffmpeg_h264_error AND ffmpeg_has_probe AND ffmpeg_has_h264)
        set(ffmpeg_has_video_runtime ON)
    endif()
    add_custom_command(TARGET OpenStudio PRE_BUILD
        COMMAND ${CMAKE_COMMAND} -DCONFIG=$<CONFIG> -DDEVELOPMENT_RUNTIME=${ffmpeg_development_runtime}
            -DHAS_VIDEO_RUNTIME=${ffmpeg_has_video_runtime} -P "${CMAKE_CURRENT_SOURCE_DIR}/tools/check-video-runtime-build.cmake"
        COMMENT "Checking video runtime release eligibility" VERBATIM)
    string(JSON ffmpeg_expected_manifest_sha256 GET
        "${ffmpeg_runtime_lock_json}" runtimeManifestSha256)
    string(JSON ffmpeg_expected_source_lock_sha256 GET
        "${ffmpeg_runtime_lock_json}" sourceLockSha256)
    file(SHA256 "${OPENSTUDIO_FFMPEG_RUNTIME_MANIFEST}" ffmpeg_actual_manifest_sha256)
    file(SHA256 "${OPENSTUDIO_FFMPEG_SOURCE_LOCK}" ffmpeg_actual_source_lock_sha256)
    if(NOT "${ffmpeg_actual_manifest_sha256}" STREQUAL
           "${ffmpeg_expected_manifest_sha256}" OR
       NOT "${ffmpeg_actual_source_lock_sha256}" STREQUAL
           "${ffmpeg_expected_source_lock_sha256}")
        message(FATAL_ERROR
            "The Windows FFmpeg manifest/source lock does not match the repository pin. Run tools/setup-ffmpeg.ps1 again.")
    endif()

    string(JSON ffmpeg_runtime_version GET "${ffmpeg_runtime_manifest_json}" runtimeVersion)
    string(JSON ffmpeg_expected_runtime_version GET "${ffmpeg_runtime_lock_json}" runtimeVersion)
    string(JSON ffmpeg_runtime_license GET "${ffmpeg_runtime_manifest_json}" license)
    string(JSON ffmpeg_gpl_enabled GET "${ffmpeg_runtime_manifest_json}" gplComponentsEnabled)
    string(JSON ffmpeg_nonfree_enabled GET "${ffmpeg_runtime_manifest_json}" nonFreeComponentsEnabled)
    if(NOT "${ffmpeg_runtime_version}" STREQUAL "${ffmpeg_expected_runtime_version}" OR
       NOT "${ffmpeg_runtime_license}" STREQUAL "LGPL-2.1-or-later" OR
       ffmpeg_gpl_enabled OR ffmpeg_nonfree_enabled)
        message(FATAL_ERROR
            "The Windows FFmpeg runtime identity or license configuration is not approved for packaging.")
    endif()

    string(JSON ffmpeg_file_count LENGTH "${ffmpeg_runtime_manifest_json}" files)
    math(EXPR ffmpeg_file_last "${ffmpeg_file_count} - 1")
    foreach(ffmpeg_file_index RANGE 0 ${ffmpeg_file_last})
        string(JSON ffmpeg_relative_path GET
            "${ffmpeg_runtime_manifest_json}" files ${ffmpeg_file_index} path)
        string(JSON ffmpeg_expected_sha256 GET
            "${ffmpeg_runtime_manifest_json}" files ${ffmpeg_file_index} sha256)
        set(ffmpeg_source_path
            "${OPENSTUDIO_FFMPEG_RUNTIME_DIR}/${ffmpeg_relative_path}")
        set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${ffmpeg_source_path}")
        if(NOT EXISTS "${ffmpeg_source_path}")
            message(FATAL_ERROR
                "Pinned Windows FFmpeg runtime file is missing: ${ffmpeg_relative_path}")
        endif()
        file(SHA256 "${ffmpeg_source_path}" ffmpeg_actual_sha256)
        if(NOT "${ffmpeg_actual_sha256}" STREQUAL "${ffmpeg_expected_sha256}")
            message(FATAL_ERROR
                "Pinned Windows FFmpeg runtime checksum mismatch: ${ffmpeg_relative_path}")
        endif()
        openstudio_copy_runtime_file(
            "${ffmpeg_source_path}"
            "${ffmpeg_relative_path}"
            "Copying FFmpeg runtime file ${ffmpeg_relative_path}"
        )
    endforeach()

    openstudio_copy_runtime_file(
        "${OPENSTUDIO_FFMPEG_RUNTIME_LOCK}"
        "licenses/FFmpeg-PROVENANCE.json"
        "Copying FFmpeg release provenance to output directory"
    )
    openstudio_copy_runtime_file(
        "${OPENSTUDIO_FFMPEG_RUNTIME_MANIFEST}"
        "licenses/FFmpeg-RUNTIME-MANIFEST.json"
        "Copying FFmpeg runtime manifest to output directory"
    )
    openstudio_copy_runtime_file(
        "${OPENSTUDIO_FFMPEG_SOURCE_LOCK}"
        "licenses/FFmpeg-SOURCE-LOCK.json"
        "Copying FFmpeg source lock to output directory"
    )

    set(OPENSTUDIO_WINDOWS_PREREQS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/thirdparty/windows-prereqs")
    if(EXISTS "${OPENSTUDIO_WINDOWS_PREREQS_DIR}")
        openstudio_copy_runtime_directory(
            "${OPENSTUDIO_WINDOWS_PREREQS_DIR}"
            "prereqs/windows"
            "Copying Windows prerequisite installers to output directory"
        )
    else()
        message(WARNING "thirdparty/windows-prereqs not found. Run: powershell -ExecutionPolicy Bypass -File tools/setup-windows-prereqs.ps1")
    endif()
endif()

# Copy bundled JSFX effects to build output
set(EFFECTS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/effects")
if(EXISTS "${EFFECTS_DIR}")
    openstudio_copy_runtime_directory(
        "${EFFECTS_DIR}"
        "effects"
        "Copying stock JSFX effects to output directory"
    )
endif()

# Copy bundled Lua scripts to build output
set(SCRIPTS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/scripts")
if(EXISTS "${SCRIPTS_DIR}")
    openstudio_copy_runtime_directory(
        "${SCRIPTS_DIR}"
        "scripts"
        "Copying stock Lua scripts to output directory"
    )
endif()

# Copy ONNX Runtime shared library + models to output directory
if(HAS_ONNXRUNTIME AND WIN32)
    openstudio_copy_runtime_file(
        "${ONNXRUNTIME_ROOT}/lib/onnxruntime.dll"
        "onnxruntime.dll"
        "Copying ONNX Runtime DLL to output directory"
    )
elseif(HAS_ONNXRUNTIME AND UNIX AND NOT APPLE)
    file(GLOB OPENSTUDIO_ONNXRUNTIME_LINUX_LIBS "${ONNXRUNTIME_ROOT}/lib/libonnxruntime.so*")
    foreach(OPENSTUDIO_ONNXRUNTIME_LINUX_LIB IN LISTS OPENSTUDIO_ONNXRUNTIME_LINUX_LIBS)
        get_filename_component(OPENSTUDIO_ONNXRUNTIME_LINUX_LIB_NAME "${OPENSTUDIO_ONNXRUNTIME_LINUX_LIB}" NAME)
        openstudio_copy_runtime_file(
            "${OPENSTUDIO_ONNXRUNTIME_LINUX_LIB}"
            "${OPENSTUDIO_ONNXRUNTIME_LINUX_LIB_NAME}"
            "Copying ONNX Runtime Linux shared library ${OPENSTUDIO_ONNXRUNTIME_LINUX_LIB_NAME} to output directory"
        )
    endforeach()
    if(EXISTS "${ONNXRUNTIME_ROOT}/lib/libonnxruntime.so" AND NOT EXISTS "${ONNXRUNTIME_ROOT}/lib/libonnxruntime.so.1")
        add_custom_command(TARGET OpenStudio POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "${ONNXRUNTIME_ROOT}/lib/libonnxruntime.so"
                "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/libonnxruntime.so.1"
            COMMENT "Copying ONNX Runtime Linux SONAME fallback libonnxruntime.so.1 to output directory"
        )
    endif()
endif()

if(HAS_ONNXRUNTIME)
    foreach(onnxruntime_notice IN ITEMS LICENSE ThirdPartyNotices.txt)
        set(onnxruntime_notice_path "${ONNXRUNTIME_ROOT}/${onnxruntime_notice}")
        if(NOT EXISTS "${onnxruntime_notice_path}")
            message(FATAL_ERROR
                "ONNX Runtime is enabled but ${onnxruntime_notice_path} is missing. "
                "Reinstall the pinned runtime so its redistribution notices are complete.")
        endif()
        openstudio_copy_runtime_file(
            "${onnxruntime_notice_path}"
            "licenses/ONNXRuntime-${onnxruntime_notice}"
            "Copying ONNX Runtime ${onnxruntime_notice} to output directory"
        )
    endforeach()
endif()

# Copy required core ML model(s) to output directory
set(OPENSTUDIO_MODELS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/resources/models")
set(OPENSTUDIO_BASIC_PITCH_MODEL "${OPENSTUDIO_MODELS_DIR}/basic_pitch_nmp.onnx")
set(OPENSTUDIO_BASIC_PITCH_SHA256
    "2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec")
if(NOT EXISTS "${OPENSTUDIO_BASIC_PITCH_MODEL}")
    message(FATAL_ERROR
        "The required bundled Basic Pitch model is missing: ${OPENSTUDIO_BASIC_PITCH_MODEL}")
endif()
file(SHA256 "${OPENSTUDIO_BASIC_PITCH_MODEL}" OPENSTUDIO_BASIC_PITCH_ACTUAL_SHA256)
if(NOT "${OPENSTUDIO_BASIC_PITCH_ACTUAL_SHA256}" STREQUAL "${OPENSTUDIO_BASIC_PITCH_SHA256}")
    message(FATAL_ERROR
        "Basic Pitch model checksum mismatch. Expected ${OPENSTUDIO_BASIC_PITCH_SHA256}, "
        "received ${OPENSTUDIO_BASIC_PITCH_ACTUAL_SHA256}.")
endif()
set(OPENSTUDIO_CORE_MODEL_FILES
    "basic_pitch_nmp.onnx"
    "basic_pitch_nmp.provenance.json"
)

foreach(OPENSTUDIO_CORE_MODEL_FILE IN LISTS OPENSTUDIO_CORE_MODEL_FILES)
    set(OPENSTUDIO_CORE_MODEL_PATH "${OPENSTUDIO_MODELS_DIR}/${OPENSTUDIO_CORE_MODEL_FILE}")
    if(NOT EXISTS "${OPENSTUDIO_CORE_MODEL_PATH}")
        message(FATAL_ERROR "Required core ML asset is missing: ${OPENSTUDIO_CORE_MODEL_PATH}")
    endif()
    openstudio_copy_runtime_file(
        "${OPENSTUDIO_CORE_MODEL_PATH}"
        "models/${OPENSTUDIO_CORE_MODEL_FILE}"
        "Copying core ML model ${OPENSTUDIO_CORE_MODEL_FILE} to output directory"
    )
endforeach()

# Copy stem separator Python script to output directory
set(STEM_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/tools/stem_separator.py")
set(INTERCHANGE_VENDOR "${CMAKE_CURRENT_SOURCE_DIR}/tools/interchange_vendor")
file(STRINGS "${INTERCHANGE_VENDOR}/SHA256SUMS" INTERCHANGE_HASHES)
set(INTERCHANGE_EXPECTED_PY)
foreach(ENTRY IN LISTS INTERCHANGE_HASHES)
    if(NOT ENTRY MATCHES "^([a-f0-9]+) (.+)$")
        message(FATAL_ERROR "Invalid interchange adapter checksum record")
    endif()
    set(EXPECTED_HASH "${CMAKE_MATCH_1}")
    set(VENDOR_PATH "${CMAKE_MATCH_2}")
    if(NOT EXISTS "${INTERCHANGE_VENDOR}/${VENDOR_PATH}")
        message(FATAL_ERROR "Missing pinned interchange adapter file: ${VENDOR_PATH}")
    endif()
    file(SHA256 "${INTERCHANGE_VENDOR}/${VENDOR_PATH}" ACTUAL_HASH)
    if(NOT ACTUAL_HASH STREQUAL EXPECTED_HASH)
        message(FATAL_ERROR "Pinned interchange adapter changed: ${VENDOR_PATH}")
    endif()
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${INTERCHANGE_VENDOR}/${VENDOR_PATH}")
    openstudio_copy_runtime_file("${INTERCHANGE_VENDOR}/${VENDOR_PATH}" "scripts/interchange_vendor/${VENDOR_PATH}" "Copying pinned AAF adapter")
    if(VENDOR_PATH MATCHES "[.]py$")
        list(APPEND INTERCHANGE_EXPECTED_PY "${VENDOR_PATH}")
    endif()
endforeach()
file(GLOB_RECURSE INTERCHANGE_ACTUAL_PY RELATIVE "${INTERCHANGE_VENDOR}" CONFIGURE_DEPENDS "${INTERCHANGE_VENDOR}/*.py")
list(SORT INTERCHANGE_ACTUAL_PY)
list(SORT INTERCHANGE_EXPECTED_PY)
if(NOT INTERCHANGE_ACTUAL_PY STREQUAL INTERCHANGE_EXPECTED_PY)
    message(FATAL_ERROR "Unexpected interchange adapter Python source")
endif()
openstudio_copy_runtime_file("${INTERCHANGE_VENDOR}/SHA256SUMS" "scripts/interchange_vendor/SHA256SUMS" "Copying AAF adapter integrity manifest")
openstudio_copy_runtime_file("${CMAKE_CURRENT_SOURCE_DIR}/tools/session_interchange.py" "scripts/session_interchange.py" "Copying audio AAF adapter")
foreach(HUB_MODEL_FILE hub_models.py qwen4_adapter.py qwen4-model.json yue2_adapter.py deformer_adapter.py)
    list(APPEND OPENSTUDIO_HUB_MODEL_FILES "${CMAKE_CURRENT_SOURCE_DIR}/tools/${HUB_MODEL_FILE}")
endforeach()
add_custom_command(TARGET OpenStudio POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E make_directory "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/scripts"
    COMMAND ${CMAKE_COMMAND} -E copy_if_different ${OPENSTUDIO_HUB_MODEL_FILES} "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/scripts"
    COMMENT "Copying offline Hub model runners")
set_property(TARGET OpenStudio APPEND PROPERTY LINK_DEPENDS "${OPENSTUDIO_HUB_MODEL_FILES}")
set(OPENSTUDIO_SPEECH_ASSETS
    desktop_protection.py stock_speech.py stock-speech-licenses.md
    picture_dialogue.py dialogue_alignment.py dialogue_alignment_review.py cue_translation.py translation-m2m100-MIT.txt
    voice_design.py voice-design-model.json voice-design-licenses.md voice_clone.py voice-clone-model.json
    voice-clone-requirements-windows-cpu.txt voice-clone-requirements-macos-cpu.txt
    voice-clone-requirements-linux-cpu.txt voice-clone-licenses.md voice-clone-Apache-2.0.txt
    reference_asr.py reference-asr-model.json reference-asr-MIT.txt alignment-multilingual-model.json
    indic_speech.py indic_speech_engines.py indic_speech_install.py indic-speech-models.json)
foreach(VOICE_CLONE_FILE IN LISTS OPENSTUDIO_SPEECH_ASSETS)
    openstudio_copy_runtime_file("${CMAKE_CURRENT_SOURCE_DIR}/tools/${VOICE_CLONE_FILE}" "scripts/${VOICE_CLONE_FILE}" "Copying local cloning worker/lock")
endforeach()
foreach(COLLABORATION_FILE collaboration_server.py collaboration_client.py collaboration_private.py collaboration-certificate.ps1)
    openstudio_copy_runtime_file("${CMAKE_CURRENT_SOURCE_DIR}/tools/${COLLABORATION_FILE}" "scripts/${COLLABORATION_FILE}" "Copying local collaboration prototype")
endforeach()
openstudio_copy_runtime_file("${INTERCHANGE_VENDOR}/LICENSE" "licenses/pyaaf2-LICENSE.txt" "Copying pyaaf2 MIT license")
if(EXISTS "${STEM_SCRIPT}")
    openstudio_copy_runtime_file(
        "${STEM_SCRIPT}"
        "scripts/stem_separator.py"
        "Copying stem separator script to output directory"
    )
endif()

set(STEM_INSTALLER_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/tools/install_ai_tools.py")
if(EXISTS "${STEM_INSTALLER_SCRIPT}")
    openstudio_copy_runtime_file(
        "${STEM_INSTALLER_SCRIPT}"
        "scripts/install_ai_tools.py"
        "Copying AI tools installer script to output directory"
    )
endif()

set(AI_RUNTIME_PROBE_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/tools/ai_runtime_probe.py")
if(EXISTS "${AI_RUNTIME_PROBE_SCRIPT}")
    openstudio_copy_runtime_file(
        "${AI_RUNTIME_PROBE_SCRIPT}"
        "scripts/ai_runtime_probe.py"
        "Copying AI runtime probe script to output directory"
    )
endif()

set(AI_MUSIC_GENERATION_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/tools/generate_music.py")
if(EXISTS "${AI_MUSIC_GENERATION_SCRIPT}")
    openstudio_copy_runtime_file(
        "${AI_MUSIC_GENERATION_SCRIPT}"
        "scripts/generate_music.py"
        "Copying music generation helper script to output directory"
    )
endif()

set(AI_STABLE_AUDIO_GENERATION_SCRIPT "${CMAKE_CURRENT_SOURCE_DIR}/tools/stable_audio3_generate.py")
foreach(AI_POLICY_MODULE ai_minimax_transfer ai_minimax_codec ai_model_variants ai_execution_policy ai_memory_manager ai_system_memory ai_telemetry ai_attention_policy ai_partial_offload ai_disk_store ai_group_offload ai_compilation ai_layerwise_storage ai_rocm_startup ai_compiler_profile setup_ai_compiler qualify_generation_worker ai_generation_preflight ace_music_flash ace_music_service ace_music_install ace_music_rocm stem_streaming stem_chunking stem_acceleration)
    openstudio_copy_runtime_file(
        "${CMAKE_CURRENT_SOURCE_DIR}/tools/${AI_POLICY_MODULE}.py"
        "scripts/${AI_POLICY_MODULE}.py"
        "Copying AI execution policy ${AI_POLICY_MODULE}"
    )
endforeach()
# Worker edits must reach a Debug run even when no C++ object needs rebuilding.
# POST_BUILD copies above/below also cover explicit OpenStudio target builds.
set(OPENSTUDIO_AI_WORKER_FILES)
foreach(SPEECH_ASSET IN LISTS OPENSTUDIO_SPEECH_ASSETS)
    list(APPEND OPENSTUDIO_AI_WORKER_FILES "${CMAKE_CURRENT_SOURCE_DIR}/tools/${SPEECH_ASSET}")
endforeach()
list(APPEND OPENSTUDIO_AI_WORKER_FILES "${CMAKE_CURRENT_SOURCE_DIR}/tools/ai-worker-modules.json")
openstudio_copy_runtime_file("${CMAKE_CURRENT_SOURCE_DIR}/tools/ai-worker-modules.json"
    "scripts/ai-worker-modules.json" "Copying shared AI worker dependency manifest")
list(APPEND OPENSTUDIO_AI_WORKER_FILES "${CMAKE_CURRENT_SOURCE_DIR}/tools/ai-compiler-runtime-requirements-windows.txt")
openstudio_copy_runtime_file("${CMAKE_CURRENT_SOURCE_DIR}/tools/ai-compiler-runtime-requirements-windows.txt"
    "scripts/ai-compiler-runtime-requirements-windows.txt" "Copying reviewed optional compiler requirements")
if(WIN32)
    set(OPENSTUDIO_AI_PLAN_FILES ai-runtime-install-plan-windows-cuda.json ai-runtime-install-plan-windows-directml.json ai-runtime-install-plan-windows-cpu.json)
elseif(APPLE)
    list(APPEND OPENSTUDIO_AI_WORKER_FILES "${CMAKE_CURRENT_SOURCE_DIR}/tools/diffusers_audio_runtime.py")
    openstudio_copy_runtime_file("${CMAKE_CURRENT_SOURCE_DIR}/tools/diffusers_audio_runtime.py"
        "scripts/diffusers_audio_runtime.py" "Copying macOS audio runtime installer and health probe")
elseif(UNIX AND NOT APPLE)
    set(OPENSTUDIO_AI_PLAN_FILES ai-runtime-install-plan-linux-cuda.json ai-runtime-install-plan-linux-cpu.json ai-runtime-install-plan-linux-rocm.json ai-runtime-install-plan-linux-rocm-gfx1151.json)
endif()
foreach(AI_PLAN_FILE IN LISTS OPENSTUDIO_AI_PLAN_FILES)
    list(APPEND OPENSTUDIO_AI_WORKER_FILES "${CMAKE_CURRENT_SOURCE_DIR}/tools/${AI_PLAN_FILE}")
    openstudio_copy_runtime_file(
        "${CMAKE_CURRENT_SOURCE_DIR}/tools/${AI_PLAN_FILE}" "scripts/${AI_PLAN_FILE}"
        "Copying reviewed AI backend plan ${AI_PLAN_FILE}")
endforeach()
foreach(AI_WORKER_MODULE ai_minimax_transfer ai_minimax_codec ai_model_variants ai_execution_policy ai_memory_manager ai_system_memory ai_telemetry ai_attention_policy ai_partial_offload ai_disk_store ai_group_offload ai_compilation ai_layerwise_storage ai_rocm_startup ai_compiler_profile setup_ai_compiler qualify_generation_worker
        diffusers_audio_pipeline generate_music stable_audio3_generate stem_separator stem_streaming stem_chunking stem_acceleration
        install_ai_tools ai_runtime_probe prepare_diffusers_audio ai_generation_preflight ace_music_flash ace_music_service ace_music_install ace_music_rocm)
    list(APPEND OPENSTUDIO_AI_WORKER_FILES
        "${CMAKE_CURRENT_SOURCE_DIR}/tools/${AI_WORKER_MODULE}.py")
endforeach()
# An explicit OpenStudio build skips the ALL target below. On Make/Ninja,
# worker-only edits must rerun the app's POST_BUILD copies and identity step.
set_property(TARGET OpenStudio APPEND PROPERTY LINK_DEPENDS "${OPENSTUDIO_AI_WORKER_FILES}")
add_custom_target(OpenStudioAIWorkerAssets ALL
    COMMAND ${CMAKE_COMMAND} -E make_directory "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/scripts"
    COMMAND ${CMAKE_COMMAND} -E copy_if_different ${OPENSTUDIO_AI_WORKER_FILES}
        "${OPENSTUDIO_RUNTIME_ASSET_ROOT}/scripts"
    DEPENDS OpenStudio
    COMMENT "Refreshing AI workers and their execution policy dependencies"
    VERBATIM
)
openstudio_copy_runtime_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/tools/prepare_diffusers_audio.py"
    "scripts/prepare_diffusers_audio.py"
    "Copying official Diffusers conversion launcher"
)
openstudio_copy_runtime_file(
    "${CMAKE_CURRENT_SOURCE_DIR}/tools/diffusers_audio_pipeline.py"
    "scripts/diffusers_audio_pipeline.py"
    "Copying Diffusers audio pipeline adapter"
)
if(EXISTS "${AI_STABLE_AUDIO_GENERATION_SCRIPT}")
    openstudio_copy_runtime_file(
        "${AI_STABLE_AUDIO_GENERATION_SCRIPT}"
        "scripts/stable_audio3_generate.py"
        "Copying Stable Audio 3 generation helper script to output directory"
    )
endif()

set(WINDOWS_AI_ACCELERATION_MANIFEST "${CMAKE_CURRENT_SOURCE_DIR}/tools/windows-ai-acceleration-manifest.json")
if(EXISTS "${WINDOWS_AI_ACCELERATION_MANIFEST}")
    openstudio_copy_runtime_file(
        "${WINDOWS_AI_ACCELERATION_MANIFEST}"
        "scripts/windows-ai-acceleration-manifest.json"
        "Copying Windows AI acceleration manifest to output directory"
    )
endif()

# Remove legacy bundled AI runtime artifacts from reused build directories.
openstudio_remove_runtime_path(
    "python"
    "Removing legacy bundled Python runtime from output directory"
)
openstudio_remove_runtime_file(
    "models/BS-Roformer-SW.ckpt"
    "Removing legacy bundled stem model checkpoint from output directory"
)
openstudio_remove_runtime_file(
    "models/BS-Roformer-SW.yaml"
    "Removing legacy bundled stem model manifest from output directory"
)
openstudio_remove_runtime_file(
    "models/download_checks.json"
    "Removing legacy bundled stem model download manifest from output directory"
)
openstudio_remove_runtime_file(
    "scripts/ace_step_parity_replay.py"
    "Removing ACE-Step parity replay script from output directory"
)
openstudio_remove_runtime_file(
    "scripts/compare_ace_parity_artifacts.py"
    "Removing ACE-Step parity comparison script from output directory"
)
openstudio_remove_runtime_file(
    "scripts/run_ace_step_parity_capture.ps1"
    "Removing ACE-Step parity capture helper from output directory"
)
openstudio_remove_runtime_file(
    "scripts/openstudio_ace_backend/parity_debug.py"
    "Removing ACE-Step parity backend helper from output directory"
)
openstudio_remove_runtime_file(
    "scripts/openstudio_ace_runner.py"
    "Removing legacy OpenStudio ACE split runner from output directory"
)
openstudio_remove_runtime_path(
    "scripts/openstudio_ace_backend"
    "Removing legacy OpenStudio ACE split backend from output directory"
)
set(LEGACY_EXTERNAL_ACE_RUNNER_PATH "scripts/co")
string(APPEND LEGACY_EXTERNAL_ACE_RUNNER_PATH "mfy_ace_runner.py")
openstudio_remove_runtime_file(
    "${LEGACY_EXTERNAL_ACE_RUNNER_PATH}"
    "Removing legacy external ACE runner from output directory"
)

# Copy packaged frontend assets for release/offline builds
set(FRONTEND_DIST_DIR "${CMAKE_CURRENT_SOURCE_DIR}/frontend/dist")
# Track entry creation/removal even when CMake was configured before the
# first Vite build. Each subsequent build rewrites the entry naming its chunks.
file(GLOB OPENSTUDIO_FRONTEND_ENTRY CONFIGURE_DEPENDS "${FRONTEND_DIST_DIR}/index.html")
if(OPENSTUDIO_FRONTEND_ENTRY)
    set_property(TARGET OpenStudio APPEND PROPERTY LINK_DEPENDS "${OPENSTUDIO_FRONTEND_ENTRY}")
    # Remove obsolete hashed chunks before copying; identities/maps describe this build only.
    openstudio_remove_runtime_path("webui" "Removing obsolete packaged frontend chunks")
    openstudio_copy_runtime_directory(
        "${FRONTEND_DIST_DIR}"
        "webui"
        "Copying packaged frontend to output directory"
    )
else()
    message(WARNING "frontend/dist not found. Run the frontend production build before packaging OpenStudio.")
endif()

# Prepare for BinaryData (Frontend assets)
# We will uncomment this once the frontend build is set up
# juce_add_binary_data(FrontendAssets
#     SOURCES
#         frontend/dist/index.html
#         # Add other assets here or point to a directory if JUCE supports it better now,
#         # but typically we list files or use a helper to glob.
#         # For now, placeholder.
# )
# Ensure binary data is linked (generated by juce_add_binary_data)
# target_link_libraries(OpenStudio PRIVATE OpenStudio_rc_lib)

# Build-host Python only; the DAW never reads this identity or starts Support.
find_package(Python3 3.11 REQUIRED COMPONENTS Interpreter)
add_custom_command(TARGET OpenStudio POST_BUILD
    COMMAND "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/tools/build-symbols.py" identity
        --app "$<TARGET_FILE:OpenStudio>" --version "${OPENSTUDIO_APP_VERSION}" --configuration "$<CONFIG>"
    COMMENT "Writing offline native and frontend build identity"
    VERBATIM)

# The linker signs only the Mach-O. Seal the complete development app after
# *all* resource updates, including no-link worker and web edits. Never use
# the release identity here. Production signing stays in the package script.
if(APPLE AND (CMAKE_CONFIGURATION_TYPES OR CMAKE_BUILD_TYPE STREQUAL "Debug"))
    set(OPENSTUDIO_MACOS_DEV_CODESIGN_IDENTITY "" CACHE STRING
        "Optional SHA-1 fingerprint of a local macOS development code signing certificate")
    target_link_libraries(OpenStudio PRIVATE "-framework Security")
    add_custom_target(OpenStudioDebugBundle ALL
        COMMAND "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/tools/finalize-macos-debug.py"
            --configuration "$<CONFIG>" --version "${OPENSTUDIO_APP_VERSION}"
            --app "$<TARGET_BUNDLE_DIR:OpenStudio>" --frontend "${FRONTEND_DIST_DIR}"
            "--identity=${OPENSTUDIO_MACOS_DEV_CODESIGN_IDENTITY}"
        DEPENDS OpenStudioAIWorkerAssets
        COMMENT "Verifying local macOS Debug bundle after resource updates"
        VERBATIM)
endif()
