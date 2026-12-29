cmake_minimum_required(VERSION 3.22)
project(OpenStudioPolyPitchResearch LANGUAGES CXX)

# Standalone research helper: never linked/copied into the application.
add_executable(poly-pitch-shift shift.cpp)
target_compile_features(poly-pitch-shift PRIVATE cxx_std_17)
target_include_directories(poly-pitch-shift SYSTEM PRIVATE "${CMAKE_CURRENT_LIST_DIR}/../../thirdparty/signalsmith")
if(MSVC)
    target_compile_options(poly-pitch-shift PRIVATE /W4 /WX /permissive-)
else()
    target_compile_options(poly-pitch-shift PRIVATE -Wall -Wextra -Werror)
endif()
