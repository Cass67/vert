// WKWebView reports a Mac UA; WebKitGTK reports Linux. Used to pick the
// modifier key and the copy/paste combos each platform expects.
export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);
