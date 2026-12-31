// Included once in the pinned CLI, before its main function.
#include <asm/hwcap.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/auxv.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <unistd.h>

static bool studio_prepare_engine(char **argv) {
    const pid_t parent = getppid();
    if (parent <= 1 || prctl(PR_SET_PDEATHSIG, SIGKILL) != 0 || getppid() != parent) return false;
#ifndef STUDIO_DOTPROD
    // Both executables are installed together in the read-only APK library
    // directory. The baseline binary works on older arm64 cores too.
    const unsigned long required = HWCAP_ASIMDDP | HWCAP_FPHP | HWCAP_ASIMDHP;
    if ((getauxval(AT_HWCAP) & required) == required) {
        char path[4096];
        const ssize_t n = readlink("/proc/self/exe", path, sizeof(path)-1);
        if (n > 0) {
            path[n] = 0;
            char *leaf = strrchr(path, '/');
            const char fast[] = "/libstudio_acedot.so";
            if (leaf && !strcmp(leaf, "/libstudio_ace.so") && sizeof(fast) <= sizeof(path)-(leaf-path)) {
                memcpy(leaf, fast, sizeof(fast));
                execv(path, argv);
            }
        }
    }
#endif
    setpriority(PRIO_PROCESS, 0, 10);
    // Restrict only this worker and its future threads. Respect the
    // scheduler's allowed CPUs. Keep its default policy if sysfs is hidden.
    cpu_set_t allowed, efficient;
    if (sched_getaffinity(0, sizeof(allowed), &allowed) == 0) {
        CPU_ZERO(&efficient);
        int lowest = 0;
        for (int i = 0; i < CPU_SETSIZE; ++i) {
            if (!CPU_ISSET(i, &allowed)) continue;
            char path[128];
            snprintf(path, sizeof(path), "/sys/devices/system/cpu/cpu%d/cpu_capacity", i);
            FILE *f = fopen(path, "r");
            if (!f) return true;
            int value = 0;
            const bool valid = fscanf(f, "%d", &value) == 1 && value > 0;
            fclose(f);
            if (!valid) return true;
            if (!lowest || value < lowest) {
                CPU_ZERO(&efficient);
                lowest = value;
            }
            if (value == lowest) CPU_SET(i, &efficient);
        }
        if (lowest) sched_setaffinity(0, sizeof(efficient), &efficient);
    }
    return true;
}
