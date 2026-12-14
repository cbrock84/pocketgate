import ExpoModulesCore
import UIKit

/// Home Screen quick actions (1.2.x, D96). The items are static, declared in
/// Info.plist (app.json ios.infoPlist UIApplicationShortcutItems). Expo forwards
/// a chosen one here both at launch (from the scene's connection options) and
/// while running. Only its type is kept, for JavaScript to take once; the app
/// maps it to a route and ignores any type it did not declare.
public final class PocketgateQuickActionsSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    PocketgateKeysModule.noteShortcut(shortcutItem.type)
    completionHandler(true)
  }
}
