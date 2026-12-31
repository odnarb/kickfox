#pragma once
#include <windows.h>
#include <memory>
#include <string>

// The editor owns one loopback relay. No persistent service or machine-wide
// interpreter is needed. Closing the private pipe requests a graceful exit.
class StudioHelper {
public:
    std::string start(const std::wstring& folder);
    ~StudioHelper();
private:
    struct Closer { void operator()(HANDLE h) const { CloseHandle(h); } };
    using Handle = std::unique_ptr<void, Closer>;
    Handle job, process, lifetime;
    void stop();
};
