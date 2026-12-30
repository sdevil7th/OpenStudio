cmake_minimum_required(VERSION 3.22.1)
project(OpenStudioRecorder LANGUAGES CXX)
find_package(oboe REQUIRED CONFIG)
add_library(studio_recorder SHARED Recorder.cpp)
target_compile_features(studio_recorder PRIVATE cxx_std_17)
# NDK weak API guards allow the API 30 no-replace rename with a minSdk of 27.
target_compile_definitions(studio_recorder PRIVATE _FILE_OFFSET_BITS=64 __ANDROID_UNAVAILABLE_SYMBOLS_ARE_WEAK__)
target_compile_options(studio_recorder PRIVATE -Wall -Wextra -Werror -Werror=unguarded-availability)
target_link_libraries(studio_recorder PRIVATE oboe::oboe)
