// The status bar on iPhone and iPad (Settings > Appearance > Status bar; the page's statusBar.ts and
// src-tauri/src/status_bar.rs). On some phones, like the iPhone Duo, the status area is tall and mostly empty,
// and Zomello has to keep clear of it, which costs a lot of the screen when the phone is held sideways.
// Hidden, it slides back while you swipe down from the top (Notification Center), like in a video app.
//
// The app's window belongs to Tauri, so its main view controller is given a subclass of its own here (the way
// key-value observing does it) that answers "is the status bar hidden?" from the setting. Nothing else changes.

#import <Network/Network.h>
#import <UIKit/UIKit.h>
#import <objc/runtime.h>

static NSString *ZomelloStatusMode = @"auto";

/// "hide", "show", "landscape" (hidden when sideways) or "auto" (hidden when sideways on a phone, not an iPad).
static BOOL ZomelloStatusHidden(UIViewController *vc) {
  NSString *mode = ZomelloStatusMode;
  if ([mode isEqualToString:@"hide"]) return YES;
  if ([mode isEqualToString:@"show"]) return NO;
  CGSize size = vc.view.bounds.size;
  BOOL sideways = size.width > size.height;
  if ([mode isEqualToString:@"landscape"]) return sideways;
  return sideways && vc.traitCollection.userInterfaceIdiom == UIUserInterfaceIdiomPhone;
}

static BOOL ZomelloPrefersStatusBarHidden(UIViewController *self, SEL _cmd) {
  return ZomelloStatusHidden(self);
}

static UIStatusBarAnimation ZomelloStatusAnimation(UIViewController *self, SEL _cmd) {
  return UIStatusBarAnimationFade;
}

// This controller decides, not one inside it.
static UIViewController *ZomelloNoChild(UIViewController *self, SEL _cmd) {
  return nil;
}

/// The view controller of the app's window (Tauri's).
static UIViewController *ZomelloRootController(void) {
  UIWindow *any = nil;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) continue;
    for (UIWindow *window in ((UIWindowScene *)scene).windows) {
      if (!window.rootViewController) continue;
      if (window.isKeyWindow) return window.rootViewController;
      if (!any) any = window;
    }
  }
  return any.rootViewController;
}

/// Give the controller a subclass that answers from the setting (once; the same subclass for the same class).
static void ZomelloTakeOver(UIViewController *vc) {
  Class cls = object_getClass(vc);
  NSString *mark = @"ZomelloStatusBar_";
  if ([NSStringFromClass(cls) hasPrefix:mark]) return;
  NSString *name = [mark stringByAppendingString:NSStringFromClass(cls)];
  Class sub = NSClassFromString(name);
  if (!sub) {
    sub = objc_allocateClassPair(cls, name.UTF8String, 0);
    if (!sub) return;
    class_addMethod(sub, @selector(prefersStatusBarHidden), (IMP)ZomelloPrefersStatusBarHidden, "B@:");
    class_addMethod(sub, @selector(preferredStatusBarUpdateAnimation), (IMP)ZomelloStatusAnimation, "q@:");
    class_addMethod(sub, @selector(childViewControllerForStatusBarHidden), (IMP)ZomelloNoChild, "@@:");
    objc_registerClassPair(sub);
  }
  object_setClass(vc, sub);
}

@interface ZomelloStatusBar : NSObject
@end

// "wifi", "cellular", "other" or "none"; empty until iOS has answered the first time.
static NSString *ZomelloNetwork = @"";

static void ZomelloWatchNetwork(void) {
  static nw_path_monitor_t monitor;
  if (monitor) return;
  monitor = nw_path_monitor_create();
  nw_path_monitor_set_queue(monitor, dispatch_get_main_queue());
  nw_path_monitor_set_update_handler(monitor, ^(nw_path_t path) {
    if (nw_path_get_status(path) != nw_path_status_satisfied) ZomelloNetwork = @"none";
    else if (nw_path_uses_interface_type(path, nw_interface_type_wifi)) ZomelloNetwork = @"wifi";
    else if (nw_path_uses_interface_type(path, nw_interface_type_cellular)) ZomelloNetwork = @"cellular";
    else ZomelloNetwork = @"other";
  });
  nw_path_monitor_start(monitor);
}

@implementation ZomelloStatusBar

/// What the page shows where iOS never shows a status bar (the iPhone Duo's outside screen held sideways):
/// {"battery":0-100, or -1 when unknown (the Simulator),"charging":bool,"network":"wifi"}. How strong the signal is
/// isn't something iOS tells apps.
+ (NSString *)info {
  ZomelloWatchNetwork();
  UIDevice *device = UIDevice.currentDevice;
  device.batteryMonitoringEnabled = YES;
  float level = device.batteryLevel;
  int percent = level < 0 ? -1 : (int)(level * 100 + 0.5f);
  BOOL charging = device.batteryState == UIDeviceBatteryStateCharging || device.batteryState == UIDeviceBatteryStateFull;
  return [NSString stringWithFormat:@"{\"battery\":%d,\"charging\":%@,\"network\":\"%@\"}", percent,
                                    charging ? @"true" : @"false", ZomelloNetwork];
}

/// Set the choice, or apply it again after the phone turned (the page calls this when its size changes).
+ (void)setMode:(NSString *)mode {
  NSString *chosen = [@[ @"auto", @"show", @"landscape", @"hide" ] containsObject:mode] ? [mode copy] : @"auto";
  dispatch_async(dispatch_get_main_queue(), ^{
    ZomelloStatusMode = chosen;
    UIViewController *vc = ZomelloRootController();
    if (!vc) return;
    ZomelloTakeOver(vc);
    [UIView animateWithDuration:0.2 animations:^{
      [vc setNeedsStatusBarAppearanceUpdate];
    }];
  });
}

@end
