// The Wails runtime is served by the window at a fixed path, not resolved from
// node_modules, so it is declared here and mapped in tsconfig "paths".
export declare const Call: {
  ByName(name: string, ...args: unknown[]): Promise<unknown>;
};
export declare const Events: {
  On(name: string, callback: (event: unknown) => void): () => void;
  Emit(name: string, data?: unknown): void;
};
export declare const Window: {
  Close(): Promise<void>;
  Focus(): Promise<void>;
  Center(): Promise<void>;
};
// Native clipboard (GTK on Linux, NSPasteboard on macOS): the web Clipboard
// API needs permissions a webview never grants, Wails' own does not.
export declare const Clipboard: {
  Text(): Promise<string>;
  SetText(text: string): Promise<void>;
};
