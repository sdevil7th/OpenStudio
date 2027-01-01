# The hosted verifier can fetch immutable source archives without Git
# credentials. Keep the existing local checkout and offline overrides usable.
option(OPENSTUDIO_YSFX_ARCHIVES "Use hash-checked source archives for YSFX" OFF)
set(_ysfx_revision "8077347ccf4115567aed81400281dca57acbb0cc")
if(OPENSTUDIO_YSFX_ARCHIVES AND NOT FETCHCONTENT_SOURCE_DIR_YSFX)
    # Exactly the gitlink at thirdparty/dr_libs, without its nested test suite.
    FetchContent_Declare(openstudio_dr_libs
        URL https://codeload.github.com/mackron/dr_libs/tar.gz/f13cbcfd06afe7287f99b1bb5982cefdf3d6a974
        URL_HASH SHA256=cc2695dbdd4902bed9bc8b7f7a0275fe53d657126f732bd28cfb2bd20cbb2701
        SOURCE_SUBDIR headers_only)
    FetchContent_MakeAvailable(openstudio_dr_libs)
    FetchContent_Declare(ysfx
        URL "https://codeload.github.com/jpcima/ysfx/tar.gz/${_ysfx_revision}"
        URL_HASH SHA256=dd59dd86af6c612436b43c06590140b4706326f67d89ff3fffa8d9dc503f7b79
        PATCH_COMMAND "${CMAKE_COMMAND}" -E copy_directory
            "${openstudio_dr_libs_SOURCE_DIR}" "<SOURCE_DIR>/thirdparty/dr_libs")
else()
    FetchContent_Declare(ysfx
        GIT_REPOSITORY https://github.com/jpcima/ysfx.git
        GIT_TAG "${_ysfx_revision}"
        GIT_SUBMODULES thirdparty/dr_libs
        GIT_SUBMODULES_RECURSE FALSE)
endif()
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
