/* Only the target's streams reach stdout/stderr. A private descriptor carries
 * the measurement. argv[2...] is the unmodified command line. */
#ifndef _WIN32
#define _DEFAULT_SOURCE
#define _DARWIN_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#include <stdio.h>
#include <stdlib.h>
#include <fcntl.h>

#ifdef _WIN32

#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <io.h>
#include <psapi.h>
#include <wchar.h>
#include <process.h>
typedef wchar_t argument;

static double millis(FILETIME time) {
    ULARGE_INTEGER value;
    value.LowPart = time.dwLowDateTime;
    value.HighPart = time.dwHighDateTime;
    return (double)value.QuadPart / 10000.0;
}

/* Quote using the inverse of the Microsoft C runtime's argv rules. */
static wchar_t *command_line(int count, wchar_t **args) {
    size_t capacity = 1;
    int i;
    wchar_t *line, *p;
    for (i = 0; i < count; ++i) capacity += 2 * wcslen(args[i]) + 3;
    line = calloc(capacity, sizeof(wchar_t));
    if (!line) return NULL;
    p = line;
    for (i = 0; i < count; ++i) {
        wchar_t *s = args[i];
        if (i) *p++ = L' ';
        *p++ = L'"';
        for (;;) {
            size_t slashes = 0;
            while (*s == L'\\') { ++slashes; ++s; }
            if (*s == L'"' || !*s) slashes *= 2;
            while (slashes--) *p++ = L'\\';
            if (!*s) break;
            if (*s == L'"') *p++ = L'\\';
            *p++ = *s++;
        }
        *p++ = L'"';
    }
    return line;
}

static int run(int argc, argument **argv, int in, int out, int err, FILE *report) {
    STARTUPINFOEXW si = {0};
    SIZE_T bytes = 0;
    BOOL initialized = FALSE;
    PROCESS_INFORMATION pi = {0};
    PROCESS_MEMORY_COUNTERS mem = {0};
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit = {0};
    FILETIME start = {0}, end = {0}, kernel = {0}, user = {0};
    DWORD exit_code = 0, error = 0;
    LARGE_INTEGER freq, begin;
    double wall_ms = 0;
    wchar_t *line;
    HANDLE job;
    line = command_line(argc - 2, argv + 2);
    if (!line) return 3;
    si.StartupInfo.cb = sizeof(si);
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = (HANDLE)_get_osfhandle(in);
    si.StartupInfo.hStdOutput = (HANDLE)_get_osfhandle(out);
    si.StartupInfo.hStdError = (HANDLE)_get_osfhandle(err);
    job = CreateJobObjectW(NULL, NULL);
    limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof(limit)))
        error = GetLastError();

    /* Assign the job inside CreateProcess. If the probe dies during launch,
       there must never be an unassigned child left holding the stdio pipes. */
    if (!error) {
        InitializeProcThreadAttributeList(NULL, 1, 0, &bytes);
        si.lpAttributeList = malloc(bytes);
        if (!si.lpAttributeList) error = ERROR_NOT_ENOUGH_MEMORY;
        else if (!InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &bytes)) error = GetLastError();
        else {
            initialized = TRUE;
            if (!UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST,
                                           &job, sizeof(job), NULL, NULL)) error = GetLastError();
        }
    }
    QueryPerformanceFrequency(&freq);
    QueryPerformanceCounter(&begin);
    if (!error && !CreateProcessW(NULL, line, NULL, NULL, TRUE, EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW,
                                  NULL, NULL, &si.StartupInfo, &pi)) error = GetLastError();
    if (!error) {
        LARGE_INTEGER finish;
        WaitForSingleObject(pi.hProcess, INFINITE);
        QueryPerformanceCounter(&finish);
        wall_ms = (finish.QuadPart - begin.QuadPart) * 1000.0 / freq.QuadPart;
        GetExitCodeProcess(pi.hProcess, &exit_code);
        GetProcessTimes(pi.hProcess, &start, &end, &kernel, &user);
        mem.cb = sizeof(mem);
        GetProcessMemoryInfo(pi.hProcess, &mem, sizeof(mem));
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
    if (initialized) DeleteProcThreadAttributeList(si.lpAttributeList);
    free(si.lpAttributeList);
    if (job) CloseHandle(job);
    free(line);
    if (error) fprintf(report, "{\"error\":%lu}", error);
    else fprintf(report, "{\"code\":%lu,\"signal\":0,\"wallMs\":%.6f,\"userMs\":%.6f,"
                         "\"systemMs\":%.6f,\"rss\":%llu,\"faults\":%lu}",
                 exit_code, wall_ms,
                 millis(user), millis(kernel), (unsigned long long)mem.PeakWorkingSetSize, mem.PageFaultCount);
    return ferror(report) ? 5 : 0;
}

#else

#include <errno.h>
#include <pthread.h>
#include <sys/resource.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/prctl.h>
#include <signal.h>
#endif

static double millis(struct timeval time) {
    return (double)time.tv_sec * 1000.0 + time.tv_usec / 1000.0;
}

typedef char argument;
static int run(int argc, argument **argv, int in, int out, int err, FILE *report) {
    (void)argc;
    int errors[2];
    if (pipe(errors) || fcntl(errors[1], F_SETFD, FD_CLOEXEC) == -1) return 3;
    struct timespec begin, finish;
    struct rusage usage = {0};
    int status = 0, problem = 0;
    clock_gettime(CLOCK_MONOTONIC, &begin);
    pid_t pid = fork();
    if (pid == 0) {
        close(errors[0]);
#ifdef __linux__
        prctl(PR_SET_PDEATHSIG, SIGKILL);
        if (getppid() == 1) _exit(125);
#endif
        if (in == 0 || (dup2(in, 0) >= 0 && dup2(out, 1) >= 0 && dup2(err, 2) >= 0))
            execvp(argv[2], argv + 2);
        problem = errno;
        ssize_t sent = write(errors[1], &problem, sizeof(problem));
        (void)sent;
        _exit(127);
    }
    close(errors[1]);
    if (pid < 0) return 4;
    while (wait4(pid, &status, 0, &usage) < 0) {
        if (errno != EINTR) return 5;
    }
    clock_gettime(CLOCK_MONOTONIC, &finish);
    while (read(errors[0], &problem, sizeof(problem)) < 0 && errno == EINTR) {}
    close(errors[0]);
    long long rss = usage.ru_maxrss;
#ifndef __APPLE__
    rss *= 1024;
#endif
    if (problem) fprintf(report, "{\"error\":%d}", problem);
    else fprintf(report, "{\"code\":%d,\"signal\":%d,\"wallMs\":%.6f,\"userMs\":%.6f,"
                         "\"systemMs\":%.6f,\"rss\":%lld,\"faults\":%ld,\"switches\":%ld}",
                 WIFEXITED(status) ? WEXITSTATUS(status) : -1, WIFSIGNALED(status) ? WTERMSIG(status) : 0,
                 (finish.tv_sec - begin.tv_sec) * 1000.0 + (finish.tv_nsec - begin.tv_nsec) / 1000000.0,
                 millis(usage.ru_utime), millis(usage.ru_stime), rss,
                 usage.ru_minflt + usage.ru_majflt, usage.ru_nvcsw + usage.ru_nivcsw);
    return ferror(report) ? 7 : 0;
}
#endif

#include "repeat.h"

#ifdef _WIN32
int wmain(int argc, argument **argv) {
#else
int main(int argc, argument **argv) {
#endif
    if (argc == 1) {
        puts("Benchline probe v2");
        return 0;
    }
#ifdef _WIN32
    if (argc < 3 || !SetHandleInformation((HANDLE)_get_osfhandle(3), HANDLE_FLAG_INHERIT, 0)) return 2;
    FILE *report = _fdopen(3, "wb");
#else
    if (argc < 3 || fcntl(3, F_SETFD, FD_CLOEXEC) == -1) return 2;
    FILE *report = fdopen(3, "w");
#endif
    if (!report) return 3;
    int result = argv[1][0] == '.' ? repeat(argc, argv, report) : run(argc, argv, 0, 1, 2, report);
    return fclose(report) ? 7 : result;
}
