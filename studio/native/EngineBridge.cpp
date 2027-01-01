#include "EngineBridge.h"
#include <cmath>
#include <set>

namespace kf {
using namespace juce;

namespace {
// Wake the window thread even if the worker throws. Only the window
// thread may reply to WebView2. The meter timer also checks for completion.
struct Notify {
    HWND hwnd;
    UINT message;
    int id;
    ~Notify() { PostMessageW(hwnd, message, id, 0); }
};

var reply(int id, bool ok = true) {
    var v(new DynamicObject);
    v.getDynamicObject()->setProperty("id", id);
    v.getDynamicObject()->setProperty("ok", ok);
    return v;
}
var error(int id, const String& message) {
    auto v = reply(id, false);
    v.getDynamicObject()->setProperty("error", message);
    if (!id) v.getDynamicObject()->setProperty("op", "fault");
    return v;
}
}

void EngineBridge::connect(ICoreWebView2Environment* env, ICoreWebView2* view, HWND target) {
    window = target;
    require(SUCCEEDED(env->QueryInterface(IID_PPV_ARGS(&environment))) &&
            SUCCEEDED(view->QueryInterface(IID_PPV_ARGS(&web))), "Update the WebView2 runtime to use native audio.");
}

void EngineBridge::reset() {
    output.close();
    cancelled = true;
    if (worker.valid()) { worker.wait(); worker = {}; }
    if (upload.valid()) { upload.wait(); upload = {}; }
    if (draftJob.valid()) { draftJob.wait(); draftJob = {}; }
    draftBlock = {};
    drafts.reset();
    input = bounce = {};
    playback.clear();
    writing.reset();
    disk.reset();
    flac.reset();
    flacBytes = 0;
    loading.clear();
    current = {};
    revision = 0;
    sources.clear();
}

void EngineBridge::send(const var& value) {
    web->PostWebMessageAsJson(JSON::toString(value, true).toWideCharPointer());
}

EngineBridge::Block EngineBridge::allocate(int id, int frames, int channels) {
    Block block {id, frames, channels};
    BYTE* bytes = nullptr;
    const auto size = (UINT64)frames * channels * sizeof(float);
    require(SUCCEEDED(environment->CreateSharedBuffer(size, &block.buffer)) &&
            SUCCEEDED(block.buffer->get_Buffer(&bytes)) && bytes, "Insufficient shared memory for this recording.");
    block.data = reinterpret_cast<float*>(bytes);
    return block;
}

void EngineBridge::transfer(const Block& block, bool write) {
    auto metadata = reply(block.id);
    metadata.getDynamicObject()->setProperty("frames", block.frames);
    metadata.getDynamicObject()->setProperty("channels", block.channels);
    if (block.encodedBytes) metadata.getDynamicObject()->setProperty("bytes", block.encodedBytes);
    const auto permission = write ? COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE
                                  : COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY;
    require(SUCCEEDED(web->PostSharedBufferToScript(block.buffer.Get(), permission,
            JSON::toString(metadata, true).toWideCharPointer())), "Cannot transfer audio to the editor.");
}

void EngineBridge::commit(int id, const var& request) {
    const auto key = identifier(request["key"]);
    require(input.buffer && key == loading && !upload.valid(), "Unexpected audio upload.");
    const int total = integer(request["total"], input.frames, maxFrames);
    size_t bytes = sizeof(float) * total * input.channels;
    for (const auto& item : sources) bytes += item.second->size();
    require(sources.size() < 65 && bytes <= (size_t(1)<<30),
            "Playback storage is full. Use shorter audio or fewer sources.");
    uploadId = id;
    upload = std::async(std::launch::async, [this, id, total] {
        Notify notify {window, audioUploaded, id};
        if (!writing) writing = std::make_shared<DiskSource>(total, input.channels);
        require(writing->length == total && writing->channels == input.channels,
                "Inconsistent playback source.");
        writing->append(input.data, input.frames);
    });
}

void EngineBridge::finishUpload(int id) {
    if (!upload.valid() || id != uploadId) return;
    try {
        upload.get();
        if (writing->complete()) {
            sources.emplace(loading, std::move(writing));
            loading.clear();
        }
        send(reply(id));
    } catch (const std::exception& e) {
        writing.reset();
        loading.clear();
        send(error(id, e.what()));
    }
    input = {};
}

void EngineBridge::render(int id, const var& request) {
    require(!worker.valid() && !disk, "Wait for the current render to finish.");
    auto job = std::make_shared<DiskRender>(sources);
    job->begin(request);
    const auto range = parseRenderRange(request, job->remaining());
    bounce = allocate(id, range.frameCount, 2);
    cancelled = false;
    renderAsync([this, range, job, data = bounce.data] {
        job->window(range, data, cancelled);
    });
}

// Send the next packet as soon as the worker finishes. Waiting for the
// meter timer here would add up to 33 ms per render or file-transfer block.
void EngineBridge::renderAsync(std::function<void()> task) {
    worker = std::async(std::launch::async, [this, id = bounce.id, job = std::move(task)] {
        Notify notify {window, renderReady, id};
        job();
    });
}

void EngineBridge::finishRender(int id) {
    if (!worker.valid() || id != bounce.id) return;
    try {
        worker.get();
        if (bounce.buffer) transfer(bounce, false);
        else {
            auto result = reply(id);
            result.getDynamicObject()->setProperty("bytes", flacBytes);
            send(result);
        }
    } catch (const std::exception& e) { send(error(id, e.what())); }
    bounce = {};
}

// Draft I/O has its own slot so flushing audio never stalls playback, export
// or the window thread. Only the window thread owns the shared buffer.
void EngineBridge::draftCommand(int id, const var& request) {
    const auto op = request["op"].toString();
    require(!draftJob.valid(), "Wait for the draft operation to finish.");
    if (op == "draftBuffer") {
        const int bytes = integer(request["bytes"], 1, DraftStore::packet);
        draftBlock = allocate(id, (bytes + 3) / 4, 1);
        draftBlock.encodedBytes = bytes;
        return transfer(draftBlock, true);
    }
    const bool reading = op == "draftRead";
    if (reading || op == "draftWrite") {
        const int size = integer(request["size"], 1, DraftStore::limit);
        const int offset = integer(request["offset"], 0, size - 1);
        const int bytes = std::min(DraftStore::packet, size - offset);
        const auto key = identifier(request["key"]);
        if (reading) {
            draftBlock = allocate(id, (bytes + 3) / 4, 1);
            draftBlock.encodedBytes = bytes;
        } else {
            require(draftBlock.buffer && draftBlock.encodedBytes == bytes, "Missing draft data.");
            draftBlock.id = id;
        }
        draftJob = std::async(std::launch::async, [=, data = draftBlock.data] {
            Notify notify {window, draftReady, id};
            if (reading) {
                if (bytes % 4) data[bytes / 4] = 0;
                drafts.read(key, size, offset, data, bytes);
            } else drafts.write(key, size, offset, data, bytes);
            return var(reading);
        });
        return;
    }
    std::set<String> keep;
    if (op == "draftRetain") {
        const auto* keys = request["keys"].getArray();
        require(keys && keys->size() <= 64, "Invalid draft source list.");
        for (const auto& key : *keys) keep.insert(identifier(key));
    } else require(op == "draftList", "Unknown draft operation.");
    draftBlock = {id};
    draftJob = std::async(std::launch::async, [this, id, op, keep] {
        Notify notify {window, draftReady, id};
        // A renderer can lose its shared buffer between writes. Each new
        // snapshot starts with a list, so a failed upload cannot block retry.
        drafts.reset();
        if (op == "draftList") return drafts.list();
        drafts.retain(keep);
        return var(false);
    });
}

void EngineBridge::finishDraft(int id) {
    if (!draftJob.valid() || id != draftBlock.id) return;
    try {
        const auto result = draftJob.get();
        if (result.isBool() && bool(result)) transfer(draftBlock, false);
        else {
            auto status = reply(id);
            if (result.isArray()) status.getDynamicObject()->setProperty("files", result);
            send(status);
        }
    } catch (const std::exception& e) {
        drafts.reset();
        send(error(id, e.what()));
    }
    draftBlock = {};
}

void EngineBridge::dispatch(const var& request) {
    int id = 0;
    try {
        id = integer(request["id"], 1, INT_MAX);
        const auto op = request["op"].toString();
        auto result = reply(id);
        if (op.startsWith("draft")) {
            return draftCommand(id, request);
        } else if (op == "allocate") {
            const auto key = identifier(request["key"]);
            const int frames = integer(request["frames"], 1, DiskSource::packet);
            const int channels = integer(request["channels"], 1, 2);
            require(!upload.valid() && !input.buffer && !sources.count(key)
                    && (loading.isEmpty() || loading == key), "Finish the previous audio upload.");
            loading = key;
            input = allocate(id, frames, channels);
            return transfer(input, true);
        } else if (op == "commit") {
            return commit(id, request);
        } else if (op == "dropUpload") {
            require(!upload.valid(), "Wait for the audio upload.");
            input = {};
            loading.clear();
            writing.reset();
        } else if (op == "diskNext") {
            require(!worker.valid(), "Wait for the current render.");
            const auto tags = request["flac"];
            require(!request.hasProperty("flac") || (request.hasProperty("mix") && tags.isObject()
                    && tags["title"].isString() && tags["artist"].isString()), "Invalid FLAC credits.");
            if (request.hasProperty("mix")) {
                require(!disk, "An export is already active.");
                disk = std::make_unique<DiskRender>(sources);
                disk->begin(request);
                cancelled = false;
            }
            require(disk != nullptr, "Export sources are unavailable.");
            const int frames = std::min(DiskRender::packet, disk->remaining());
            require(frames > 0, "No remaining audio to export.");
            bounce = allocate(id, frames, 2);
            renderAsync([this, frames, tags, data = bounce.data] {
                if (tags.isObject())
                    flac = std::make_unique<FlacExport>(disk->remaining(), tags["title"].toString(), tags["artist"].toString());
                disk->read(data, data + frames, frames, cancelled);
                if (flac) flac->append(data, data + frames, frames, cancelled);
            });
            return;
        } else if (op == "flacFinish") {
            require(!worker.valid() && disk && flac && !flacBytes && !disk->remaining(), "Incomplete FLAC export.");
            bounce = {id};
            renderAsync([this] { flacBytes = flac->finish(cancelled); });
            return;
        } else if (op == "flacRead") {
            require(!worker.valid() && flac && flacBytes && !cancelled, "No verified FLAC export.");
            const int offset = integer(request["offset"], 0, flacBytes - 1);
            const int bytes = std::min(1024 * 1024, flacBytes - offset);
            bounce = allocate(id, (bytes + 3) / 4, 1);
            bounce.encodedBytes = bytes;
            renderAsync([this, offset, bytes, data = bounce.data] {
                if (bytes % 4) data[bytes / 4] = 0; // Last shared word may have padding.
                flac->read(offset, data, bytes);
            });
            return;
        } else if (op == "diskCancel") {
            if (disk) cancelled = true;
        } else if (op == "diskEnd") {
            require(!worker.valid(), "Wait for the export worker to finish.");
            disk.reset();
            flac.reset();
            flacBytes = 0;
        } else if (op == "retain") {
            const auto* keys = request["keys"].getArray();
            require(keys && keys->size() <= 65, "Invalid recording cache.");
            std::set<String> keep;
            for (auto& key : *keys) keep.insert(identifier(key));
            for (auto it = sources.begin(); it != sources.end();) {
                if (keep.count(it->first)) ++it;
                else it = sources.erase(it);
            }
        } else if (op == "render") {
            return render(id, request);
        } else if (op == "play" || op == "update" || op == "seek") {
            const int frame = op == "update" ? -1 : integer(request["frame"], 0, maxFrames);
            if (op != "seek") current = playback.prepare(request, sources, frame);
            require(current.end > 0, "Choose a mix before seeking.");
            if (!testMode && op == "play") output.open();
            transport.submit(current, id, frame);
            revision = id;
        } else if (op == "pause") {
            transport.pause(id);
            revision = id;
            current = {};
        } else if (op == "audioSettings" || op == "configureAudio" || op == "recordStart" ||
                   op == "recordStatus" || op == "recordStop" || op == "recordCancel" ||
                   op == "takeList" || op == "takeClaim" || op == "takeRelease" || op == "takeErase") {
            output.command(request, *result.getDynamicObject(), testMode);
            if (op == "configureAudio" || op == "recordStart" || op == "recordCancel") current = {};
        } else if (op == "recordRead") {
            const int channel = integer(request["channel"], 0, Capture::maxInputs - 1);
            const int offset = integer(request["offset"], 0, maxFrames - 1);
            auto block = allocate(id, integer(request["frames"], 1, Capture::packet), 1);
            output.readRecording(channel, offset, block.data, block.frames, request["takeId"].toString());
            return transfer(block, false);
        } else if (op == "devices") {
            Array<var> names;
            if (!testMode) for (auto& name : output.names()) names.add(name);
            result.getDynamicObject()->setProperty("names", names);
            result.getDynamicObject()->setProperty("selected", output.selected);
        } else if (op == "device") {
            const auto name = request["name"].toString();
            require(name.isEmpty() || (!testMode && output.names().contains(name)), "Output is unavailable.");
            output.selectOutput(name);
            current = {};
        } else throw std::runtime_error("Unknown Studio audio command.");
        send(result);
    } catch (const std::exception& e) {
        send(error(id, e.what()));
    }
}

void EngineBridge::tick() {
    if (!web) return;
    if (testMode && revision) {
        // Exercise the exact callback path in CI without producing device output.
        float l[1600], r[1600];
        transport.pull(l, r, 1600);
    }
    output.tick();
    if (output.failed()) {
        output.close();
        current = {};
        send(error(0, "Playback stopped. Check the output device before pressing play again."));
    }
    if (upload.valid() && upload.wait_for(std::chrono::seconds(0)) == std::future_status::ready)
        finishUpload(uploadId);
    if (draftJob.valid() && draftJob.wait_for(std::chrono::seconds(0)) == std::future_status::ready)
        finishDraft(draftBlock.id);
    Meter m;
    if (transport.poll(m) && m.revision == revision) {
        auto v = reply(0);
        auto& obj = *v.getDynamicObject();
        obj.setProperty("op", "meter");
        obj.setProperty("revision", revision);
        obj.setProperty("frame", m.frame);
        obj.setProperty("playing", m.playing);
        obj.setProperty("buffering", m.buffering);
        obj.setProperty("left", m.left);
        obj.setProperty("right", m.right);
        var tracks(new DynamicObject), reduction(new DynamicObject);
        for (size_t i = 0; i < current.ids.size(); ++i) {
            tracks.getDynamicObject()->setProperty(Identifier(current.ids[i]), m.peaks[i]);
            reduction.getDynamicObject()->setProperty(Identifier(current.ids[i]), m.reduction[i]);
        }
        obj.setProperty("tracks", tracks);
        obj.setProperty("reduction", reduction);
        obj.setProperty("limiterReduction", m.limiterReduction);
        send(v);
        if (m.failed) send(error(0, "Playback stopped. Could not read temporary audio."));
        if (!m.playing) current = {};
    }
    if (!current.end) playback.clear();
    if (worker.valid() && worker.wait_for(std::chrono::seconds(0)) == std::future_status::ready)
        finishRender(bounce.id);
}
}
