// Local Media Manager: race-free image & HEIC decoding, video file playback, and live webcam controller.

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);
const HEIC_MIME_TYPES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

let heicDecoderPromise = null;

/**
 * Checks whether a File/Blob looks like HEIC/HEIF by MIME type or extension.
 */
export function isHeicByNameOrType(file) {
  if (!file) return false;
  const type = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  return HEIC_MIME_TYPES.has(type) || /\.(heic|heif)$/i.test(name);
}

/**
 * Sniffs the ISO BMFF `ftyp` header to detect HEIC/HEIF even when MIME type or extension is stripped.
 */
export async function hasHeicMagicBytes(file) {
  if (!file || typeof file.slice !== "function") return false;
  try {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (head.length < 12) return false;
    const ftyp = String.fromCharCode(head[4], head[5], head[6], head[7]);
    if (ftyp !== "ftyp") return false;
    const brand = String.fromCharCode(head[8], head[9], head[10], head[11]).toLowerCase();
    return HEIC_BRANDS.has(brand);
  } catch {
    return false;
  }
}

/**
 * Checks whether a File is a supported video format (.mp4, .webm, .mov, .m4v, .ogv or video/* MIME).
 */
export function isVideoFile(file) {
  if (!file) return false;
  const type = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  return type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)$/i.test(name);
}

/**
 * Creates a monotonic load token controller so rapid file drops or pastes never race.
 * Call `const req = loadToken.next()` before an async load, and `loadToken.cancel()` to invalidate in-flight loads.
 */
export function createLoadToken() {
  let currentId = 0;
  return {
    next() {
      currentId += 1;
      const id = currentId;
      return {
        id,
        isStale: () => id !== currentId,
        isCurrent: () => id === currentId,
      };
    },
    cancel() {
      currentId += 1;
    },
    get currentId() {
      return currentId;
    },
  };
}

function isTokenAborted(token) {
  if (!token) return false;
  if (typeof token.isStale === "function") return token.isStale();
  if (typeof token.aborted === "boolean") return token.aborted;
  return false;
}

function cleanFileName(file, fallback = "Pasted image") {
  const raw = file && typeof file.name === "string" && file.name.trim() ? file.name.trim() : fallback;
  return raw.replace(/\.[^.]+$/, "") || fallback;
}

function decodeBlobToImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error("Image decode failed"));
    };
    img.src = url;
  });
}

async function loadHeicDecoder() {
  if (!heicDecoderPromise) {
    heicDecoderPromise = import("https://cdn.jsdelivr.net/npm/heic-to@1/+esm").catch((err) => {
      heicDecoderPromise = null;
      throw err;
    });
  }
  return heicDecoderPromise;
}

/**
 * Decodes an image File/Blob into an HTMLImageElement with native decode first and lazy
 * `heic-to@1/+esm` WASM fallback for HEIC/HEIF files.
 * Supports stale-token / AbortSignal cancellation via `{ token, onStatus }`.
 *
 * Returns `{ image, name, width, height, wasHeic, aborted }`.
 */
export async function loadImageFromFile(file, { token = null, onStatus = null } = {}) {
  const name = cleanFileName(file, "Pasted image");
  if (!file) {
    const err = new Error("No file provided");
    err.code = "NO_FILE";
    throw err;
  }

  if (isTokenAborted(token)) {
    return { image: null, name, width: 0, height: 0, wasHeic: false, aborted: true };
  }

  const heicDetected = isHeicByNameOrType(file) || (await hasHeicMagicBytes(file));
  if (isTokenAborted(token)) {
    return { image: null, name, width: 0, height: 0, wasHeic: heicDetected, aborted: true };
  }

  const mime = (file.type || "").toLowerCase();
  const isStandardImage =
    mime.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|bmp|avif|svg|ico)$/i.test(file.name || "");

  if (!isStandardImage && !heicDetected) {
    const err = new Error("Unsupported file — drop PNG, JPG, WebP, GIF, HEIC, or MP4/WebM");
    err.code = "UNSUPPORTED_TYPE";
    throw err;
  }

  // Always try native browser decoding first (zero-overhead for standard formats and Safari HEIC)
  try {
    const nativeImg = await decodeBlobToImage(file);
    if (isTokenAborted(token)) {
      return { image: null, name, width: 0, height: 0, wasHeic: heicDetected, aborted: true };
    }
    return {
      image: nativeImg,
      name,
      width: nativeImg.naturalWidth || nativeImg.width,
      height: nativeImg.naturalHeight || nativeImg.height,
      wasHeic: heicDetected,
      aborted: false,
    };
  } catch (nativeErr) {
    if (!heicDetected) {
      const err = new Error("Could not decode image");
      err.code = "DECODE_FAILED";
      err.cause = nativeErr;
      throw err;
    }
  }

  if (isTokenAborted(token)) {
    return { image: null, name, width: 0, height: 0, wasHeic: true, aborted: true };
  }

  // Lazy-loaded libheif WASM fallback for HEIC/HEIF on Chrome/Edge/Firefox
  onStatus?.("Decoding HEIC image…");
  try {
    const { heicTo } = await loadHeicDecoder();
    if (isTokenAborted(token)) {
      return { image: null, name, width: 0, height: 0, wasHeic: true, aborted: true };
    }
    const converted = await heicTo({
      blob: file,
      type: "image/jpeg",
      quality: 0.94,
    });
    if (isTokenAborted(token)) {
      return { image: null, name, width: 0, height: 0, wasHeic: true, aborted: true };
    }
    const decodedImg = await decodeBlobToImage(converted);
    if (isTokenAborted(token)) {
      return { image: null, name, width: 0, height: 0, wasHeic: true, aborted: true };
    }
    return {
      image: decodedImg,
      name,
      width: decodedImg.naturalWidth || decodedImg.width,
      height: decodedImg.naturalHeight || decodedImg.height,
      wasHeic: true,
      aborted: false,
    };
  } catch (heicErr) {
    const err = new Error("Could not decode HEIC file");
    err.code = "HEIC_DECODE_FAILED";
    err.cause = heicErr;
    throw err;
  }
}

/**
 * Self-contained video file & live webcam playback controller.
 * Drives a throttled ~20fps requestAnimationFrame loop and cleanly disposes tracks & ObjectURLs.
 */
export function createVideoController({ onFrame, onStateChange, fps = 20 } = {}) {
  const frameIntervalMs = 1000 / Math.max(1, Number(fps) || 20);

  let videoEl = null;
  let stream = null;
  let objectUrl = null;
  let rafId = null;
  let lastFrameTs = 0;
  let sessionId = 0;

  let mode = "idle"; // "idle" | "video" | "webcam"
  let playing = false;
  let label = "";
  let width = 0;
  let height = 0;

  function ensureVideoElement() {
    if (!videoEl) {
      videoEl = document.createElement("video");
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.setAttribute("muted", "");
      videoEl.setAttribute("playsinline", "");
      videoEl.preload = "auto";
    }
    return videoEl;
  }

  function getState() {
    return {
      active: mode !== "idle",
      mode,
      playing,
      label,
      width,
      height,
      video: mode !== "idle" ? videoEl : null,
    };
  }

  function notifyState() {
    onStateChange?.(getState());
  }

  function cancelLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function emitFrame(timestamp = performance.now()) {
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      return false;
    }
    width = videoEl.videoWidth;
    height = videoEl.videoHeight;
    onFrame?.(videoEl, {
      mode,
      label,
      width,
      height,
      timestamp,
    });
    return true;
  }

  function tick(now) {
    if (!playing || mode === "idle") {
      rafId = null;
      return;
    }
    rafId = requestAnimationFrame(tick);
    if (now - lastFrameTs < frameIntervalMs) return;
    if (emitFrame(now)) {
      lastFrameTs = now;
    }
  }

  function startLoop() {
    cancelLoop();
    lastFrameTs = 0;
    rafId = requestAnimationFrame(tick);
  }

  function disposeResources() {
    cancelLoop();
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop failures during teardown
        }
      }
      stream = null;
    }
    if (videoEl) {
      try {
        videoEl.pause();
      } catch {
        // Ignore
      }
      videoEl.srcObject = null;
      videoEl.removeAttribute("src");
      try {
        videoEl.load();
      } catch {
        // Ignore
      }
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  }

  function waitForVideoReady(video, activeSession) {
    return new Promise((resolve, reject) => {
      if (video.readyState >= 2 && video.videoWidth > 0) {
        resolve();
        return;
      }
      const cleanup = () => {
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("canplay", onReady);
        video.removeEventListener("error", onError);
      };
      const onReady = () => {
        if (video.videoWidth === 0 && video.readyState < 2) return;
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("Could not load video media"));
      };
      video.addEventListener("loadeddata", onReady);
      video.addEventListener("canplay", onReady);
      video.addEventListener("error", onError);

      // Guard if cancelled synchronously
      if (activeSession !== sessionId) {
        cleanup();
        reject(new Error("Aborted"));
      }
    });
  }

  function stop() {
    sessionId += 1;
    const wasActive = mode !== "idle" || playing || Boolean(stream) || Boolean(objectUrl);
    disposeResources();
    mode = "idle";
    playing = false;
    label = "";
    width = 0;
    height = 0;
    if (wasActive) {
      notifyState();
    }
  }

  async function loadVideoFile(file) {
    if (!file || !isVideoFile(file)) {
      const err = new Error("Unsupported video file — drop MP4, WebM, or MOV");
      err.code = "UNSUPPORTED_VIDEO";
      throw err;
    }

    sessionId += 1;
    const mySession = sessionId;
    disposeResources();

    const video = ensureVideoElement();
    const url = URL.createObjectURL(file);
    objectUrl = url;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.srcObject = null;
    video.src = url;

    try {
      await waitForVideoReady(video, mySession);
      if (mySession !== sessionId) {
        URL.revokeObjectURL(url);
        return null;
      }
      await video.play();
      if (mySession !== sessionId) {
        return null;
      }
    } catch (err) {
      if (mySession === sessionId) {
        stop();
      } else {
        URL.revokeObjectURL(url);
      }
      throw err;
    }

    mode = "video";
    playing = true;
    label = cleanFileName(file, "Video");
    width = video.videoWidth;
    height = video.videoHeight;

    emitFrame(performance.now());
    startLoop();
    notifyState();
    return getState();
  }

  async function startWebcam(
    constraints = { video: { facingMode: "user", width: { ideal: 1280 } }, audio: false }
  ) {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      const err = new Error("Webcam is unavailable in this browser context");
      err.code = "WEBCAM_UNAVAILABLE";
      throw err;
    }

    sessionId += 1;
    const mySession = sessionId;
    disposeResources();

    let mediaStream;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      if (mySession === sessionId) {
        stop();
      }
      throw err;
    }

    // If stop() or another load happened while waiting for camera permission, release immediately
    if (mySession !== sessionId) {
      for (const track of mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      return null;
    }

    stream = mediaStream;
    for (const track of mediaStream.getVideoTracks()) {
      track.addEventListener(
        "ended",
        () => {
          if (mySession === sessionId && stream === mediaStream) {
            stop();
          }
        },
        { once: true }
      );
    }

    const video = ensureVideoElement();
    video.loop = false;
    video.muted = true;
    video.playsInline = true;
    video.removeAttribute("src");
    video.srcObject = mediaStream;

    try {
      await waitForVideoReady(video, mySession);
      if (mySession !== sessionId) {
        for (const track of mediaStream.getTracks()) track.stop();
        return null;
      }
      await video.play();
      if (mySession !== sessionId) {
        for (const track of mediaStream.getTracks()) track.stop();
        return null;
      }
    } catch (err) {
      if (mySession === sessionId) {
        stop();
      } else {
        for (const track of mediaStream.getTracks()) track.stop();
      }
      throw err;
    }

    mode = "webcam";
    playing = true;
    label = "Live Webcam";
    width = video.videoWidth;
    height = video.videoHeight;

    emitFrame(performance.now());
    startLoop();
    notifyState();
    return getState();
  }

  function play() {
    if (mode === "idle" || !videoEl) return false;
    if (!playing) {
      playing = true;
      const p = videoEl.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {});
      }
      emitFrame(performance.now());
      startLoop();
      notifyState();
    }
    return true;
  }

  function pause() {
    if (mode === "idle" || !videoEl) return false;
    if (playing) {
      playing = false;
      cancelLoop();
      try {
        videoEl.pause();
      } catch {
        // Ignore
      }
      notifyState();
    }
    return true;
  }

  function togglePlay() {
    if (mode === "idle") return false;
    if (playing) {
      pause();
    } else {
      play();
    }
    return playing;
  }

  return {
    loadVideoFile,
    startWebcam,
    play,
    pause,
    togglePlay,
    stop,
    destroy: stop,
    getState,
    getVideoElement: () => (mode !== "idle" ? videoEl : null),
  };
}
