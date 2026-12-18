// Host test parser config (compile: g++ test/test_parse.cpp -I jni -o /tmp/test_parse)
#include "config.h"
#include <cstdio>
#include <cstring>

static int failed = 0;
static void t(const char *name, int cond) {
    printf("%s %s\n", cond ? "PASS" : "FAIL", name);
    if (!cond) failed++;
}

int main() {
    GameConfig gc;

    // config lengkap: preset + custom
    const char *cfg1 =
        "# komentar\n"
        "enabled=1\n"
        "com.tencent.igfit=1\n"
        "com.tencent.igfit.level=3\n"
        "com.tencent.igfit.mode=texture\n"
        "com.dts.freefireth=0\n"
        "com.mobile.legends=1\n"
        "com.mobile.legends.mode=filter\n"
        "com.mygame.android=1\n"
        "com.mygame.android.level=5\n"
        "com.mygame.android.mode=texture\n";
    t("pkg aktif terdeteksi", pdConfigLookup(cfg1, "com.tencent.igfit", &gc) == 1);
    t("mode=texture terparse sebagai 1 (bug v1.0.1)", gc.mode == 1);
    t("level=3", gc.level == 3);
    t("pkg off tidak jadi target", pdConfigLookup(cfg1, "com.dts.freefireth", &gc) == 0);
    t("custom pkg aktif", pdConfigLookup(cfg1, "com.mygame.android", &gc) == 1 && gc.mode == 1 && gc.level == 5);
    t("pkg tak terdaftar bukan target", pdConfigLookup(cfg1, "com.other.game", &gc) == 0);
    t("key prefix tidak salah cocok", pdConfigLookup(cfg1, "com.tencent", &gc) == 0);

    // master off
    const char *cfg2 = "enabled=0\ncom.x=1\n";
    t("master off -> bukan target", pdConfigLookup(cfg2, "com.x", &gc) == 0);

    // mode bentuk angka (kompat lama)
    const char *cfg3 = "enabled=1\ncom.x=1\ncom.x.mode=1\ncom.x.level=99\n";
    t("mode=1 diterima", pdConfigLookup(cfg3, "com.x", &gc) == 1 && gc.mode == 1);
    t("level clamp 99 -> 5", gc.level == 5);

    // level bawah
    const char *cfg4 = "enabled=1\ncom.x=1\ncom.x.level=0\n";
    pdConfigLookup(cfg4, "com.x", &gc);
    t("level clamp 0 -> 1", gc.level == 1);

    // baris terakhir tanpa newline
    const char *cfg5 = "enabled=1\ncom.x=1";
    t("baris tanpa newline tetap terbaca", pdConfigLookup(cfg5, "com.x", &gc) == 1);

    // key=0 bukan target tapi level/mode tetap terbaca
    const char *cfg6 = "enabled=1\ncom.x=0\ncom.x.level=4\ncom.x.mode=texture\n";
    pdConfigLookup(cfg6, "com.x", &gc);
    t("pkg=0 bukan target", pdConfigLookup(cfg6, "com.x", &gc) == 0);
    t("level tetap terbaca saat off", gc.level == 4 && gc.mode == 1);

    // guard
    t("pkg null aman", pdConfigLookup(cfg1, "", &gc) == 0);
    t("text null aman", pdConfigLookup(nullptr, "com.x", &gc) == 0);

    printf(failed == 0 ? "ALL NATIVE TESTS PASSED\n" : "%d NATIVE TESTS FAILED\n", failed);
    return failed ? 1 : 0;
}
