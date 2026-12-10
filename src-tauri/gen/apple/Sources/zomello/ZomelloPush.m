// Notifications from a Zomello Server while Zomello is closed, on iPhone and iPad (src-tauri/src/push.rs, the
// page's push.ts). The NotificationService extension unlocks and shows each one; this part:
//  - asks for this device's token (the app delegate gets two methods for Apple's answer);
//  - stands in front of whichever notification handler is set (Tauri's notification plugin), to keep a push
//    quiet while Zomello is open (it shows a note itself) and to note which one was tapped, for the page;
//  - keeps the keys the page makes where the extension can read them (the shared app group).

#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>
#import <objc/runtime.h>

static NSString *const ZomelloTokenKey = @"ZomelloPushToken";
static NSString *const ZomelloLinkKey = @"ZomelloPushLink";
static NSString *const ZomelloGroup = @"group.com.zombeatz.zomello";

static BOOL ZomelloIsPush(UNNotification *n) {
  return [n.request.trigger isKindOfClass:[UNPushNotificationTrigger class]];
}

@interface ZomelloPushHandler : NSObject <UNUserNotificationCenterDelegate>
@property(nonatomic, strong) id<UNUserNotificationCenterDelegate> inner;
@end

@implementation ZomelloPushHandler

- (BOOL)respondsToSelector:(SEL)sel {
  return [super respondsToSelector:sel] || [self.inner respondsToSelector:sel];
}

- (id)forwardingTargetForSelector:(SEL)sel {
  return self.inner;
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))done {
  if (ZomelloIsPush(notification)) {
    // Zomello is open: it shows a note itself (a test from Settings shows anyway).
    BOOL test = [notification.request.content.userInfo[@"g"] isEqual:@"test"];
    done(test ? (UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound) : UNNotificationPresentationOptionNone);
    return;
  }
  if ([self.inner respondsToSelector:_cmd]) {
    [self.inner userNotificationCenter:center willPresentNotification:notification withCompletionHandler:done];
  } else {
    done(UNNotificationPresentationOptionNone);
  }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
    didReceiveNotificationResponse:(UNNotificationResponse *)response
             withCompletionHandler:(void (^)(void))done {
  if (ZomelloIsPush(response.notification)) {
    NSString *link = response.notification.request.content.userInfo[@"l"];
    if ([link isKindOfClass:[NSString class]] && link.length) {
      [NSUserDefaults.standardUserDefaults setObject:link forKey:ZomelloLinkKey];
    }
  }
  if ([self.inner respondsToSelector:_cmd]) {
    [self.inner userNotificationCenter:center didReceiveNotificationResponse:response withCompletionHandler:done];
  } else {
    done();
  }
}

@end

static ZomelloPushHandler *ZomelloHandler;
static void (*ZomelloOriginalSetDelegate)(id, SEL, id);

// UNUserNotificationCenter's setDelegate:, with Zomello's handler in front of the one being set.
static void ZomelloSetDelegate(id center, SEL sel, id delegate) {
  if (delegate && delegate != ZomelloHandler) {
    if (!ZomelloHandler) ZomelloHandler = [ZomelloPushHandler new];
    ZomelloHandler.inner = delegate;
    delegate = ZomelloHandler;
  }
  ZomelloOriginalSetDelegate(center, sel, delegate);
}

// Apple's answers to registerForRemoteNotifications, added to the app delegate.
static void ZomelloDidRegister(id self, SEL _cmd, UIApplication *app, NSData *token) {
  const unsigned char *bytes = token.bytes;
  NSMutableString *hex = [NSMutableString stringWithCapacity:token.length * 2];
  for (NSUInteger i = 0; i < token.length; i++) [hex appendFormat:@"%02x", bytes[i]];
  [NSUserDefaults.standardUserDefaults setObject:hex forKey:ZomelloTokenKey];
}

static void ZomelloDidFail(id self, SEL _cmd, UIApplication *app, NSError *error) {
  [NSUserDefaults.standardUserDefaults setObject:@"" forKey:ZomelloTokenKey];
}

@interface ZomelloPush : NSObject
@end

@implementation ZomelloPush

+ (void)load {
  Method m = class_getInstanceMethod([UNUserNotificationCenter class], @selector(setDelegate:));
  ZomelloOriginalSetDelegate = (void (*)(id, SEL, id))method_getImplementation(m);
  method_setImplementation(m, (IMP)ZomelloSetDelegate);
}

/// Ask for notifications (the system asks the person the first time), then for this device's token.
+ (void)registerForPush {
  dispatch_async(dispatch_get_main_queue(), ^{
    UIApplication *app = UIApplication.sharedApplication;
    Class cls = object_getClass(app.delegate);
    class_addMethod(cls, @selector(application:didRegisterForRemoteNotificationsWithDeviceToken:), (IMP)ZomelloDidRegister, "v@:@@");
    class_addMethod(cls, @selector(application:didFailToRegisterForRemoteNotificationsWithError:), (IMP)ZomelloDidFail, "v@:@@");
    UNAuthorizationOptions want = UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge;
    [UNUserNotificationCenter.currentNotificationCenter requestAuthorizationWithOptions:want
                                                                     completionHandler:^(BOOL granted, NSError *error) {
      dispatch_async(dispatch_get_main_queue(), ^{
        [app registerForRemoteNotifications];
      });
    }];
  });
}

/// This device's token: nil while it's on its way, "" if it couldn't get one.
+ (NSString *)token {
  return [NSUserDefaults.standardUserDefaults stringForKey:ZomelloTokenKey];
}

/// The key a server locks this device's notifications with (the device may be signed up on a few servers).
+ (void)setKey:(NSString *)key forDevice:(NSString *)device {
  NSUserDefaults *shared = [[NSUserDefaults alloc] initWithSuiteName:ZomelloGroup];
  NSMutableArray *order = [[shared arrayForKey:@"order"] mutableCopy] ?: [NSMutableArray array];
  NSMutableDictionary *keys = [[shared dictionaryForKey:@"keys"] mutableCopy] ?: [NSMutableDictionary dictionary];
  [order removeObject:device];
  [order addObject:device];
  keys[device] = key;
  // Keep the newest ten.
  while (order.count > 10) {
    [keys removeObjectForKey:order.firstObject];
    [order removeObjectAtIndex:0];
  }
  [shared setObject:order forKey:@"order"];
  [shared setObject:keys forKey:@"keys"];
}

/// What a tapped notification is about ("inbox:12", "chat:board"), once.
+ (NSString *)takeLink {
  NSString *link = [NSUserDefaults.standardUserDefaults stringForKey:ZomelloLinkKey];
  if (link) [NSUserDefaults.standardUserDefaults removeObjectForKey:ZomelloLinkKey];
  return link;
}

@end
