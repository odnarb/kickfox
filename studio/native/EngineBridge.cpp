#include "EngineBridge.h"
#include <cmath>
#include <set>

namespace kf {
using namespace juce;

namespace {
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

void EngineBridge::connect(ICoreWebView2Environment* env, ICoreWebView2* view) {
    require(SUCCEEDED(env->QueryInterface(IID_PPV_ARGS(&environment))) &&
            SUCCEEDED(view->QueryInterface(IID_PPV_ARGS(&web))), "Update the WebView2 runtime to use native audio.");
}

void EngineBridge::reset() {
    output.close();
    cancelled = true;
    if (worker.valid()) { worker.wait(); worker = {}; }
    input = bounce = stage = {};
    disk.reset();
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
    const auto permission = write ? COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE
                                  : COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY;
    require(SUCCEEDED(web->PostSharedBufferToScript(block.buffer.Get(), permission,
            JSON::toString(metadata, true).toWideCharPointer())), "Cannot transfer audio to the editor.");
}

void EngineBridge::commit(const String& key) {
    auto block = std::move(input);
    require(block.buffer && key == loading, "Unexpected recording upload.");
    auto copy = std::make_shared<AudioBuffer<float>>(block.channels, block.frames);
    for (int ch = 0; ch < block.channels; ++ch) {
        copy->copyFrom(ch, 0, block.data + ch * block.frames, block.frames);
        const auto* samples = copy->getReadPointer(ch);
        for (int n = 0; n < block.frames; ++n)
            require(std::isfinite(samples[n]) && std::abs(samples[n]) <= 32.f, "Invalid source audio level.");
    }
    sources.emplace(key, std::move(copy));
    loading.clear();
}

void EngineBridge::render(int id, Session s, RenderRange range) {
    require(!worker.valid(), "Wait for the current render to finish.");
    bounce = allocate(id, range.frameCount, 2);
    cancelled = false;
    worker = std::async(std::launch::async, [this, range, s = std::move(s), data = bounce.data] {
        require(renderRange(s, range, data, data + range.frameCount, cancelled), "Render cancelled.");
    });
}

void EngineBridge::dispatch(const var& request) {
    int id = 0;
    try {
        id = integer(request["id"], 1, INT_MAX);
        const auto op = request["op"].toString();
        auto result = reply(id);
        if (op == "allocate") {
            auto key = identifier(request["key"]);
            const int frames = integer(request["frames"], 1, maxFrames);
            const int channels = integer(request["channels"], 1, 2);
            size_t bytes = sizeof(float) * frames * channels;
            for (const auto& item : sources)
                bytes += sizeof(float) * item.second->getNumSamples() * item.second->getNumChannels();
            require(!sources.count(key) && sources.size() < 65 && bytes <= (size_t(1)<<30),
                    "Native audio storage is full. Use a shorter recording or fewer tracks.");
            loading = key;
            input = allocate(id, frames, channels);
            return transfer(input, true);
        }
        if (op == "diskAllocate") {
            require(!worker.valid() && !stage.buffer, "Finish the previous export block.");
            const int frames = integer(request["frames"], 1, DiskRender::packet);
            const int channels = integer(request["channels"], 1, 2);
            if (!disk) {
                disk = std::make_unique<DiskRender>();
                cancelled = false;
            }
            stage = allocate(id, frames, channels);
            return transfer(stage, true);
        } else if (op == "diskWrite") {
            require(disk && !worker.valid() && stage.buffer, "Unexpected export block.");
            const auto key = identifier(request["key"]);
            const int total = integer(request["total"], stage.frames, maxFrames);
            bounce = {id};
            worker = std::async(std::launch::async, [this, key, total] {
                disk->append(key, total, stage.channels, stage.frames, stage.data);
            });
            return;
        } else if (op == "diskNext") {
            require(disk && !worker.valid() && !stage.buffer, "Export sources are unavailable.");
            if (request.hasProperty("mix")) disk->begin(request);
            const int frames = std::min(DiskRender::packet, disk->remaining());
            require(frames > 0, "No remaining audio to export.");
            bounce = allocate(id, frames, 2);
            worker = std::async(std::launch::async, [this, frames, data = bounce.data] {
                disk->read(data, data + frames, frames, cancelled);
            });
            return;
        } else if (op == "diskCancel") {
            if (disk) cancelled = true;
        } else if (op == "diskEnd") {
            require(!worker.valid(), "Wait for the export worker to finish.");
            stage = {};
            disk.reset();
        } else if (op == "commit") commit(identifier(request["key"]));
        else if (op == "retain") {
            const auto* keys = request["keys"].getArray();
            require(keys && keys->size() <= 65, "Invalid recording cache.");
            std::set<String> keep;
            for (auto& key : *keys) keep.insert(identifier(key));
            for (auto it = sources.begin(); it != sources.end();) {
                if (keep.count(it->first)) ++it;
                else it = sources.erase(it);
            }
        } else if (op == "render") {
            require(!disk, "Wait for export to finish.");
            auto session = parseSession(request, sources, true);
            const auto range = parseRenderRange(request, session.end);
            return render(id, std::move(session), range);
        } else if (op == "play" || op == "update" || op == "seek") {
            const int frame = op == "update" ? -1 : integer(request["frame"], 0, maxFrames);
            if (op != "seek") current = parseSession(request, sources, false);
            require(current.end > 0, "Choose a mix before seeking.");
            if (!testMode && op == "play") output.open();
            transport.submit(current, id, frame);
            revision = id;
        } else if (op == "pause") {
            transport.pause(id);
            revision = id;
            current = {};
        } else if (op == "audioSettings" || op == "configureAudio" || op == "recordStart" ||
                   op == "recordStatus" || op == "recordCancel") {
            output.command(request, *result.getDynamicObject(), testMode);
            if (op == "configureAudio" || op == "recordStart" || op == "recordCancel") current = {};
        } else if (op == "recordStop") {
            auto take = output.stopRecording();
            auto block = allocate(id, take->getNumSamples(), take->getNumChannels());
            for (int ch = 0; ch < block.channels; ++ch)
                std::copy_n(take->getReadPointer(ch), block.frames, block.data + ch * block.frames);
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
    Meter m;
    if (transport.poll(m) && m.revision == revision) {
        auto v = reply(0);
        auto& obj = *v.getDynamicObject();
        obj.setProperty("op", "meter");
        obj.setProperty("revision", revision);
        obj.setProperty("frame", m.frame);
        obj.setProperty("playing", m.playing);
        obj.setProperty("left", m.left);
        obj.setProperty("right", m.right);
        var tracks(new DynamicObject);
        for (size_t i = 0; i < current.ids.size(); ++i)
            tracks.getDynamicObject()->setProperty(Identifier(current.ids[i]), m.peaks[i]);
        obj.setProperty("tracks", tracks);
        send(v);
        if (!m.playing) current = {};
    }
    if (worker.valid() && worker.wait_for(std::chrono::seconds(0)) == std::future_status::ready) {
        try {
            worker.get();
            if (bounce.buffer) transfer(bounce, false);
            else send(reply(bounce.id));
        }
        catch (const std::exception& e) { send(error(bounce.id, e.what())); }
        stage = {};
        bounce = {};
    }
}
}
