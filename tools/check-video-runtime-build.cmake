# A local runtime candidate is for development qualification, never a release.
if(NOT CONFIG STREQUAL "Debug")
    if(DEVELOPMENT_RUNTIME)
        message(FATAL_ERROR "This FFmpeg runtime is an unpublished development candidate. Publish and pin the tested runtime/source assets before preparing a Release build.")
    endif()
    if(NOT HAS_VIDEO_RUNTIME)
        message(FATAL_ERROR "Release requires the approved bundled FFprobe and H.264 runtime. Publish and pin the tested runtime/source assets first.")
    endif()
endif()
