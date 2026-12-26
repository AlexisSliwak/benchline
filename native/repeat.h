/* For repeated no-input commands the parent requests one fresh target at a
 * time. Each target gets private pipes. A length of zero terminates one
 * stream, so arbitrary output, including binary zeros, cannot forge an EOF. */
#ifdef _WIN32
typedef HANDLE thread;
#define close_fd _close
#define read_fd _read
#define write_fd _write
#else
typedef pthread_t thread;
#define close_fd close
#define read_fd read
#define write_fd write
#endif

struct relay {
    int fd[2], destination;
    thread worker;
};

#ifdef _WIN32
static unsigned __stdcall forward(void *context) {
#else
static void *forward(void *context) {
#endif
    struct relay *stream = context;
    unsigned char frame[4 + 32768];
    int size;
    do {
        size = (int)read_fd(stream->fd[0], frame + 4, sizeof(frame) - 4);
#ifndef _WIN32
        if (size < 0 && errno == EINTR) continue;
#endif
        if (size < 0) _exit(8);
        frame[0] = (unsigned char)size;
        frame[1] = (unsigned char)(size >> 8);
        frame[2] = frame[3] = 0;
        for (int offset = 0; offset < size + 4; ) {
            int sent = (int)write_fd(stream->destination, frame + offset, size + 4 - offset);
#ifndef _WIN32
            if (sent < 0 && errno == EINTR) continue;
#endif
            if (sent <= 0) _exit(8);
            offset += sent;
        }
    } while (size);
    close_fd(stream->fd[0]);
    return 0;
}

static int start_relay(struct relay *stream, int destination) {
    stream->destination = destination;
#ifdef _WIN32
    if (_pipe(stream->fd, 65536, _O_BINARY | _O_NOINHERIT) ||
        !SetHandleInformation((HANDLE)_get_osfhandle(stream->fd[1]), HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)) return 1;
    stream->worker = (HANDLE)_beginthreadex(NULL, 0, forward, stream, 0, NULL);
    return !stream->worker;
#else
    if (pipe(stream->fd) || fcntl(stream->fd[0], F_SETFD, FD_CLOEXEC) ||
        fcntl(stream->fd[1], F_SETFD, FD_CLOEXEC)) return 1;
    return pthread_create(&stream->worker, NULL, forward, stream);
#endif
}

static void join_relay(struct relay *stream) {
#ifdef _WIN32
    WaitForSingleObject(stream->worker, INFINITE);
    CloseHandle(stream->worker);
#else
    pthread_join(stream->worker, NULL);
#endif
}

static int repeat(int argc, argument **argv, FILE *report) {
#ifdef _WIN32
    for (int i = 0; i < 3; ++i) {
        if (!SetHandleInformation((HANDLE)_get_osfhandle(i), HANDLE_FLAG_INHERIT, 0) ||
            _setmode(i, _O_BINARY) < 0) return 8;
    }
    int in = _open("NUL", _O_RDONLY | _O_BINARY);
#else
    int in = open("/dev/null", O_RDONLY | O_CLOEXEC);
#endif
    if (in < 0) return 8;
    while (getchar() == 'R') {
        struct relay out, err;
        if (start_relay(&out, 1) || start_relay(&err, 2)) _exit(8);
        int result = run(argc, argv, in, out.fd[1], err.fd[1], report);
        close_fd(out.fd[1]);
        close_fd(err.fd[1]);
        join_relay(&out);
        join_relay(&err);
        if (result || fputc('\n', report) == EOF || fflush(report)) return 8;
    }
    close_fd(in);
    return 0;
}
