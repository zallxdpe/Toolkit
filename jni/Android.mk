LOCAL_PATH := $(call my-dir)

include $(CLEAR_VARS)
LOCAL_MODULE := pixel_down
LOCAL_SRC_FILES := module.cpp
LOCAL_CFLAGS := -Oz -fno-exceptions -fno-rtti -Wall -Wextra
LOCAL_LDLIBS := -llog
include $(BUILD_SHARED_LIBRARY)
