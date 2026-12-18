# Keep Android WebView JavascriptInterface methods used by on-device Stockfish 17.1 bridge
-keepclassmembers class com.nexus.brawl.BrawlStockfishBridge$StockfishJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-keepattributes *Annotation*
