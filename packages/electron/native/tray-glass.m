#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>
#include <math.h>
#include <node_api.h>
#include <stdlib.h>
#include <string.h>

static char kTrayGlassViewKey = 0;

static bool IsGlassEffectSupported(void) {
  return NSClassFromString(@"NSGlassEffectView") != nil;
}

static NSView *UnwrapContentView(napi_env env, napi_value value) {
  bool isBuffer = false;
  if (napi_is_buffer(env, value, &isBuffer) != napi_ok || !isBuffer) {
    return nil;
  }
  void *data = NULL;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok || data == NULL || length < sizeof(void *)) {
    return nil;
  }
  NSView * __unsafe_unretained view = *(NSView * __unsafe_unretained const *)data;
  if (view == nil || ![view isKindOfClass:[NSView class]]) {
    return nil;
  }
  return view;
}

static bool ReadOptionalDouble(napi_env env, napi_value obj, const char *key, double *out) {
  bool hasProp = false;
  if (napi_has_named_property(env, obj, key, &hasProp) != napi_ok || !hasProp) {
    return false;
  }
  napi_value val = NULL;
  if (napi_get_named_property(env, obj, key, &val) != napi_ok) {
    return false;
  }
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, val, &type) != napi_ok || type != napi_number) {
    return false;
  }
  double number = 0;
  if (napi_get_value_double(env, val, &number) != napi_ok || !isfinite(number)) {
    return false;
  }
  *out = number;
  return true;
}

static NSString *ReadOptionalNSString(napi_env env, napi_value obj, const char *key) {
  bool hasProp = false;
  if (napi_has_named_property(env, obj, key, &hasProp) != napi_ok || !hasProp) {
    return nil;
  }
  napi_value val = NULL;
  if (napi_get_named_property(env, obj, key, &val) != napi_ok) {
    return nil;
  }
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, val, &type) != napi_ok || type != napi_string) {
    return nil;
  }
  size_t len = 0;
  if (napi_get_value_string_utf8(env, val, NULL, 0, &len) != napi_ok) {
    return nil;
  }
  char *buf = (char *)malloc(len + 1);
  if (buf == NULL) {
    return nil;
  }
  size_t copied = 0;
  napi_status status = napi_get_value_string_utf8(env, val, buf, len + 1, &copied);
  NSString *result = (status == napi_ok) ? [[NSString alloc] initWithBytes:buf length:copied encoding:NSUTF8StringEncoding] : nil;
  free(buf);
  return result;
}

static CGFloat ClampUnit(double v) {
  if (v < 0.0) return 0.0;
  if (v > 1.0) return 1.0;
  return (CGFloat)v;
}

static NSColor *ReadOptionalTintColor(napi_env env, napi_value obj, bool *hasKey) {
  *hasKey = false;
  bool hasProp = false;
  if (napi_has_named_property(env, obj, "tintColor", &hasProp) != napi_ok || !hasProp) {
    return nil;
  }
  *hasKey = true;
  napi_value val = NULL;
  if (napi_get_named_property(env, obj, "tintColor", &val) != napi_ok) {
    return nil;
  }
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, val, &type) != napi_ok || type != napi_object) {
    return nil;
  }
  double r = 0, g = 0, b = 0, a = 0;
  if (!ReadOptionalDouble(env, val, "r", &r) ||
      !ReadOptionalDouble(env, val, "g", &g) ||
      !ReadOptionalDouble(env, val, "b", &b) ||
      !ReadOptionalDouble(env, val, "a", &a)) {
    return nil;
  }
  return [NSColor colorWithSRGBRed:ClampUnit(r) green:ClampUnit(g) blue:ClampUnit(b) alpha:ClampUnit(a)];
}

static void ApplyWindowAppearance(NSWindow *window, NSString *theme) {
  if (window == nil || theme == nil) {
    return;
  }
  if ([theme isEqualToString:@"dark"]) {
    window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
  } else if ([theme isEqualToString:@"light"]) {
    window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
  } else {
    window.appearance = nil;
  }
}

static napi_value IsSupported(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value result = NULL;
  napi_get_boolean(env, IsGlassEffectSupported(), &result);
  return result;
}

static napi_value ApplyGlass(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2] = {NULL, NULL};
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);

  napi_value falseVal = NULL;
  napi_get_boolean(env, false, &falseVal);

  if (argc < 1 || !IsGlassEffectSupported()) {
    return falseVal;
  }

  NSView *contentView = UnwrapContentView(env, argv[0]);
  if (contentView == nil) {
    return falseVal;
  }
  NSWindow *window = contentView.window;
  if (window == nil) {
    return falseVal;
  }

  double cornerRadius = 16.0;
  NSString *styleName = @"regular";
  NSString *themeName = nil;
  bool hasTint = false;
  NSColor *tintColor = nil;

  if (argc >= 2 && argv[1] != NULL) {
    napi_valuetype optType = napi_undefined;
    if (napi_typeof(env, argv[1], &optType) == napi_ok && optType == napi_object) {
      ReadOptionalDouble(env, argv[1], "cornerRadius", &cornerRadius);
      NSString *parsedStyle = ReadOptionalNSString(env, argv[1], "style");
      if (parsedStyle != nil) {
        styleName = parsedStyle;
      }
      themeName = ReadOptionalNSString(env, argv[1], "theme");
      tintColor = ReadOptionalTintColor(env, argv[1], &hasTint);
    }
  }

  __block bool applied = false;
  void (^applyBlock)(void) = ^{
    @autoreleasepool {
      Class glassClass = NSClassFromString(@"NSGlassEffectView");
      if (glassClass == nil) {
        return;
      }

      window.opaque = NO;
      window.backgroundColor = [NSColor clearColor];
      if (themeName != nil) {
        ApplyWindowAppearance(window, themeName);
      }

      NSView *glassView = objc_getAssociatedObject(contentView, &kTrayGlassViewKey);
      if (glassView == nil || glassView.superview != contentView) {
        if (glassView != nil) {
          [glassView removeFromSuperview];
        }
        glassView = [[glassClass alloc] initWithFrame:contentView.bounds];
        glassView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        glassView.wantsLayer = YES;
        [contentView addSubview:glassView positioned:NSWindowBelow relativeTo:nil];
        objc_setAssociatedObject(contentView, &kTrayGlassViewKey, glassView, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      } else {
        glassView.frame = contentView.bounds;
      }

      CGFloat radius = (CGFloat)(cornerRadius >= 0.0 ? cornerRadius : 0.0);
      if (@available(macOS 26.0, *)) {
        NSGlassEffectView *typedGlass = (NSGlassEffectView *)glassView;
        typedGlass.cornerRadius = radius;
        typedGlass.style = [styleName isEqualToString:@"clear"]
          ? NSGlassEffectViewStyleClear
          : NSGlassEffectViewStyleRegular;
        if (hasTint) {
          typedGlass.tintColor = tintColor;
        }
      }

      contentView.wantsLayer = YES;
      if (contentView.layer != nil) {
        contentView.layer.backgroundColor = [NSColor clearColor].CGColor;
        contentView.layer.cornerRadius = radius;
        contentView.layer.masksToBounds = YES;
      }

      [window invalidateShadow];
      applied = true;
    }
  };

  if ([NSThread isMainThread]) {
    applyBlock();
  } else {
    dispatch_sync(dispatch_get_main_queue(), applyBlock);
  }

  napi_value result = NULL;
  napi_get_boolean(env, applied, &result);
  return result;
}

static napi_value SyncLayout(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1] = {NULL};
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);

  if (argc >= 1) {
    NSView *contentView = UnwrapContentView(env, argv[0]);
    if (contentView != nil) {
      void (^syncBlock)(void) = ^{
        @autoreleasepool {
          NSView *glassView = objc_getAssociatedObject(contentView, &kTrayGlassViewKey);
          if (glassView != nil && glassView.superview == contentView) {
            glassView.frame = contentView.bounds;
          }
          if (contentView.window != nil) {
            [contentView.window invalidateShadow];
          }
        }
      };
      if ([NSThread isMainThread]) {
        syncBlock();
      } else {
        dispatch_sync(dispatch_get_main_queue(), syncBlock);
      }
    }
  }

  napi_value undef = NULL;
  napi_get_undefined(env, &undef);
  return undef;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
    {"isSupported", NULL, IsSupported, NULL, NULL, NULL, napi_enumerable, NULL},
    {"applyGlass", NULL, ApplyGlass, NULL, NULL, NULL, napi_enumerable, NULL},
    {"syncLayout", NULL, SyncLayout, NULL, NULL, NULL, napi_enumerable, NULL}
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
