import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDetail, fetchSearch, resolvePlayUrl } from '../api';
import { Chip } from '../components/Chip';
import { attachHls } from '../hls';
import { detailHash, goBack, navigate, playHash } from '../router';
import { isFavorite, readProgress, saveProgress, toggleFavorite } from '../store';
import { showToast } from '../toast';
import type { PlayLine, VodDetail } from '../types';

/** 简介是 HTML 片段：去标签、解实体、压空白。 */
function plainText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function splitActors(raw: string): string[] {
  return raw
    .split(/[,，/、|]/)
    .map((name) => name.trim())
    .filter((name) => name !== '')
    .slice(0, 12);
}

/**
 * 默认线路：优先挑第一条 m3u8 线路。
 * 源站里有的线路给的是 HTML 分享页，代理拉不到流（502），优先选真能播的那条。
 */
function preferredLineIndex(lines: PlayLine[]): number {
  const index = lines.findIndex((line) =>
    line.episodes.some((episode) => /\.m3u8(\?|$)/i.test(episode.url)),
  );
  return index >= 0 ? index : 0;
}

interface OtherSite {
  id: string;
  name: string;
}

export function Detail({ id }: { id: string }): JSX.Element {
  const [detail, setDetail] = useState<VodDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lineIndex, setLineIndex] = useState(0);
  const [episodeIndex, setEpisodeIndex] = useState(0);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState(false);
  const [otherSites, setOtherSites] = useState<OtherSite[]>([]);
  const [favorite, setFavorite] = useState(false);
  const [showSynopsis, setShowSynopsis] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setDetail(null);
    setPreviewUrl('');
    setPreviewError(false);
    setOtherSites([]);
    fetchDetail(id)
      .then((result) => {
        if (cancelled) return;
        if (!result) {
          setError('没有找到这部影片');
          setLoading(false);
          return;
        }
        setDetail(result);
        setLineIndex(preferredLineIndex(result.lines));
        setEpisodeIndex(0);
        setFavorite(isFavorite(result.id));
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError('详情加载失败，请稍后再试');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // 其它站点：同名影片在别的源站上也有一份时列出来（没有就整行不显示）
  useEffect(() => {
    if (!detail) return;
    let cancelled = false;
    fetchSearch(detail.name)
      .then((list) => {
        if (cancelled) return;
        const seen = new Set<string>([detail.src]);
        const sites: OtherSite[] = [];
        for (const item of list) {
          if (!item.src || seen.has(item.src) || item.id === detail.id) continue;
          seen.add(item.src);
          sites.push({ id: item.id, name: item.src });
        }
        setOtherSites(sites.slice(0, 10));
      })
      .catch(() => {
        if (!cancelled) setOtherSites([]);
      });
    return () => {
      cancelled = true;
    };
  }, [detail]);

  const line = detail?.lines[lineIndex];
  const episode = line?.episodes[episodeIndex];
  const episodeUrl = episode?.url ?? '';

  // 换线路/换集：重新解析预览地址
  useEffect(() => {
    if (!episodeUrl) {
      setPreviewUrl('');
      return;
    }
    let cancelled = false;
    setPreviewUrl('');
    setPreviewError(false);
    resolvePlayUrl(episodeUrl)
      .then((url) => {
        if (!cancelled) setPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPreviewError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [episodeUrl]);

  // 预览：静音自动播放，从上次进度接着播，失败退回海报
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !previewUrl || !detail) return;
    const startAt = readProgress(detail.name, episodeIndex);
    const handle = attachHls(video, previewUrl, () => {
      setPreviewError(true);
    });
    const onLoadedMetadata = () => {
      if (startAt > 5 && Number.isFinite(video.duration) && startAt < video.duration) {
        video.currentTime = startAt;
      }
    };
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.muted = true;
    void video.play().catch(() => {
      // 浏览器拦截自动播放：保持静音重试一次，仍失败就停在首帧
      video.muted = true;
      void video.play().catch(() => undefined);
    });
    return () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      handle.destroy();
    };
  }, [previewUrl, detail, episodeIndex]);

  const openPlayer = useCallback(() => {
    if (!detail) return;
    if (detail.lines.length === 0) {
      showToast('该线路暂不可播，换一条线路试试');
      return;
    }
    // 预览已经播到哪儿，全屏就从哪儿接着播（和 App 一致）
    const video = videoRef.current;
    if (video && video.currentTime > 5) {
      saveProgress(
        detail.name,
        episodeIndex,
        video.currentTime,
        Number.isFinite(video.duration) ? video.duration : 0,
      );
    }
    navigate(playHash(detail.id, lineIndex, episodeIndex));
  }, [detail, lineIndex, episodeIndex]);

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

  const synopsis = plainText(detail?.content ?? '');
  const actors = splitActors(detail?.actors ?? '');

  if (loading) {
    return (
      <div className="page">
        <div className="detail-skeleton">
          <div className="detail-skeleton-preview" />
          <div className="detail-skeleton-info">
            <div className="skeleton-line" />
            <div className="skeleton-line short" />
            <div className="skeleton-line" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="page">
        <div className="state">
          <p className="error-text">{error || '没有找到这部影片'}</p>
          <Chip label="返回" onClick={() => goBack('#/')} radius={10} size="md" />
        </div>
      </div>
    );
  }

  return (
    <div className="page detail-page">
      <div className="detail-top">
        <div
          className="preview-box"
          role="button"
          tabIndex={0}
          aria-label="进入全屏播放"
          onClick={openPlayer}
          onDoubleClick={openPlayer}
          onContextMenu={(event) => {
            event.preventDefault();
            openPlayer();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              openPlayer();
            }
          }}
        >
          <video ref={videoRef} className="preview-video" playsInline muted loop />
          {previewError || !previewUrl ? (
            <img
              className="preview-poster"
              src={detail.pic}
              alt={detail.name}
              onError={(event) => {
                event.currentTarget.style.display = 'none';
              }}
            />
          ) : null}
          <span className="preview-hint">
            {previewError ? '该线路暂不可播，换一条线路试试' : '点击进入全屏播放'}
          </span>
        </div>

        <div className="detail-info">
          <div className="detail-title-row">
            <h1 className="detail-title">
              {detail.name}
              {detail.year ? <span className="detail-year"> · {detail.year}</span> : null}
            </h1>
            <Chip
              label={favorite ? '已收藏' : '收藏'}
              selected={favorite}
              onClick={onToggleFavorite}
              radius={10}
            />
          </div>

          {actors.length > 0 ? (
            <div className="cast-row">
              {actors.map((name) => (
                <span className="cast-chip" key={name}>
                  {name}
                </span>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            className="synopsis"
            onClick={() => setShowSynopsis(true)}
            title="查看完整简介"
          >
            {synopsis || '暂无简介'}
          </button>
        </div>
      </div>

      {detail.lines.length > 0 ? (
        <div className="detail-rows">
          <div className="chip-row">
            <span className="chip-row-label">线路</span>
            <div className="chip-row-values">
              {detail.lines.map((item, index) => (
                <Chip
                  key={item.name + index}
                  label={item.name}
                  selected={index === lineIndex}
                  onClick={() => {
                    setLineIndex(index);
                    setEpisodeIndex(0);
                  }}
                />
              ))}
            </div>
          </div>

          <div className="chip-row">
            <span className="chip-row-label">选集</span>
            <div className="chip-row-values">
              {(detail.lines[lineIndex]?.episodes ?? []).map((item, index) => (
                <Chip
                  key={item.name + index}
                  label={item.name}
                  selected={index === episodeIndex}
                  onClick={() => {
                    setEpisodeIndex(index);
                    navigate(playHash(detail.id, lineIndex, index));
                  }}
                />
              ))}
            </div>
          </div>

          {otherSites.length > 0 ? (
            <div className="chip-row">
              <span className="chip-row-label">站点</span>
              <div className="chip-row-values">
                {otherSites.map((site) => (
                  <Chip
                    key={site.id}
                    label={site.name}
                    onClick={() => navigate(detailHash(site.id))}
                    radius={6}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="detail-rows">
          <p className="muted">这部片暂时没有可播线路</p>
        </div>
      )}

      {showSynopsis ? (
        <div className="overlay" onClick={() => setShowSynopsis(false)}>
          <div className="overlay-panel synopsis-panel" onClick={(event) => event.stopPropagation()}>
            <h3 className="overlay-title">{detail.name}</h3>
            <p className="synopsis-full">{synopsis || '暂无简介'}</p>
            <div className="overlay-actions">
              <Chip label="关闭" onClick={() => setShowSynopsis(false)} radius={10} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
