import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDetail, resolvePlayUrl } from '../api';
import { Chip } from '../components/Chip';
import { attachHls } from '../hls';
import { detailHash, goBack } from '../router';
import { addRecent, isFavorite, readProgress, saveProgress, toggleFavorite } from '../store';
import { setSpatialNavEnabled } from '../spatialNav';
import { showToast } from '../toast';
import type { VodDetail } from '../types';

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];
const UNAVAILABLE = '该线路暂不可播，换一条线路试试';

function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const total = Math.floor(safe);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? hours + ':' + pad(minutes) + ':' + pad(rest) : pad(minutes) + ':' + pad(rest);
}

/**
 * 播放页：全屏黑底 + hls.js。
 * 进页面不显示菜单，按 m 或点画面唤出，5 秒无操作自动收起。
 * ←/→ 立即快退快进，长按逐级加速（10s→30s→1m→3m→10m）。
 */
export function Player({ id, line, ep }: { id: string; line: number; ep: number }): JSX.Element {
  const [detail, setDetail] = useState<VodDetail | null>(null);
  const [loadError, setLoadError] = useState('');
  const [lineIndex, setLineIndex] = useState(line);
  const [episodeIndex, setEpisodeIndex] = useState(ep);
  const [sourceUrl, setSourceUrl] = useState('');
  const [playError, setPlayError] = useState('');
  const [menuVisible, setMenuVisible] = useState(false);
  const [tick, setTick] = useState(0);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [seekHint, setSeekHint] = useState<number | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const [favorite, setFavorite] = useState(false);
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [needGesture, setNeedGesture] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const hintTimer = useRef(0);
  const holdRef = useRef({ key: '', count: 0 });
  const latest = useRef({ detail, episodeIndex, speed, lineIndex });
  latest.current = { detail, episodeIndex, speed, lineIndex };

  // 播放页里 ←/→ 是快退快进，关掉方向键的空间导航
  useEffect(() => {
    setSpatialNavEnabled(false);
    return () => setSpatialNavEnabled(true);
  }, []);

  const episodes = detail?.lines[lineIndex]?.episodes ?? [];
  const currentEpisode = episodes[episodeIndex];
  const episodeUrl = currentEpisode?.url ?? '';

  useEffect(() => {
    let cancelled = false;
    setLoadError('');
    fetchDetail(id)
      .then((result) => {
        if (cancelled) return;
        if (!result || result.lines.length === 0) {
          setLoadError(UNAVAILABLE);
          return;
        }
        const safeLine = Math.min(Math.max(line, 0), result.lines.length - 1);
        const list = result.lines[safeLine]?.episodes ?? [];
        const safeEp = Math.min(Math.max(ep, 0), Math.max(list.length - 1, 0));
        setDetail(result);
        setLineIndex(safeLine);
        setEpisodeIndex(safeEp);
        setFavorite(isFavorite(result.id));
      })
      .catch(() => {
        if (!cancelled) setLoadError('详情加载失败，请稍后再试');
      });
    return () => {
      cancelled = true;
    };
  }, [id, line, ep]);

  useEffect(() => {
    if (!episodeUrl) return;
    let cancelled = false;
    setPlayError('');
    setSourceUrl('');
    resolvePlayUrl(episodeUrl)
      .then((url) => {
        if (!cancelled) setSourceUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPlayError(UNAVAILABLE);
      });
    return () => {
      cancelled = true;
    };
  }, [episodeUrl]);

  const persistPosition = useCallback(() => {
    const video = videoRef.current;
    const info = latest.current;
    if (!video || !info.detail) return;
    const total = Number.isFinite(video.duration) ? video.duration : 0;
    saveProgress(info.detail.name, info.episodeIndex, video.currentTime, total);
  }, []);

  // 起播：接上次进度，失败时退回静音并提示点一下画面
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !sourceUrl) return;
    const info = latest.current;
    const startAt = info.detail ? readProgress(info.detail.name, info.episodeIndex) : 0;
    setBuffering(true);
    const handle = attachHls(video, sourceUrl, () => {
      setPlayError(UNAVAILABLE);
      setBuffering(false);
    });
    const onLoadedMetadata = () => {
      if (startAt > 5 && Number.isFinite(video.duration) && startAt < video.duration) {
        video.currentTime = startAt;
      }
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
      video.playbackRate = latest.current.speed;
      void video.play().catch(() => {
        video.muted = true;
        void video.play().catch(() => setNeedGesture(true));
        setNeedGesture(true);
      });
    };
    const onTimeUpdate = () => setPosition(video.currentTime);
    const onDurationChange = () =>
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('durationchange', onDurationChange);
    return () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('durationchange', onDurationChange);
      handle.destroy();
    };
  }, [sourceUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = speed;
  }, [speed]);

  // 每 5 秒记一次进度，离开页面时补记
  useEffect(() => {
    const timer = window.setInterval(persistPosition, 5000);
    window.addEventListener('beforeunload', persistPosition);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('beforeunload', persistPosition);
      persistPosition();
    };
  }, [persistPosition]);

  // 最近观看：进播放就记一条
  useEffect(() => {
    if (!detail) return;
    const episode = detail.lines[lineIndex]?.episodes[episodeIndex];
    if (!episode) return;
    addRecent({
      id: detail.id,
      name: detail.name,
      pic: detail.pic,
      src: detail.src,
      line: lineIndex,
      ep: episodeIndex,
      epName: episode.name,
      at: Date.now(),
    });
  }, [detail, lineIndex, episodeIndex]);

  // 菜单 5 秒无操作自动收起
  useEffect(() => {
    if (!menuVisible) return;
    const timer = window.setTimeout(() => setMenuVisible(false), 5000);
    return () => window.clearTimeout(timer);
  }, [menuVisible, tick]);

  const bump = useCallback(() => setTick((value) => value + 1), []);

  const seekTo = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    const total = Number.isFinite(video.duration) ? video.duration : 0;
    const target = Math.min(Math.max(seconds, 0), total > 0 ? total : Math.max(seconds, 0));
    video.currentTime = target;
    setSeekHint(target);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setSeekHint(null), 1000);
  }, []);

  const handleBack = useCallback(() => {
    persistPosition();
    goBack(detailHash(id));
  }, [id, persistPosition]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }, []);

  /** 按住不放逐级加速：10s → 30s → 1m → 3m → 10m。 */
  const stepSeconds = (key: string): number => {
    const hold = holdRef.current;
    if (hold.key !== key) {
      hold.key = key;
      hold.count = 0;
    } else {
      hold.count += 1;
    }
    const count = hold.count;
    if (count < 2) return 10;
    if (count < 5) return 30;
    if (count < 10) return 60;
    if (count < 20) return 180;
    return 600;
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if (event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        setMenuVisible((visible) => !visible);
        bump();
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const step = stepSeconds(event.key);
        const video = videoRef.current;
        if (!video) return;
        seekTo(video.currentTime + (event.key === 'ArrowLeft' ? -step : step));
        setMenuVisible(true);
        bump();
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setMenuVisible(true);
        bump();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setMenuVisible(false);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        handleBack();
        return;
      }
      if (event.key === ' ' && !(target instanceof HTMLButtonElement)) {
        event.preventDefault();
        togglePlay();
        setMenuVisible(true);
        bump();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        holdRef.current = { key: '', count: 0 };
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [bump, handleBack, seekTo, togglePlay]);

  const onSurfaceClick = () => {
    setMenuVisible(true);
    bump();
    if (needGesture) {
      const video = videoRef.current;
      if (video) {
        video.muted = false;
        void video.play().then(() => setNeedGesture(false)).catch(() => undefined);
      }
    }
  };

  const ratioOf = (clientX: number): number => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
  };

  const switchEpisode = (index: number) => {
    persistPosition();
    setEpisodeIndex(index);
    setPosition(0);
    setScrub(null);
    setShowEpisodes(false);
  };

  const onToggleFavorite = () => {
    if (!detail) return;
    const next = toggleFavorite({
      id: detail.id,
      name: detail.name,
      pic: detail.pic,
      typeName: detail.typeName,
      remarks: detail.remarks,
      at: Date.now(),
    });
    setFavorite(next);
    showToast(next ? '已加入收藏' : '已取消收藏');
  };

  const cycleSpeed = () => {
    const index = SPEEDS.indexOf(speed);
    setSpeed(SPEEDS[(index + 1) % SPEEDS.length]);
    bump();
  };

  const shownPosition = scrub ?? position;
  const ratio = duration > 0 ? Math.min(Math.max(shownPosition / duration, 0), 1) : 0;

  if (loadError) {
    return (
      <div className="player player-error-screen">
        <p className="error-text">{loadError}</p>
        <div className="overlay-actions">
          <Chip label="返回详情" onClick={handleBack} radius={10} size="md" />
        </div>
      </div>
    );
  }

  return (
    <div className="player" onClick={onSurfaceClick}>
      <video
        ref={videoRef}
        className="player-video"
        playsInline
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onClick={onSurfaceClick}
      />

      {needGesture && !paused ? <p className="player-tip">点击画面开始播放</p> : null}
      {buffering && !playError ? <p className="player-buffering">缓冲中…</p> : null}
      {paused && !playError && !buffering ? (
        <button
          type="button"
          className="player-center-play"
          tabIndex={-1}
          aria-label="播放"
          onClick={(event) => {
            event.stopPropagation();
            togglePlay();
          }}
        >
          ▶
        </button>
      ) : null}
      {seekHint !== null ? (
        <div className="player-seek-hint">
          <span>{formatTime(seekHint)}</span>
          <span className="player-seek-total">{formatTime(duration)}</span>
        </div>
      ) : null}
      {playError ? (
        <div className="player-play-error">
          <p>{playError}</p>
          <div className="overlay-actions">
            <Chip label="返回详情" onClick={handleBack} radius={10} size="md" />
          </div>
        </div>
      ) : null}

      {menuVisible ? (
        <div className="player-menu" onClick={(event) => event.stopPropagation()}>
          <div className="player-top">
            <span className="player-title">{detail?.name ?? ''}</span>
          </div>
          <div className="player-bottom" onClick={bump}>
            <div className="player-actions">
              <Chip
                label="上集"
                onClick={() => switchEpisode(episodeIndex - 1)}
                disabled={episodeIndex <= 0}
                radius={6}
              />
              <Chip
                label="下集"
                onClick={() => switchEpisode(episodeIndex + 1)}
                disabled={episodeIndex >= episodes.length - 1}
                radius={6}
              />
              <Chip label="选集" onClick={() => setShowEpisodes(true)} radius={6} />
              <Chip label={'倍速 ' + speed + 'x'} onClick={cycleSpeed} radius={6} />
              <Chip
                label={favorite ? '已收藏' : '收藏'}
                selected={favorite}
                onClick={onToggleFavorite}
                radius={6}
              />
              <Chip label="返回" onClick={handleBack} radius={6} />
            </div>

            <div className="player-progress">
              <span className="player-time">{formatTime(shownPosition)}</span>
              <div
                ref={trackRef}
                className="player-track"
                role="slider"
                tabIndex={0}
                aria-label="播放进度"
                aria-valuemin={0}
                aria-valuemax={Math.floor(duration)}
                aria-valuenow={Math.floor(shownPosition)}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setScrub(ratioOf(event.clientX) * duration);
                  setMenuVisible(true);
                  bump();
                }}
                onPointerMove={(event) => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                  setScrub(ratioOf(event.clientX) * duration);
                }}
                onPointerUp={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                  const target = ratioOf(event.clientX) * duration;
                  setScrub(null);
                  seekTo(target);
                  bump();
                }}
                onPointerCancel={() => setScrub(null)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft') {
                    event.preventDefault();
                    seekTo(shownPosition - stepSeconds('track-left'));
                  } else if (event.key === 'ArrowRight') {
                    event.preventDefault();
                    seekTo(shownPosition + stepSeconds('track-right'));
                  }
                }}
              >
                <span className="player-track-bg" />
                <span className="player-track-played" style={{ width: ratio * 100 + '%' }} />
                <span className="player-track-thumb" style={{ left: ratio * 100 + '%' }} />
              </div>
              <span className="player-time">{formatTime(duration)}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="player-idle-bar" aria-hidden="true">
          <span className="player-idle-played" style={{ width: ratio * 100 + '%' }} />
        </div>
      )}

      {showEpisodes ? (
        <div className="overlay" onClick={() => setShowEpisodes(false)}>
          <div className="overlay-panel" onClick={(event) => event.stopPropagation()}>
            <h3 className="overlay-title">{detail?.name ?? ''} · 选集</h3>
            <div className="overlay-list">
              {episodes.map((item, index) => (
                <Chip
                  key={item.name + index}
                  label={item.name}
                  selected={index === episodeIndex}
                  onClick={() => switchEpisode(index)}
                />
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
