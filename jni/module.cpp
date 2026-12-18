/*
 * Pixel Downgrader v2 - Zygisk module
 * Menurunkan kualitas visual game dengan mem-hook GLES texture API:
 *  - mode "filter": paksa texture filter LINEAR -> NEAREST (tampak pixelated)
 *  - mode "texture": + downscale texture upload saat glTexImage2D/glTexSubImage2D
 *
 * v2: paket target TIDAK lagi di-hardcode. Companion membaca config.prop
 * dan menerima paket apa pun yang terdaftar (preset atau custom dari WebUI).
 *
 * zygisk.hpp berasal dari topjohnwu/Magisk (GPL-3.0).
 */
#include <jni.h>
#include <pthread.h>
#include <unistd.h>
#include <cstring>
#include <cstdint>
#include <cstdlib>
#include <cstdio>
#include <dlfcn.h>
#include <elf.h>
#include <link.h>
#include <sys/stat.h>
#include <android/log.h>
#include "zygisk.hpp"
#include "config.h"

#define LOG_TAG "PixelDown"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

using namespace zygisk;

static const char *CONFIG_PATH = "/data/adb/modules/toolkit/config.prop";

// GLES enum values (samakan dengan <GLES/gl.h>/<GLES2/gl2.h>)
#define PD_GL_NEAREST 0x2600
#define PD_GL_LINEAR 0x2601
#define PD_GL_NEAREST_MIPMAP_NEAREST 0x2700
#define PD_GL_LINEAR_MIPMAP_NEAREST 0x2701
#define PD_GL_NEAREST_MIPMAP_LINEAR 0x2702
#define PD_GL_LINEAR_MIPMAP_LINEAR 0x2703
#define PD_GL_TEXTURE_2D 0x0DE1
#define PD_GL_TEXTURE_MIN_FILTER 0x2801
#define PD_GL_TEXTURE_MAG_FILTER 0x2800
#define PD_GL_UNSIGNED_BYTE 0x1401
#define PD_GL_RGBA 0x1908
#define PD_GL_RGB 0x1904

struct ActiveConfig {
    bool enabled = false;
    int level = 2;
    int mode = 0;
};

static ActiveConfig g_cfg;
static bool g_active = false;
static char g_buf[4096];
static size_t g_buflen = 0;
static pthread_t g_hookThread;

static int factorFor(int level) {
    if (level < 1) return 2;
    if (level > 5) return 6;
    return level + 1; // 2,3,4,5,6
}

// ---------------- parse balikan companion: "target=\nlevel=\nmode=" ----------------
static void parseCompanionReply(const char *text) {
    g_cfg = ActiveConfig();
    const char *p = text;
    char line[128];
    while (*p) {
        size_t l = strcspn(p, "\n");
        if (l >= sizeof(line)) l = sizeof(line) - 1;
        memcpy(line, p, l);
        line[l] = '\0';
        p += l;
        if (*p == '\n') p++;
        if (strncmp(line, "target=", 7) == 0) g_cfg.enabled = (line[7] == '1');
        else if (strncmp(line, "level=", 6) == 0) g_cfg.level = atoi(line + 6);
        else if (strncmp(line, "mode=", 5) == 0) g_cfg.mode = atoi(line + 5);
    }
}

// ---------------- real function pointers ----------------
typedef void (*t_glTexParameteri)(uint32_t, int32_t, int32_t);
typedef void (*t_glTexParameterf)(uint32_t, int32_t, float);
typedef void (*t_glTexParameteriv)(uint32_t, int32_t, const int32_t *);
typedef void (*t_glTexParameterfv)(uint32_t, int32_t, const float *);
typedef void (*t_glTexParameterx)(uint32_t, int32_t, int32_t);
typedef void (*t_glTexParameterxv)(uint32_t, int32_t, const int32_t *);
typedef void (*t_glTexImage2D)(uint32_t, int32_t, int32_t, int32_t, int32_t, int32_t, uint32_t, uint32_t, const void *);
typedef void (*t_glTexSubImage2D)(uint32_t, int32_t, int32_t, int32_t, int32_t, int32_t, uint32_t, uint32_t, const void *);

static t_glTexParameteri real_glTexParameteri;
static t_glTexParameterf real_glTexParameterf;
static t_glTexParameteriv real_glTexParameteriv;
static t_glTexParameterfv real_glTexParameterfv;
static t_glTexParameterx real_glTexParameterx;
static t_glTexParameterxv real_glTexParameterxv;
static t_glTexImage2D real_glTexImage2D;
static t_glTexSubImage2D real_glTexSubImage2D;

static inline int mapFilterInt(int p) {
    switch (p) {
        case PD_GL_LINEAR: return PD_GL_NEAREST;
        case PD_GL_LINEAR_MIPMAP_NEAREST: return PD_GL_NEAREST_MIPMAP_NEAREST;
        case PD_GL_LINEAR_MIPMAP_LINEAR: return PD_GL_NEAREST_MIPMAP_LINEAR;
        default: return p;
    }
}
static inline float mapFilterFloat(float p) {
    return (float)mapFilterInt((int)p);
}

static void h_glTexParameteri(uint32_t target, int32_t pname, int32_t param) {
    if (pname == PD_GL_TEXTURE_MIN_FILTER || pname == PD_GL_TEXTURE_MAG_FILTER)
        param = mapFilterInt(param);
    real_glTexParameteri(target, pname, param);
}
static void h_glTexParameterf(uint32_t target, int32_t pname, float param) {
    if (pname == PD_GL_TEXTURE_MIN_FILTER || pname == PD_GL_TEXTURE_MAG_FILTER)
        param = mapFilterFloat(param);
    real_glTexParameterf(target, pname, param);
}
static void h_glTexParameteriv(uint32_t target, int32_t pname, const int32_t *params) {
    int32_t tmp[4];
    if ((pname == PD_GL_TEXTURE_MIN_FILTER || pname == PD_GL_TEXTURE_MAG_FILTER) && params) {
        memcpy(tmp, params, sizeof(int32_t));
        tmp[0] = mapFilterInt(tmp[0]);
        params = tmp;
    }
    real_glTexParameteriv(target, pname, params);
}
static void h_glTexParameterfv(uint32_t target, int32_t pname, const float *params) {
    float tmp[4];
    if ((pname == PD_GL_TEXTURE_MIN_FILTER || pname == PD_GL_TEXTURE_MAG_FILTER) && params) {
        memcpy(tmp, params, sizeof(float));
        tmp[0] = mapFilterFloat(tmp[0]);
        params = tmp;
    }
    real_glTexParameterfv(target, pname, params);
}
static void h_glTexParameterx(uint32_t target, int32_t pname, int32_t param) {
    if (pname == PD_GL_TEXTURE_MIN_FILTER || pname == PD_GL_TEXTURE_MAG_FILTER)
        param = mapFilterInt(param);
    real_glTexParameterx(target, pname, param);
}
static void h_glTexParameterxv(uint32_t target, int32_t pname, const int32_t *params) {
    int32_t tmp[4];
    if ((pname == PD_GL_TEXTURE_MIN_FILTER || pname == PD_GL_TEXTURE_MAG_FILTER) && params) {
        memcpy(tmp, params, sizeof(int32_t));
        tmp[0] = mapFilterInt(tmp[0]);
        params = tmp;
    }
    real_glTexParameterxv(target, pname, params);
}

// ---------- texture downscale (mode "texture") ----------
static bool shouldDownscale(uint32_t format, uint32_t type) {
    return g_cfg.mode == 1 &&
           (format == PD_GL_RGBA || format == PD_GL_RGB) &&
           type == PD_GL_UNSIGNED_BYTE;
}

// box-filter downsample RGBA/RGB in-place ke buffer baru (caller free)
static void *downsample(const void *src, int sw, int sh, int bpp, int dw, int dh) {
    if (dw < 1 || dh < 1) return nullptr;
    size_t outSize = (size_t)dw * dh * bpp;
    uint8_t *out = (uint8_t *)malloc(outSize);
    if (!out) return nullptr;
    const uint8_t *in = (const uint8_t *)src;
    for (int y = 0; y < dh; y++) {
        int sy0 = (y * sh) / dh;
        int sy1 = ((y + 1) * sh) / dh;
        if (sy1 <= sy0) sy1 = sy0 + 1;
        for (int x = 0; x < dw; x++) {
            int sx0 = (x * sw) / dw;
            int sx1 = ((x + 1) * sw) / dw;
            if (sx1 <= sx0) sx1 = sx0 + 1;
            uint32_t acc[3] = {0, 0, 0};
            uint32_t cnt = 0;
            for (int sy = sy0; sy < sy1 && sy < sh; sy++) {
                for (int sx = sx0; sx < sx1 && sx < sw; sx++) {
                    const uint8_t *p = in + ((size_t)sy * sw + sx) * bpp;
                    acc[0] += p[0]; acc[1] += p[1]; acc[2] += p[2];
                    cnt++;
                }
            }
            uint8_t *o = out + ((size_t)y * dw + x) * bpp;
            if (bpp == 4) o[3] = 255;
            if (cnt) {
                o[0] = (uint8_t)(acc[0] / cnt);
                o[1] = (uint8_t)(acc[1] / cnt);
                o[2] = (uint8_t)(acc[2] / cnt);
            }
        }
    }
    return out;
}

static void h_glTexImage2D(uint32_t target, int32_t level, int32_t internalformat,
                           int32_t width, int32_t height, int32_t border,
                           uint32_t format, uint32_t type, const void *data) {
    if (data && shouldDownscale(format, type) && target == PD_GL_TEXTURE_2D) {
        int factor = factorFor(g_cfg.level);
        if (width > factor && height > factor) {
            int dw = width / factor, dh = height / factor;
            int bpp = (format == PD_GL_RGBA) ? 4 : 3;
            void *small = downsample(data, width, height, bpp, dw, dh);
            if (small) {
                real_glTexImage2D(target, level, internalformat, dw, dh, border,
                                  format, type, small);
                free(small);
                return;
            }
        }
    }
    real_glTexImage2D(target, level, internalformat, width, height, border,
                      format, type, data);
}

static void h_glTexSubImage2D(uint32_t target, int32_t level, int32_t xoffset,
                              int32_t yoffset, int32_t width, int32_t height,
                              uint32_t format, uint32_t type, const void *data) {
    if (data && shouldDownscale(format, type) && target == PD_GL_TEXTURE_2D) {
        int factor = factorFor(g_cfg.level);
        if (width > factor && height > factor) {
            int dw = width / factor, dh = height / factor;
            int bpp = (format == PD_GL_RGBA) ? 4 : 3;
            void *small = downsample(data, width, height, bpp, dw, dh);
            if (small) {
                real_glTexSubImage2D(target, level, xoffset / factor, yoffset / factor,
                                     dw, dh, format, type, small);
                free(small);
                return;
            }
        }
    }
    real_glTexSubImage2D(target, level, xoffset, yoffset, width, height,
                         format, type, data);
}

// ---------------- PLT/GOT hook engine ----------------
#if defined(__aarch64__)
#define PD_R_SYM(i)      ((i) >> 32)
#define PD_R_TYPE(i)     ((uint32_t)(i))
#define PD_R_JUMP_SLOT   1026  // R_AARCH64_JUMP_SLOT
#define PD_R_GLOB_DAT    1025  // R_AARCH64_GLOB_DAT
#else
#define PD_R_SYM(i)      ((i) >> 8)
#define PD_R_TYPE(i)     ((i) & 0xff)
#define PD_R_JUMP_SLOT   22    // R_ARM_JUMP_SLOT
#define PD_R_GLOB_DAT    21    // R_ARM_GLOB_DAT
#endif

struct HookEntry {
    const char *symbol;
    void *hook;
    void **backup;
};

static HookEntry g_hooks[] = {
    {"glTexParameteri", (void *)h_glTexParameteri, (void **)&real_glTexParameteri},
    {"glTexParameterf", (void *)h_glTexParameterf, (void **)&real_glTexParameterf},
    {"glTexParameteriv", (void *)h_glTexParameteriv, (void **)&real_glTexParameteriv},
    {"glTexParameterfv", (void *)h_glTexParameterfv, (void **)&real_glTexParameterfv},
    {"glTexParameterx", (void *)h_glTexParameterx, (void **)&real_glTexParameterx},
    {"glTexParameterxv", (void *)h_glTexParameterxv, (void **)&real_glTexParameterxv},
    {"glTexImage2D", (void *)h_glTexImage2D, (void **)&real_glTexImage2D},
    {"glTexSubImage2D", (void *)h_glTexSubImage2D, (void **)&real_glTexSubImage2D},
};
static const int HOOK_COUNT = sizeof(g_hooks) / sizeof(g_hooks[0]);

static const char *g_selfLib = nullptr;
static volatile int g_remaining = HOOK_COUNT;

static void resolveRealFunctions() {
    const char *libs[] = {"libGLESv2.so", "libGLESv1_CM.so"};
    for (const char *lib : libs) {
        void *h = dlopen(lib, RTLD_NOW | RTLD_NOLOAD);
        if (!h) continue;
        for (int i = 0; i < HOOK_COUNT; i++) {
            if (*g_hooks[i].backup) continue;
            void *sym = dlsym(h, g_hooks[i].symbol);
            if (sym) *g_hooks[i].backup = sym;
        }
        dlclose(h);
    }
}

static void patchGOT(uintptr_t base, ElfW(Dyn) *dyn) {
    ElfW(Sym) *symtab = nullptr;
    const char *strtab = nullptr;
    ElfW(Rel) *rel = nullptr;
    ElfW(Rela) *rela = nullptr;
    size_t relsz = 0, relasz = 0, relent = 0, relaent = 0;
    for (ElfW(Dyn) *d = dyn; d->d_tag != DT_NULL; d++) {
        switch (d->d_tag) {
            case DT_SYMTAB: symtab = (ElfW(Sym) *)(base + (uintptr_t)d->d_un.d_ptr); break;
            case DT_STRTAB: strtab = (const char *)(base + (uintptr_t)d->d_un.d_ptr); break;
            case DT_REL: rel = (ElfW(Rel) *)(base + (uintptr_t)d->d_un.d_ptr); break;
            case DT_RELA: rela = (ElfW(Rela) *)(base + (uintptr_t)d->d_un.d_ptr); break;
            case DT_RELSZ: relsz = d->d_un.d_val; break;
            case DT_RELASZ: relasz = d->d_un.d_val; break;
            case DT_RELENT: relent = d->d_un.d_val; break;
            case DT_RELAENT: relaent = d->d_un.d_val; break;
        }
    }
    auto patchOne = [&](ElfW(Word) symIdx, void **slot) {
        if (!symtab || !strtab || symIdx == 0) return;
        const char *name = strtab + symtab[symIdx].st_name;
        for (int i = 0; i < HOOK_COUNT; i++) {
            if (strcmp(name, g_hooks[i].symbol) != 0) continue;
            if (!*g_hooks[i].backup) return; // real belum ketemu
            void *cur = *slot;
            if (cur == g_hooks[i].hook) return; // sudah dipatch
            *slot = g_hooks[i].hook;
            if (g_remaining > 0) g_remaining--;
            return;
        }
    };
    if (rel && relsz && relent) {
        size_t n = relsz / relent;
        for (size_t i = 0; i < n; i++) {
            ElfW(Rel) *r = &rel[i];
            if (PD_R_TYPE(r->r_info) == PD_R_JUMP_SLOT || PD_R_TYPE(r->r_info) == PD_R_GLOB_DAT)
                patchOne(PD_R_SYM(r->r_info), (void **)(base + (uintptr_t)r->r_offset));
        }
    }
    if (rela && relasz && relaent) {
        size_t n = relasz / relaent;
        for (size_t i = 0; i < n; i++) {
            ElfW(Rela) *r = &rela[i];
            if (PD_R_TYPE(r->r_info) == PD_R_JUMP_SLOT || PD_R_TYPE(r->r_info) == PD_R_GLOB_DAT)
                patchOne(PD_R_SYM(r->r_info), (void **)(base + (uintptr_t)r->r_offset));
        }
    }
}

static int phdrCallback(struct dl_phdr_info *info, size_t, void *) {
    const char *name = info->dlpi_name;
    if (!name || !name[0]) return 0;               // main executable
    if (g_selfLib && strstr(name, g_selfLib)) return 0; // lib modul sendiri
    if (strstr(name, "libGLESv2") || strstr(name, "libGLESv1")) return 0;
    for (int i = 0; i < info->dlpi_phnum; i++) {
        if (info->dlpi_phdr[i].p_type == PT_DYNAMIC) {
            ElfW(Dyn) *dyn = (ElfW(Dyn) *)(info->dlpi_addr + info->dlpi_phdr[i].p_vaddr);
            patchGOT((uintptr_t)info->dlpi_addr, dyn);
            break;
        }
    }
    return 0;
}

static void *hookThread(void *) {
    // lib game biasanya belum ke-load saat postAppSpecialize; scan berkala
    int ms = 500;
    for (int tick = 0; tick < 150 && g_remaining > 0; tick++) {
        usleep(ms * 1000);
        resolveRealFunctions();
        dl_iterate_phdr(phdrCallback, nullptr);
        if (tick > 40) ms = 1500;      // longgarkan setelah ~20 detik
        if (tick > 80) ms = 4000;      // longgarkan lagi setelah ~1 menit
    }
    LOGI("hook thread selesai, remaining=%d", g_remaining);
    return nullptr;
}

// ---------------- companion (proses root zygisk) ----------------
// Protokol v2: modul kirim nama paket (4-byte len + bytes),
// companion baca config.prop, balas 4-byte len + payload teks:
//   target=0|1\nlevel=<1..5>\nmode=0|1\n
static void companionHandler(int fd) {
    char name[256] = {0};
    uint32_t len = 0;
    if (read(fd, &len, sizeof(len)) != (ssize_t)sizeof(len) || len == 0 || len >= sizeof(name)) return;
    size_t got = 0;
    while (got < len) {
        ssize_t r = read(fd, name + got, len - got);
        if (r <= 0) return;
        got += (size_t)r;
    }

    static char cfgText[16384];
    size_t n = 0;
    FILE *f = fopen(CONFIG_PATH, "r");
    if (f) {
        n = fread(cfgText, 1, sizeof(cfgText) - 1, f);
        fclose(f);
    }
    cfgText[n] = '\0';

    GameConfig gc;
    int target = pdConfigLookup(cfgText, name, &gc);

    char out[160];
    int m = snprintf(out, sizeof(out), "target=%d\nlevel=%d\nmode=%d\n",
                     target, gc.level, gc.mode);
    if (m <= 0) return;
    uint32_t outLen = (uint32_t)m;
    ssize_t w1 = write(fd, &outLen, sizeof(outLen));
    ssize_t w2 = write(fd, out, m);
    (void)w1; (void)w2;
}

// ---------------- module class ----------------
class PixelDown : public ModuleBase {
public:
    void onLoad(Api *api, JNIEnv *env) override {
        this->api = api;
        this->env = env;
        Dl_info di{};
        if (dladdr((void *)&companionHandler, &di) && di.dli_fname)
            g_selfLib = di.dli_fname;
    }

    void preAppSpecialize(AppSpecializeArgs *args) override {
        if (!args || !args->nice_name) return;
        const char *name = env->GetStringUTFChars(args->nice_name, nullptr);
        if (!name) return;

        g_active = false;
        g_buflen = 0;
        int fd = api->connectCompanion();
        if (fd >= 0) {
            uint32_t len = (uint32_t)strlen(name);
            if (write(fd, &len, sizeof(len)) == (ssize_t)sizeof(len) &&
                write(fd, name, len) == (ssize_t)len) {
                uint32_t rlen = 0;
                if (read(fd, &rlen, sizeof(rlen)) == (ssize_t)sizeof(rlen) &&
                    rlen > 0 && rlen < sizeof(g_buf)) {
                    size_t got = 0;
                    while (got < rlen) {
                        ssize_t r = read(fd, g_buf + got, rlen - got);
                        if (r <= 0) break;
                        got += (size_t)r;
                    }
                    g_buf[got] = '\0';
                    g_buflen = got;
                }
            }
            close(fd);
        }
        if (g_buflen == 0) {
            env->ReleaseStringUTFChars(args->nice_name, name);
            return; // tanpa jawaban companion: jangan sentuh proses ini
        }
        parseCompanionReply(g_buf);
        g_active = g_cfg.enabled;
        if (g_cfg.enabled)
            LOGI("target %s aktif (level=%d mode=%d)", name, g_cfg.level, g_cfg.mode);
        env->ReleaseStringUTFChars(args->nice_name, name);
    }

    void postAppSpecialize(const AppSpecializeArgs *) override {
        if (!g_active) return;
        if (pthread_create(&g_hookThread, nullptr, hookThread, nullptr) != 0) {
            resolveRealFunctions();
            dl_iterate_phdr(phdrCallback, nullptr);
        } else {
            pthread_detach(g_hookThread);
        }
    }

private:
    Api *api = nullptr;
    JNIEnv *env = nullptr;
};

REGISTER_ZYGISK_MODULE(PixelDown)
REGISTER_ZYGISK_COMPANION(companionHandler)
