import { setScreenCapturePermissionState } from './permissionManager';

export interface CapturedFrameSample {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  capturedAt: number;
}

class ScreenCaptureModule {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private onEndedCallbacks = new Set<() => void>();

  public isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function')
    );
  }

  public isActive(): boolean {
    if (!this.stream) return false;
    return this.stream.getVideoTracks().some((t) => t.readyState === 'live');
  }

  public subscribeEnded(cb: () => void): () => void {
    this.onEndedCallbacks.add(cb);
    return () => {
      this.onEndedCallbacks.delete(cb);
    };
  }

  public async requestScreenCapture(): Promise<boolean> {
    if (!this.isSupported()) {
      throw new Error('Browser screen capture (getDisplayMedia) is unavailable in this environment.');
    }

    this.stopScreenCapture();

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 6, max: 12 },
      },
      audio: false,
    });

    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) {
      stream.getTracks().forEach((t) => t.stop());
      setScreenCapturePermissionState(false);
      return false;
    }

    videoTrack.addEventListener('ended', () => {
      this.stopScreenCapture();
      this.onEndedCallbacks.forEach((cb) => cb());
    });

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;

    await new Promise<void>((resolve) => {
      const done = () => resolve();
      video.onloadedmetadata = done;
      window.setTimeout(done, 800);
    });

    try {
      await video.play();
    } catch {
      // autoplay handled if stream already delivering frames
    }

    this.stream = stream;
    this.video = video;
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
    }
    setScreenCapturePermissionState(true);
    return true;
  }

  public captureFrame(maxWidth = 960): CapturedFrameSample | null {
    if (!this.isActive() || !this.video || this.video.videoWidth === 0 || this.video.videoHeight === 0) {
      return null;
    }

    const srcW = this.video.videoWidth;
    const srcH = this.video.videoHeight;
    const scale = srcW > maxWidth ? maxWidth / srcW : 1;
    const width = Math.max(120, Math.round(srcW * scale));
    const height = Math.max(120, Math.round(srcH * scale));

    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
    }
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(this.video, 0, 0, width, height);

    return {
      canvas: this.canvas,
      width,
      height,
      capturedAt: Date.now(),
    };
  }

  public stopScreenCapture() {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      this.stream = null;
    }
    if (this.video) {
      try {
        this.video.pause();
        this.video.srcObject = null;
      } catch {
        // ignore
      }
      this.video = null;
    }
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas = null;
    }
    setScreenCapturePermissionState(false);
  }
}

export const screenCaptureModule = new ScreenCaptureModule();
