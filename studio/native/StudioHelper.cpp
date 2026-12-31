#include "StudioHelper.h"
#include <array>
#include <regex>
#include <vector>

namespace {
struct Attributes {
    std::vector<unsigned char> data;
    LPPROC_THREAD_ATTRIBUTE_LIST list = nullptr;
    bool restrictTo(HANDLE* handles, size_t bytes) {
        SIZE_T length=0;
        InitializeProcThreadAttributeList(nullptr,1,0,&length);
        data.resize(length);
        auto p=reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(data.data());
        if (!InitializeProcThreadAttributeList(p,1,0,&length)) return false;
        list=p;
        return UpdateProcThreadAttribute(list,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                         handles,bytes,nullptr,nullptr)!=FALSE;
    }
    ~Attributes() { if (list) DeleteProcThreadAttributeList(list); }
};

// Read a single short, newline-terminated reply. A broken installation must
// neither hang startup nor redirect the editor outside the loopback interface.
std::string handshake(HANDLE pipe, HANDLE process) {
    std::string line;
    const auto deadline=GetTickCount64()+5000;
    while (GetTickCount64()<deadline) {
        DWORD available=0;
        if (!PeekNamedPipe(pipe,nullptr,0,nullptr,&available,nullptr)) break;
        if (!available) {
            if (WaitForSingleObject(process,10)!=WAIT_TIMEOUT) break;
            continue;
        }
        std::array<char,128> chunk {};
        DWORD count=0;
        if (available>chunk.size()-line.size() ||
            !ReadFile(pipe,chunk.data(),available,&count,nullptr) || !count) break;
        line.append(chunk.data(),count);
        if (line.back()!='\n') continue;
        line.pop_back();
        if (!line.empty() && line.back()=='\r') line.pop_back();
        std::smatch match;
        const std::regex expected(R"(http://127\.0\.0\.1:([1-9][0-9]{0,4})/#[A-Za-z0-9_-]{43})");
        if (std::regex_match(line,match,expected) && std::stoi(match[1].str())<=65535 &&
            WaitForSingleObject(process,0)==WAIT_TIMEOUT) return line;
        break;
    }
    return {};
}
}

std::string StudioHelper::start(const std::wstring& folder) {
    const auto exe=folder+L"\\bridge-runtime\\python.exe";
    const auto script=folder+L"\\bridge.py";
    if (GetFileAttributesW(exe.c_str())==INVALID_FILE_ATTRIBUTES ||
        GetFileAttributesW(script.c_str())==INVALID_FILE_ATTRIBUTES) return {};

    SECURITY_ATTRIBUTES inheritable {sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
    Handle input, output, reply;
    auto pipe=[&](Handle& read,Handle& write,bool inheritRead){
        HANDLE r,w;
        if (!CreatePipe(&r,&w,&inheritable,0)) return false;
        read.reset(r);
        write.reset(w);
        return SetHandleInformation(inheritRead?w:r,HANDLE_FLAG_INHERIT,0)!=FALSE;
    };
    if (!pipe(input,lifetime,true)||!pipe(reply,output,false)) return {};
    auto nullFile=CreateFileW(L"NUL",GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE,
                              &inheritable,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    if (nullFile==INVALID_HANDLE_VALUE) return {};
    Handle errors(nullFile);
    HANDLE childHandles[]={input.get(),output.get(),errors.get()};
    Attributes allowed;
    if (!allowed.restrictTo(childHandles,sizeof(childHandles))) return {};

    // Constrain descendants (including the user's temporary Codex app-server)
    // to this Studio instance, even if the editor is forcibly closed.
    job.reset(CreateJobObjectW(nullptr,nullptr));
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits {};
    limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job||!SetInformationJobObject(job.get(),JobObjectExtendedLimitInformation,&limits,sizeof(limits)))
        return {};

    STARTUPINFOEXW info {};
    info.StartupInfo.cb=sizeof(info);
    info.StartupInfo.dwFlags=STARTF_USESTDHANDLES;
    info.StartupInfo.hStdInput=input.get();
    info.StartupInfo.hStdOutput=output.get();
    info.StartupInfo.hStdError=errors.get();
    info.lpAttributeList=allowed.list;
    PROCESS_INFORMATION child {};
    auto args=L"\""+exe+L"\" -I -B -S \""+script+L"\" --serve";
    if (!CreateProcessW(exe.c_str(),args.data(),nullptr,nullptr,TRUE,
                        CREATE_NO_WINDOW|CREATE_SUSPENDED|EXTENDED_STARTUPINFO_PRESENT,
                        nullptr,folder.c_str(),&info.StartupInfo,&child)) return {};
    process.reset(child.hProcess);
    Handle thread(child.hThread);
    input.reset();
    output.reset();
    if (!AssignProcessToJobObject(job.get(),process.get()) || ResumeThread(thread.get())==DWORD(-1)) {
        TerminateProcess(process.get(),1);
        stop();
        return {};
    }
    auto url=handshake(reply.get(),process.get());
    if (url.empty()) stop();
    return url;
}

void StudioHelper::stop() {
    lifetime.reset();
    if (process) WaitForSingleObject(process.get(),1800);
    job.reset();
    process.reset();
}

StudioHelper::~StudioHelper() { stop(); }
