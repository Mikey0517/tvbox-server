export interface PlayerHandle {
  destroy(): void;
}

/**
 * 把 m3u8 挂到 video 上。
 * 优先 hls.js（Chrome/Edge/Firefox/桌面 Safari 都能用），
 * iPad Safari 没有 MSE 时退回原生 HLS（video.src 直接给）。
 * hls.js 按需动态加载：首页/搜索/详情首屏不需要它，单独切一个 chunk。
 */
export function attachHls(
  video: HTMLVideoElement,
  url: string,
  onFatal: (reason: string) => void,
): PlayerHandle {
  let disposed = false;
  let hlsInstance: { destroy(): void } | null = null;
  let nativeAttached = false;

  const teardown = () => {
    disposed = true;
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }
    if (nativeAttached) {
      video.removeAttribute('src');
      video.load();
      nativeAttached = false;
    }
  };

  void import('hls.js')
    .then((module) => {
      if (disposed) return;
      const Hls = module.default;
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
        if (disposed) {
          hls.destroy();
          return;
        }
        hlsInstance = hls;
        return;
      }
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = url;
        nativeAttached = true;
        return;
      }
      onFatal('浏览器不支持 HLS 播放');
    })
    .catch(() => {
      if (!disposed) onFatal('播放组件加载失败');
    });

  return { destroy: teardown };
}
