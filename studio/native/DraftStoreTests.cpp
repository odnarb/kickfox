#include "DraftStore.h"
#include "Session.h"
#include <windows.h>
#include <iostream>

namespace {
using namespace kf;
using juce::File;
using juce::String;

template<class Attempt>
void rejects(Attempt attempt) {
    try { attempt(); }
    catch (const std::runtime_error&) { return; }
    throw std::runtime_error("Unsafe draft operation succeeded.");
}

void exercise(const File& root) {
    constexpr int packet = DraftStore::packet, size = packet + 7;
    const auto key = juce::Uuid().toString(), other = juce::Uuid().toString();
    const auto path = root.getChildFile(key + ".kfd"), partial = root.getChildFile(other + ".kfd");
    std::vector<unsigned char> data(size), result(size);
    for (int i = 0; i < size; ++i) data[i] = static_cast<unsigned char>(i * 13 + 3);
    DraftStore store;
    rejects([&] { store.write(key, 1, 0, data.data(), 1); });
    store.setRoot(root);
    require(store.list().size() == 0 && !root.exists(), "Listing created a folder.");
    for (const auto& bad : {String("../escape"), String("ABCDEF0123456789ABCDEF0123456789"), key + "0"}) {
        rejects([&] { store.write(bad, 1, 0, data.data(), 1); });
        rejects([&] { store.read(bad, 1, 0, result.data(), 1); });
    }
    rejects([&] { store.write(key, DraftStore::limit + 1, 0, data.data(), packet); });
    rejects([&] { store.write(key, size, 0, data.data(), packet + 1); });
    rejects([&] { store.write(key, size, 0, data.data(), packet - 1); });
    rejects([&] { store.write(key, size, packet, data.data(), 7); });
    rejects([&] { store.write(key, size, 0, nullptr, packet); });
    store.write(key, size, 0, data.data(), packet);
    rejects([&] { store.write(other, size, packet, data.data(), 7); });
    rejects([&] { store.write(key, size - 1, packet, data.data(), 6); });
    rejects([&] { store.write(key, size, packet - 1, data.data(), 8); });
    store.write(key, size, packet, data.data() + packet, 7);
    rejects([&] { store.write(key, 1, 0, data.data(), 1); });

    DraftStore reopened;
    reopened.setRoot(root);
    store.write(other, size, 0, data.data(), packet);
    reopened.retain({key});
    const auto items = reopened.list();
    require(items.size() == 1 && items[0]["key"].toString() == key && int(items[0]["size"]) == size,
            "Uncommitted asset listed or complete asset missing.");
    store.reset();
    require(partial.existsAsFile() && reopened.list().size() == 1, "Interrupted asset visible.");
    rejects([&] { reopened.read(other, size, 0, result.data(), packet); });
    rejects([&] { reopened.read(key, packet, 0, result.data(), packet); });
    reopened.read(key, size, packet, result.data() + packet, 7);
    reopened.read(key, size, 0, result.data(), packet);
    require(data == result, "Draft bytes changed.");

    const auto unrelated = root.getChildFile(juce::Uuid().toString() + ".kfd");
    const auto copy = root.getChildFile(juce::Uuid().toString() + ".kfd");
    const auto link = root.getChildFile("unrelated.txt");
    require(unrelated.replaceWithText("unrelated") && path.copyFileTo(copy), "Cannot prepare cleanup test.");
    rejects([&] { reopened.retain({"../bad"}); });
    reopened.retain({key});
    require(!partial.exists() && unrelated.exists() && copy.exists() && path.exists(), "Unsafe cleanup.");
    require(CreateHardLinkW(link.getFullPathName().toWideCharPointer(),
                            path.getFullPathName().toWideCharPointer(), nullptr), "Cannot prepare hard link.");
    rejects([&] { reopened.read(key, size, 0, result.data(), packet); });
    reopened.retain({});
    require(path.exists() && link.deleteFile(), "Deleted a linked file.");
    {
        auto stream = path.createOutputStream();
        require(stream && stream->setPosition(65) && stream->writeByte(0), "Cannot corrupt audio.");
    }
    rejects([&] { reopened.read(key, size, 0, result.data(), packet); });
    require(path.appendData("x", 1) && reopened.list().size() == 0, "Accepted excess bytes.");
    reopened.retain({});
    require(!path.exists() && unrelated.loadFileAsString() == "unrelated" && copy.exists(),
            "Cleanup did not respect file ownership.");
    require(unrelated.deleteFile() && copy.deleteFile() && root.deleteFile(), "Cannot remove test files.");
}
}

int main() {
    try {
        exercise(juce::File::getSpecialLocation(juce::File::tempDirectory)
                 .getChildFile("Kickfox draft " + juce::Uuid().toString()));
        std::cout << "Draft interruption, validation, integrity and cleanup passed.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
