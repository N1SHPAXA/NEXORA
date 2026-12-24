import SafariServices
import os.log

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey]
        os_log(.info, "NEXORA BRAWL Safari extension message: %@", String(describing: message))
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: ["status": "ok", "platform": "safari-ios"]]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}
