import Hls from 'hls.js';

export interface PlayerHandle {
  destroy(): void;
}

/**
 * 把 m3u8 挂到 video 上。
 * 优先 hls.js（Chrome/Edge/Firefox/桌面 Safari 都能用），
 * iPad Safari 没有 MSE 时退回原生 HLS（video.src 直接给）。
 */
export function attachHls(
  video: HTMLVideoElement,
  url: string,
  onFatal: (reason: string) => void,
): PlayerHandle {
  if (Hls.isSupported()) {
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      maxBufferLength: 30,
      backBufferLength: 30,
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) onFatal(String(data.details ?? data.type));
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    return {
      destroy() {
        hls.destroy();
      },
    };
  }
  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url;
    return {
      destroy() {
        video.removeAttribute('src');
        video.load();
      },
    };
  }
  onFatal('浏览器不支持 HLS 播放');
  return { destroy() {} };
}
