/*
 * Pixel Downgrader - parser config.prop bersama (header-only).
 * Dipakai oleh companion (proses root, zygisk) dan oleh test host C++.
 *
 * Format config.prop: baris key=value, '#' = komentar, baris kosong diabaikan.
 *   enabled=0|1                     -> master switch
 *   <pkg>=0|1                       -> per-paket switch (paket apa pun: preset ATAU custom)
 *   <pkg>.mode=filter|texture       -> 0=filter, 1=texture
 *   <pkg>.level=1..5                -> tingkat pixelation
 *
 * Paket dianggap "target" hanya jika ada baris <pkg>=1 DAN enabled=1.
 * Pencocokan key harus persis (bukan prefix), jadi "com.foo" tidak
 * akan pernah cocok dengan baris "com.foo.level=...".
 */
#ifndef PIXEL_DOWN_CONFIG_H
#define PIXEL_DOWN_CONFIG_H

#include <cstring>
#include <cstdlib>
#include <cstdio>

struct GameConfig {
    bool pkgOn = false;   // baris <pkg>=1 ada
    bool globalOn = false;
    int level = 2;        // 1..5 (di-clamp)
    int mode = 0;         // 0=filter, 1=texture
};

// mode menerima "filter"/"0" dan "texture"/"1" (v1.0.1 pernah bug: atoi("texture")=0)
static inline int pdParseMode(const char *v) {
    if (!v || !v[0]) return 0;
    if (strcmp(v, "texture") == 0 || strcmp(v, "1") == 0) return 1;
    return 0;
}

static inline int pdParseLevel(const char *v) {
    if (!v || !v[0]) return 2;
    int n = atoi(v);
    if (n < 1) n = 1;
    if (n > 5) n = 5;
    return n;
}

/*
 * Scan text (key=value per baris). Return 1 jika pkg adalah target aktif
 * (enabled=1 DAN <pkg>=1). level/mode selalu diisi dari config bila ada.
 */
static inline int pdConfigLookup(const char *text, const char *pkg, GameConfig *out) {
    GameConfig cfg;
    if (out) *out = cfg;
    if (!text || !pkg || !pkg[0]) return 0;

    char keyOn[320], keyLvl[320], keyMode[320];
    snprintf(keyOn,   sizeof(keyOn),   "%s=", pkg);
    snprintf(keyLvl,  sizeof(keyLvl),  "%s.level=", pkg);
    snprintf(keyMode, sizeof(keyMode), "%s.mode=", pkg);
    const size_t onLen = strlen(keyOn), lvlLen = strlen(keyLvl), modeLen = strlen(keyMode);

    const char *p = text;
    char line[512];
    while (*p) {
        size_t l = strcspn(p, "\n");
        if (l >= sizeof(line)) l = sizeof(line) - 1;
        memcpy(line, p, l);
        line[l] = '\0';
        p += l;
        if (*p == '\n') p++;

        char *hash = strchr(line, '#');
        if (hash && (hash == line || hash[-1] != '\\')) hash[0] = '\0'; // buang komentar
        char *eq = strchr(line, '=');
        if (!eq) continue;
        const char *v = eq + 1;
        size_t keyLen = (size_t)(eq - line);

        if (keyLen == 7 && strncmp(line, "enabled", 7) == 0) {
            cfg.globalOn = (v[0] == '1');
        } else if (keyLen == onLen - 1 && strncmp(line, keyOn, keyLen) == 0) {
            cfg.pkgOn = (v[0] == '1');
        } else if (strncmp(line, keyLvl, lvlLen) == 0) {
            cfg.level = pdParseLevel(v);
        } else if (strncmp(line, keyMode, modeLen) == 0) {
            cfg.mode = pdParseMode(v);
        }
    }
    if (out) *out = cfg;
    return (cfg.globalOn && cfg.pkgOn) ? 1 : 0;
}

#endif // PIXEL_DOWN_CONFIG_H
