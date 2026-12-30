cmake_minimum_required(VERSION 3.22)
project(KickfoxStudio VERSION 0.5.0 LANGUAGES C CXX)
option(KICKFOX_BUILD_DESKTOP "Build the Windows x64 Studio app and device adapters" ${WIN32})
if(KICKFOX_BUILD_DESKTOP AND (NOT WIN32 OR NOT MSVC OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8))
    message(FATAL_ERROR "Use x64 MSVC on Windows for Studio, or -DKICKFOX_BUILD_DESKTOP=OFF for the engine.")
endif()

include(FetchContent)
set(JUCE_MODULES_ONLY ON CACHE BOOL "" FORCE)
if(WIN32)
    set(juce_git_options GIT_CONFIG core.longpaths=true http.sslBackend=schannel)
endif()
FetchContent_Declare(juce
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG e929d107f59a7d14d826236bbe66fcc4ee46fdc8
    ${juce_git_options})
FetchContent_MakeAvailable(juce)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(MSVC)
    add_compile_options(/utf-8 /bigobj /MP)
endif()

# Compile JUCE's interface sources once for the engine and all its consumers.
add_library(juce_audio STATIC)
target_link_libraries(juce_audio PRIVATE juce::juce_audio_basics)
target_include_directories(juce_audio PUBLIC "${juce_SOURCE_DIR}/modules")
# Headers must see the same JUCE module and debug flags as the static library.
target_compile_definitions(juce_audio INTERFACE "$<TARGET_PROPERTY:juce_audio,COMPILE_DEFINITIONS>")
target_compile_definitions(juce_audio PRIVATE JUCE_USE_CURL=0 JUCE_WEB_BROWSER=0)
if(WIN32)
    target_compile_definitions(juce_audio PRIVATE UNICODE _UNICODE WIN32_LEAN_AND_MEAN NOMINMAX)
endif()

add_library(kickfox_engine STATIC Mixer.cpp Transport.cpp Session.cpp Capture.cpp)
target_include_directories(kickfox_engine PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")
target_compile_features(kickfox_engine PUBLIC cxx_std_17)
target_link_libraries(kickfox_engine PUBLIC juce_audio)
enable_testing()
add_executable(mixer_tests MixerTests.cpp)
target_link_libraries(mixer_tests PRIVATE kickfox_engine)
add_test(NAME mixer COMMAND mixer_tests)
add_executable(transport_tests TransportTests.cpp)
target_link_libraries(transport_tests PRIVATE kickfox_engine)
add_test(NAME transport COMMAND transport_tests)
add_executable(render_tests RenderTests.cpp)
target_link_libraries(render_tests PRIVATE kickfox_engine)
add_test(NAME render COMMAND render_tests)

if(NOT KICKFOX_BUILD_DESKTOP)
    return()
endif()

FetchContent_Declare(webview2
    DOWNLOAD_NAME webview2.zip
    URL https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3485.44/microsoft.web.webview2.1.0.3485.44.nupkg
    URL_HASH SHA256=bc09150b179246ac90189649b13be8e6b11b3ac200e817e18df106e1f3cf489e)
FetchContent_MakeAvailable(webview2)
target_link_libraries(juce_audio PRIVATE juce::juce_audio_devices)
target_compile_definitions(juce_audio PRIVATE JUCE_ASIO=1 JUCE_USE_WINRT_MIDI=0 JUCE_DIRECTSOUND=0)
add_library(desktop_audio STATIC EngineBridge.cpp Output.cpp)
target_include_directories(desktop_audio PUBLIC "${webview2_SOURCE_DIR}/build/native/include")
target_link_libraries(desktop_audio PUBLIC kickfox_engine)
target_compile_definitions(transport_tests PRIVATE KICKFOX_DEVICE_TESTS=1)
target_link_libraries(transport_tests PRIVATE desktop_audio)

find_package(Python3 3.9 REQUIRED COMPONENTS Interpreter)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS Smoke.js)
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/Smoke.js" SMOKE_JS)
configure_file(SmokeScript.h.in SmokeScript.h @ONLY)
add_executable(KickfoxEffects Effects.cpp)
set_target_properties(KickfoxEffects PROPERTIES OUTPUT_NAME "Kickfox-Effects")
target_link_libraries(KickfoxEffects PRIVATE juce::juce_audio_processors_headless juce::juce_audio_formats)
target_compile_definitions(KickfoxEffects PRIVATE JUCE_PLUGINHOST_VST3=1 JUCE_USE_CURL=0
    JUCE_WEB_BROWSER=0 JUCE_USE_FLAC=0 JUCE_USE_OGGVORBIS=0 JUCE_USE_MP3AUDIOFORMAT=0)
add_executable(KickfoxStudio WIN32 Main.cpp Studio.rc)
set_target_properties(KickfoxStudio PROPERTIES OUTPUT_NAME "Kickfox-Studio")
target_include_directories(KickfoxStudio PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
target_link_libraries(KickfoxStudio PRIVATE desktop_audio shlwapi version
    "${webview2_SOURCE_DIR}/build/native/x64/WebView2LoaderStatic.lib")

set(editor "${CMAKE_CURRENT_BINARY_DIR}/editor/Kickfox-Studio.html")
add_custom_target(studio_ui ALL
    COMMAND "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/pack_editor.py" --output "${editor}"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${editor}" "$<TARGET_FILE_DIR:KickfoxStudio>/Kickfox-Studio.html"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${webview2_SOURCE_DIR}/LICENSE.txt" "$<TARGET_FILE_DIR:KickfoxStudio>/WebView2-LICENSE.txt"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${webview2_SOURCE_DIR}/NOTICE.txt" "$<TARGET_FILE_DIR:KickfoxStudio>/WebView2-NOTICE.txt"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${juce_SOURCE_DIR}/LICENSE.md" "$<TARGET_FILE_DIR:KickfoxStudio>/JUCE-LICENSE.md"
    VERBATIM)
add_dependencies(KickfoxStudio studio_ui)
add_test(NAME native_editor COMMAND KickfoxStudio --self-test)
file(MAKE_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/bridge-test")
add_test(NAME native_bridge COMMAND "${Python3_EXECUTABLE}" -B
    "${CMAKE_CURRENT_SOURCE_DIR}/../tests/native_bridge.py" "$<TARGET_FILE:KickfoxStudio>")
set_tests_properties(native_bridge PROPERTIES WORKING_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/bridge-test")
set_tests_properties(native_editor native_bridge PROPERTIES TIMEOUT 85)

install(TARGETS KickfoxStudio KickfoxEffects RUNTIME DESTINATION . COMPONENT Studio)
install(FILES "${juce_SOURCE_DIR}/modules/juce_audio_devices/native/asio/LICENSE.txt" DESTINATION . RENAME ASIO-LICENSE.txt COMPONENT Studio)
install(FILES "${juce_SOURCE_DIR}/modules/juce_audio_processors_headless/format_types/VST3_SDK/LICENSE.txt" DESTINATION . RENAME VST3-LICENSE.txt COMPONENT Studio)
install(FILES "${editor}" DESTINATION . COMPONENT Studio)
set(kit "${CMAKE_CURRENT_SOURCE_DIR}/..")
install(FILES "${kit}/Start-Studio.cmd" "${kit}/Connect-Codex.cmd" "${kit}/setup_codex.py" "${kit}/check_codex.py"
    "${kit}/bridge.py" "${kit}/codex_chat.py" "${kit}/production.py" "${kit}/stems.py"
    "${kit}/kickfox_mcp.py" "${kit}/COMPOSE.md" "${kit}/PRODUCTION.md" "${kit}/MCP-SETUP.md"
    DESTINATION . COMPONENT Studio)
install(FILES "${kit}/src/tools.json" DESTINATION src COMPONENT Studio)
install(FILES "${juce_SOURCE_DIR}/LICENSE.md" DESTINATION . RENAME JUCE-LICENSE.md COMPONENT Studio)
install(FILES "${webview2_SOURCE_DIR}/LICENSE.txt" DESTINATION . RENAME WebView2-LICENSE.txt COMPONENT Studio)
install(FILES "${webview2_SOURCE_DIR}/NOTICE.txt" DESTINATION . RENAME WebView2-NOTICE.txt COMPONENT Studio)
