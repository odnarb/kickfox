#pragma once
#include "Session.h"
#include <windows.h>

namespace kf::storage {
struct Close { void operator()(HANDLE handle) const { CloseHandle(handle); } };
using Handle = std::unique_ptr<void, Close>;

// Pin the dedicated directory against renames. All children are flat, opened
// exclusively without following links, then inspected via the same handle.
inline Handle openFile(const juce::File& path, bool create, bool directory = false) {
    auto h = CreateFileW(path.getFullPathName().toWideCharPointer(),
        directory ? FILE_READ_ATTRIBUTES : GENERIC_READ | DELETE | (create ? GENERIC_WRITE : 0),
        directory ? FILE_SHARE_READ | FILE_SHARE_WRITE : 0, nullptr, create ? CREATE_NEW : OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT | (directory ? FILE_FLAG_BACKUP_SEMANTICS : 0), nullptr);
    require(h != INVALID_HANDLE_VALUE, "Cannot access local audio. Check disk space, permissions and other Studio windows.");
    Handle file(h);
    BY_HANDLE_FILE_INFORMATION info {};
    require(GetFileInformationByHandle(h, &info) && !(info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) &&
            bool(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == directory &&
            (directory || info.nNumberOfLinks == 1), "Unsafe or invalid local audio file.");
    return file;
}

inline auto sizeOf(const Handle& file) {
    LARGE_INTEGER length {};
    require(GetFileSizeEx(file.get(), &length) && length.QuadPart >= 0, "Unsafe or invalid local audio file.");
    return length.QuadPart;
}

inline bool removeFile(const Handle& file) {
    FILE_DISPOSITION_INFO remove {TRUE};
    return SetFileInformationByHandle(file.get(), FileDispositionInfo, &remove, sizeof remove) != 0;
}

}
