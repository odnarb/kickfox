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
target_link_libraries(juce_audio PRIVATE juce::juce_audio_devices juce::juce_audio_formats)
target_compile_definitions(juce_audio PRIVATE JUCE_USE_FLAC=1 JUCE_USE_OGGVORBIS=0
    JUCE_USE_WINDOWS_MEDIA_FORMAT=0 JUCE_USE_MP3AUDIOFORMAT=0)
target_compile_definitions(juce_audio PRIVATE JUCE_ASIO=1 JUCE_USE_WINRT_MIDI=0 JUCE_DIRECTSOUND=0)
add_library(desktop_audio STATIC EngineBridge.cpp DiskRender.cpp DiskPlayback.cpp Output.cpp TakeStore.cpp DraftStore.cpp FlacExport.cpp)
target_include_directories(desktop_audio PUBLIC "${webview2_SOURCE_DIR}/build/native/include")
target_link_libraries(desktop_audio PUBLIC kickfox_engine)
add_executable(disk_tests DiskTests.cpp)
target_link_libraries(disk_tests PRIVATE desktop_audio)
add_test(NAME disk_export COMMAND disk_tests)
add_executable(flac_tests FlacTests.cpp)
target_link_libraries(flac_tests PRIVATE desktop_audio)
add_test(NAME flac_export COMMAND flac_tests)
add_executable(take_store_tests TakeStoreTests.cpp)
target_link_libraries(take_store_tests PRIVATE desktop_audio)
add_test(NAME take_recovery COMMAND take_store_tests)
add_executable(recording_tests RecordingTests.cpp)
target_link_libraries(recording_tests PRIVATE desktop_audio)
add_test(NAME recording_stress COMMAND recording_tests)
set_tests_properties(recording_stress PROPERTIES TIMEOUT 90)
add_executable(draft_store_tests DraftStoreTests.cpp)
target_link_libraries(draft_store_tests PRIVATE desktop_audio)
add_test(NAME draft_store COMMAND draft_store_tests)
target_compile_definitions(transport_tests PRIVATE KICKFOX_DEVICE_TESTS=1)
target_link_libraries(transport_tests PRIVATE desktop_audio)

find_package(Python3 3.10 REQUIRED COMPONENTS Interpreter)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS Smoke.js)
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/Smoke.js" SMOKE_JS)
# Keep individual wide literals below the MSVC token size limit.
string(REPLACE "\n" "\n)studio\"\nLR\"studio(" SMOKE_JS "${SMOKE_JS}")
configure_file(SmokeScript.h.in SmokeScript.h @ONLY)
add_executable(KickfoxEffects Effects.cpp)
set_target_properties(KickfoxEffects PROPERTIES OUTPUT_NAME "Kickfox-Effects")
target_link_libraries(KickfoxEffects PRIVATE juce::juce_audio_processors_headless juce::juce_audio_formats)
target_compile_definitions(KickfoxEffects PRIVATE JUCE_PLUGINHOST_VST3=1 JUCE_USE_CURL=0
    JUCE_WEB_BROWSER=0 JUCE_USE_FLAC=0 JUCE_USE_OGGVORBIS=0 JUCE_USE_MP3AUDIOFORMAT=0)
add_executable(KickfoxStudio WIN32 Main.cpp StudioHelper.cpp WindowFrame.cpp Studio.rc)
add_executable(frame_tests FrameTests.cpp)
target_compile_definitions(frame_tests PRIVATE UNICODE _UNICODE WIN32_LEAN_AND_MEAN NOMINMAX)
add_test(NAME frame_geometry COMMAND frame_tests)
set_target_properties(KickfoxStudio PROPERTIES OUTPUT_NAME "Kickfox-Studio")
target_include_directories(KickfoxStudio PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
target_link_libraries(KickfoxStudio PRIVATE desktop_audio shlwapi version dwmapi comctl32 gdiplus
    "${webview2_SOURCE_DIR}/build/native/x64/WebView2LoaderStatic.lib")

set(kit "${CMAKE_CURRENT_SOURCE_DIR}/..")
set(editor "${CMAKE_CURRENT_BINARY_DIR}/editor/Kickfox-Studio.html")
set(helper_files "${kit}/bridge.py" "${kit}/codex_chat.py" "${kit}/setup_codex.py" "${kit}/production.py" "${kit}/stems.py")
add_custom_target(studio_ui ALL
    COMMAND "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/pack_editor.py" --output "${editor}"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${editor}" "$<TARGET_FILE_DIR:KickfoxStudio>/Kickfox-Studio.html"
    COMMAND "${Python3_EXECUTABLE}" -B "${CMAKE_CURRENT_SOURCE_DIR}/pack_runtime.py" --output "$<TARGET_FILE_DIR:KickfoxStudio>/bridge-runtime"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different ${helper_files} "$<TARGET_FILE_DIR:KickfoxStudio>"
    COMMAND "${CMAKE_COMMAND}" -E make_directory "$<TARGET_FILE_DIR:KickfoxStudio>/src"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${kit}/src/tools.json" "$<TARGET_FILE_DIR:KickfoxStudio>/src/tools.json"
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
add_test(NAME native_package COMMAND "${Python3_EXECUTABLE}" -B
    "${CMAKE_CURRENT_SOURCE_DIR}/../tests/native_package.py" "$<TARGET_FILE:KickfoxStudio>")
set_tests_properties(native_editor native_bridge PROPERTIES TIMEOUT 85)
set_tests_properties(native_package PROPERTIES TIMEOUT 130)
add_test(NAME recording_relaunch COMMAND "${Python3_EXECUTABLE}" -B
    "${CMAKE_CURRENT_SOURCE_DIR}/../tests/take_recovery.py" "$<TARGET_FILE:KickfoxStudio>" "$<TARGET_FILE:take_store_tests>")
set_tests_properties(recording_relaunch PROPERTIES TIMEOUT 180)
add_test(NAME draft_relaunch COMMAND "${Python3_EXECUTABLE}" -B
    "${kit}/tests/disk_project.py" "$<TARGET_FILE:KickfoxStudio>" --interrupt)
set_tests_properties(draft_relaunch PROPERTIES TIMEOUT 220)
add_test(NAME flac_download COMMAND "${Python3_EXECUTABLE}" -B
    "${kit}/tests/flac_export.py" "$<TARGET_FILE:KickfoxStudio>")
set_tests_properties(flac_download PROPERTIES TIMEOUT 165)
add_test(NAME processor_download COMMAND "${Python3_EXECUTABLE}" -B
    "${kit}/tests/flac_export.py" "$<TARGET_FILE:KickfoxStudio>" --processors)
set_tests_properties(processor_download PROPERTIES TIMEOUT 165)

install(TARGETS KickfoxStudio KickfoxEffects RUNTIME DESTINATION . COMPONENT Studio)
install(FILES "${juce_SOURCE_DIR}/modules/juce_audio_devices/native/asio/LICENSE.txt" DESTINATION . RENAME ASIO-LICENSE.txt COMPONENT Studio)
install(FILES "${juce_SOURCE_DIR}/modules/juce_audio_processors_headless/format_types/VST3_SDK/LICENSE.txt" DESTINATION . RENAME VST3-LICENSE.txt COMPONENT Studio)
install(FILES "${editor}" DESTINATION . COMPONENT Studio)
install(DIRECTORY "$<TARGET_FILE_DIR:KickfoxStudio>/bridge-runtime" DESTINATION . COMPONENT Studio)
install(FILES "${kit}/check_codex.py" ${helper_files}
    "${kit}/kickfox_mcp.py" "${kit}/COMPOSE.md" "${kit}/PRODUCTION.md" "${kit}/MCP-SETUP.md"
    DESTINATION . COMPONENT Studio)
install(FILES "${kit}/src/tools.json" DESTINATION src COMPONENT Studio)
install(FILES "${juce_SOURCE_DIR}/LICENSE.md" DESTINATION . RENAME JUCE-LICENSE.md COMPONENT Studio)
install(FILES "${juce_SOURCE_DIR}/modules/juce_audio_formats/codecs/flac/Flac Licence.txt"
    DESTINATION . RENAME FLAC-LICENSE.txt COMPONENT Studio)
install(FILES "${webview2_SOURCE_DIR}/LICENSE.txt" DESTINATION . RENAME WebView2-LICENSE.txt COMPONENT Studio)
install(FILES "${webview2_SOURCE_DIR}/NOTICE.txt" DESTINATION . RENAME WebView2-NOTICE.txt COMPONENT Studio)
# An in-place upgrade leaves files that were installed by older builds.
install(CODE [[
    file(REMOVE "$ENV{DESTDIR}${CMAKE_INSTALL_PREFIX}/Start-Studio.cmd"
                "$ENV{DESTDIR}${CMAKE_INSTALL_PREFIX}/Connect-Codex.cmd")
]] COMPONENT Studio)
