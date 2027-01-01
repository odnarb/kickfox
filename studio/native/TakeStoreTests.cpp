#include "TakeStore.h"
#include "Session.h"
#include <windows.h>
#include <iostream>

namespace {
using namespace kf;
using juce::File;
using juce::String;
constexpr auto draft = "054da2eb-0b95-432f-b826-209309ab8813";

template<class F> void rejects(F fn) {
    try { fn(); }
    catch (const std::runtime_error&) { return; }
    throw std::runtime_error("Accepted an invalid recovery operation.");
}

void seed(const File& root, const String& source) {
    TakeStore store;
    store.setRoot(root);
    store.begin(source, rate, {1, 3}, rate);
    Capture capture(2, rate, [&] { return store.openChannel(); });
    std::vector<float> left(rate / 2, .25f), right(rate / 2, -.5f);
    const float* data[] {left.data(), right.data()};
    require(capture.push(data, 2, rate / 2), "Synthetic input failed.");
    for (int i = 0; i < 1000 && capture.saved() != rate / 2; ++i) Sleep(5);
    require(capture.saved() == rate / 2, "Disk writer failed to drain.");
    // No stop, destructors, close, explicit PCM flush or UI acknowledgment.
    TerminateProcess(GetCurrentProcess(), 0);
    throw std::runtime_error("Failed to terminate test process.");
}

void runChild(const String& option, const File& root, const String& arg) {
    juce::ChildProcess process;
    const auto exe = File::getSpecialLocation(File::currentExecutableFile);
    require(process.start(juce::StringArray{exe.getFullPathName(), option, root.getFullPathName(), arg}),
            "Could not start test process.");
    if (!process.waitForProcessToFinish(15000)) {
        process.kill();
        throw std::runtime_error("Recovery subprocess timed out.");
    }
    if (process.getExitCode() != 0) throw std::runtime_error(process.readAllProcessOutput().toStdString());
}

void recovery(const File& root) {
    TakeStore store;
    store.setRoot(root);
    require(store.list().isEmpty() && !root.exists(), "Startup created a recording folder.");
    runChild("--seed", root, draft);
    const auto takes = store.list();
    require(takes.size() == 1, "Lost interrupted take.");
    auto item = takes[0];
    auto id = item["id"].toString();
    require(id.length() == 32 && item["draftId"].toString() == draft && int(item["startFrame"]) == rate &&
            int(item["frames"]) == rate / 2 && juce::int64(item["createdMs"]) > 0 &&
            item["armed"].size() == 2 && int(item["armed"][0]) == 1 && int(item["armed"][1]) == 3,
            "Incorrect recovery metadata.");
    auto left = root.getChildFile(id + "-0.f32"), right = root.getChildFile(id + "-1.f32");
    const float extra = .75f;
    require(left.appendData(&extra, 4) && right.appendData(&extra, 3), "Could not simulate a torn final frame.");
    require(int(store.claim(id)["frames"]) == rate / 2, "Did not stop at shortest complete channel.");
    runChild("--locked", root, id);
    rejects([&] { store.openChannel(); });
    rejects([&] { store.claim(id); });
    std::vector<float> audio(rate / 2);
    for (int ch = 0; ch < 2; ++ch) {
        store.read(ch, 0, audio.data(), rate / 2);
        require(audio == std::vector<float>(rate / 2, ch ? -.5f : .25f), "Recovered audio changed.");
    }
    rejects([&] { store.read(0, rate / 2, audio.data(), 1); });
    rejects([&] { store.read(-1, 0, audio.data(), 1); });
    store.release();
    rejects([&] { store.claim("../" + id); });
    rejects([&] { store.claim(id.toUpperCase() + ":stream"); });
    rejects([&] { store.erase(); });

    auto manifest = root.getChildFile(id + ".kft");
    const auto original = manifest.loadFileAsString().toStdString();
    require(manifest.appendData("!", 1), "Cannot damage manifest.");
    rejects([&] { store.claim(id); });
    require(store.list().isEmpty() && manifest.exists(), "Invalid manifest listed or deleted.");
    require(manifest.replaceWithData(original.data(), original.size()), "Cannot restore manifest.");
    audio[1] = std::numeric_limits<float>::quiet_NaN();
    audio[2] = 1.1f;
    require(left.replaceWithData(audio.data(), audio.size() * sizeof(float)), "Cannot damage PCM.");
    store.claim(id);
    rejects([&] { store.read(0, 1, audio.data(), 1); });
    rejects([&] { store.read(0, 2, audio.data(), 1); });
    store.release();
    auto other = root.getChildFile(id + "-8.f32");
    if (CreateHardLinkW(other.getFullPathName().toWideCharPointer(), left.getFullPathName().toWideCharPointer(), nullptr)) {
        rejects([&] { store.claim(id); });
    } else {
        std::cout << "Hard link fixture unavailable.\n";
        require(left.copyFileTo(other), "Cannot back up test channel.");
    }
    require(left.deleteFile(), "Cannot remove test channel.");
    rejects([&] { store.claim(id); });
    if (CreateSymbolicLinkW(left.getFullPathName().toWideCharPointer(), other.getFullPathName().toWideCharPointer(),
                            SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE)) {
        rejects([&] { store.claim(id); });
        require(left.deleteFile(), "Cannot remove test symlink.");
    } else std::cout << "Symlink fixture unavailable.\n";
    require(other.copyFileTo(left), "Cannot restore channel.");
    require(left.appendData(audio.data(), audio.size() * sizeof(float)) && left.appendData("!", 1), "Oversize fixture.");
    rejects([&] { store.claim(id); });
    require(other.copyFileTo(left), "Cannot restore channel.");
    store.claim(id);
    store.erase();
    require(!manifest.exists() && !left.exists() && !right.exists() && other.existsAsFile() &&
            other.deleteFile() && store.activeId().isEmpty(), "Discard crossed file ownership boundary.");
}

void recording(const File& root) {
    TakeStore store;
    store.setRoot(root);
    rejects([&] { store.begin("../draft", 0, {1}, rate); });
    rejects([&] { store.begin(draft, maxFrames, {1}, rate); });
    rejects([&] { store.begin(draft, 0, {2, 2}, rate); });
    const auto id = store.begin(draft, 0, {2}, rate);
    runChild("--locked", root, id);
    {
        Capture capture(1, rate, [&] { return store.openChannel(); });
        rejects([&] { store.erase(); });
        std::vector<float> data(512, .125f);
        const float* input = data.data();
        require(capture.push(&input, 1, 512) && capture.finish() == 512, "Normal recording failed.");
        float sample = 0;
        capture.read(0, 511, &sample, 1);
        require(sample == .125f, "Normal read failed.");
    }
    store.erase();
    store.begin(draft, 0, {1}, rate);
    store.release();
    require(store.list().isEmpty() && root.getNumberOfChildFiles(File::findFiles) == 0, "Empty take leaked.");
    const auto torn = store.begin(draft, 0, {1, 3}, rate);
    std::vector<float> prefix(512, .5f);
    require(store.openChannel()->append(prefix.data(), 512), "Cannot simulate an incomplete write.");
    store.release();
    require(store.list().isEmpty() && root.getChildFile(torn + "-0.f32").getSize() == 512 * sizeof(float),
            "An empty channel discarded another channel's samples.");
    require(root.getChildFile(torn + "-1.f32").appendData(prefix.data(), 512 * sizeof(float)),
            "Cannot complete the second channel.");
    store.claim(torn);
    store.erase();
}
}

int wmain(int argc, wchar_t** argv) {
    try {
        if (argc == 4 && String(argv[1]) == "--seed") seed(File(argv[2]), argv[3]);
        if (argc == 4 && String(argv[1]) == "--locked") {
            TakeStore second;
            second.setRoot(File(argv[2]));
            require(second.list().isEmpty(), "Listed another process's active take.");
            rejects([&] { second.claim(argv[3]); });
            return 0;
        }
        require(argc == 1, "Unexpected test arguments.");
        const auto root = File::getSpecialLocation(File::tempDirectory).getChildFile("Kickfox take " + juce::Uuid().toString());
        recovery(root);
        recording(root);
        require(root.deleteFile(), "Could not clean the test directory.");
        std::cout << "Interrupted process recovery, locking, validation and discard passed.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
