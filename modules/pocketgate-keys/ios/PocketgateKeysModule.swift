import ExpoModulesCore
import ObjectiveC
import UIKit

/// Hardware keyboard shortcuts.
///
/// UIKit looks for key commands along the responder chain, which ends at the
/// app delegate and is walked even when nothing is focused. Expo owns the app
/// delegate, so instead of editing it this module adds a `keyCommands` override
/// to its class at runtime: the same two methods react-native-key-command asks
/// apps to paste into AppDelegate by hand.
public final class PocketgateKeysModule: Module {
  static weak var current: PocketgateKeysModule?
  static var commands: [UIKeyCommand] = []
  static var ids: [String: String] = [:]
  private static var installed = false

  public func definition() -> ModuleDefinition {
    Name("PocketgateKeys")
    Events("onKeyCommand", "onQuickAction")

    OnCreate {
      PocketgateKeysModule.current = self
      // Replies and transcripts are fetched over URLSession, whose shared cache
      // writes responses to Cache.db in the app container. Keep none of it (D48).
      URLCache.shared.removeAllCachedResponses()
      URLCache.shared.diskCapacity = 0
      URLCache.shared.memoryCapacity = 0
      DispatchQueue.main.async { PocketgateKeysModule.install() }
    }

    Function("setCommands") { (list: [[String: Any]]) in
      DispatchQueue.main.async { PocketgateKeysModule.update(list) }
    }

    // Home Screen quick actions (1.2.x, D96): the type of the one chosen and not yet handled, once.
    Function("takeQuickAction") { () -> String? in
      PocketgateKeysModule.takeShortcut()
    }
  }

  private static let shortcutLock = NSLock()
  private static var pendingShortcut: String?

  /// Called by PocketgateQuickActionsSubscriber, at launch or while running.
  static func noteShortcut(_ type: String) {
    shortcutLock.lock()
    pendingShortcut = type
    shortcutLock.unlock()
    current?.sendEvent("onQuickAction", [:])
  }

  static func takeShortcut() -> String? {
    shortcutLock.lock()
    defer { shortcutLock.unlock() }
    let type = pendingShortcut
    pendingShortcut = nil
    return type
  }

  static func key(_ input: String, _ flags: UIKeyModifierFlags) -> String {
    "\(input)|\(flags.rawValue)"
  }

  static func update(_ list: [[String: Any]]) {
    var next: [UIKeyCommand] = []
    var nextIds: [String: String] = [:]
    for item in list {
      guard let id = item["id"] as? String, let raw = item["input"] as? String else { continue }
      let input: String
      switch raw {
      case "enter": input = "\r"
      case "escape": input = UIKeyCommand.inputEscape
      case "up": input = UIKeyCommand.inputUpArrow
      case "down": input = UIKeyCommand.inputDownArrow
      default: input = raw
      }
      var flags: UIKeyModifierFlags = []
      for m in (item["modifiers"] as? [String]) ?? [] {
        switch m {
        case "cmd": flags.insert(.command)
        case "shift": flags.insert(.shift)
        case "alt": flags.insert(.alternate)
        case "ctrl": flags.insert(.control)
        default: break
        }
      }
      let title = (item["title"] as? String) ?? ""
      let command = UIKeyCommand(
        title: title,
        action: NSSelectorFromString("pocketgateHandleKeyCommand:"),
        input: input,
        modifierFlags: flags
      )
      command.wantsPriorityOverSystemBehavior = true
      next.append(command)
      nextIds[key(input, flags)] = id
    }
    commands = next
    ids = nextIds
  }

  static func fire(_ command: UIKeyCommand) {
    guard let input = command.input, let id = ids[key(input, command.modifierFlags)] else { return }
    current?.sendEvent("onKeyCommand", ["id": id])
  }

  static func install() {
    guard !installed, let delegate = UIApplication.shared.delegate else { return }
    installed = true
    let cls: AnyClass = type(of: delegate)

    let getter: @convention(block) (AnyObject) -> [UIKeyCommand]? = { _ in PocketgateKeysModule.commands }
    let getterImp = imp_implementationWithBlock(getter)
    let getterSel = #selector(getter: UIResponder.keyCommands)
    if !class_addMethod(cls, getterSel, getterImp, "@@:") {
      // The delegate already overrides keyCommands: keep its commands and add ours.
      if let method = class_getInstanceMethod(cls, getterSel) {
        typealias Original = @convention(c) (AnyObject, Selector) -> [UIKeyCommand]?
        let original = unsafeBitCast(method_getImplementation(method), to: Original.self)
        let merged: @convention(block) (AnyObject) -> [UIKeyCommand]? = { me in
          (original(me, getterSel) ?? []) + PocketgateKeysModule.commands
        }
        method_setImplementation(method, imp_implementationWithBlock(merged))
      }
    }

    let handler: @convention(block) (AnyObject, UIKeyCommand) -> Void = { _, command in PocketgateKeysModule.fire(command) }
    class_addMethod(cls, NSSelectorFromString("pocketgateHandleKeyCommand:"), imp_implementationWithBlock(handler), "v@:@")
  }
}
