// One-shot probe of the webview's real WebGL context. WebKitGTK (especially
// on multi-GPU boxes) can hand out a software context; rendering xterm
// through software GL is slower than the plain canvas path, so callers use
// this to refuse GPU rendering up front instead of degrading the terminal.

export type GlInfo = {
  available: boolean;
  renderer: string;
  software: boolean;
};

let cached: GlInfo | null = null;

export function probeWebGL(): GlInfo {
  if (cached) return cached;
  cached = probe();
  return cached;
}

function probe(): GlInfo {
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ??
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    if (!gl) return { available: false, renderer: "", software: true };
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debug
      ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    const software = /llvmpipe|softpipe|swrast|swiftshader|software/i.test(
      renderer,
    );
    // Release the probe context immediately; webviews cap live contexts.
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { available: true, renderer, software };
  } catch (error) {
    console.warn("WebGL probe failed", error);
    return { available: false, renderer: "", software: true };
  }
}

// The skip notice should reach the user once per run, not once per pane.
let softwareNoticeShown = false;
export function consumeSoftwareGLNotice(): boolean {
  if (softwareNoticeShown) return false;
  softwareNoticeShown = true;
  return true;
}
