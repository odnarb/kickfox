cmake_minimum_required(VERSION 3.22)
project(KickfoxFixture VERSION 1.0.0 LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)
add_subdirectory("${JUCE_PATH}" juce EXCLUDE_FROM_ALL)
juce_add_plugin(Fixture
    BUNDLE_ID "test.kickfox.gain"
    COMPANY_NAME "Kickfox Tests"
    PLUGIN_MANUFACTURER_CODE Kfxt
    PLUGIN_CODE Fxgn
    FORMATS VST3
    COPY_PLUGIN_AFTER_BUILD FALSE
    PRODUCT_NAME "FixtureGain")
target_sources(Fixture PRIVATE Gain.cpp)
if(MSVC)
    target_compile_options(Fixture PRIVATE /MP4 /bigobj)
endif()
target_compile_definitions(Fixture PUBLIC JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0)
target_link_libraries(Fixture PRIVATE juce::juce_audio_processors)
