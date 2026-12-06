import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { isSceneBlurActive, type SceneBlurConfig } from "../lib/sceneBlur";

interface SceneBlurPlaybackOptions {
  config: SceneBlurConfig;
  root: RefObject<HTMLElement | null>;
  sourceUrl: string | null;
  currentTime: number;
  duration: number;
  playing: boolean;
  playbackRate: number;
  enabled: boolean;
}

interface ProviderClock {
  source: string;
  time: number;
  duration: number;
  at: number;
  playing: boolean;
  rate: number;
}

export interface SceneBlurPlaybackState {
  active: boolean;
  remainingSeconds: number | null;
}

/** Continue the confirmed playback clock between provider messages. */
export function estimateSceneBlurPlaybackTime(
  report: Pick<ProviderClock, "time" | "at" | "playing" | "rate">,
  now: number,
  playing: boolean,
  playbackRate: number,
): number {
  const age = Math.max(0, now - report.at) / 1000;
  const advancing = playing && report.playing;
  const currentRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
  const reportedRate = Number.isFinite(report.rate) && report.rate > 0 ? report.rate : 1;
  return report.time + (advancing ? age * Math.max(reportedRate, currentRate) : 0);
}

export function remainingSceneBlurSeconds(config: SceneBlurConfig, time: number, earlyTolerance = 0): number | null {
  if (!Number.isFinite(time) || time < 0) return null;
  const first = config.ranges.find(range => range.start <= time + earlyTolerance && range.end > time);
  if (!first) return null;

  // Consecutive/overlapping ranges form one continuous mask, so the timer
  // counts down to the moment the video is actually revealed.
  let end = first.end;
  for (const range of config.ranges) {
    if (range.start <= end && range.end > end) end = range.end;
  }
  return Math.max(0, Math.ceil(end - time));
}

/**
 * Native media is masked against video.currentTime, including immediate seeks.
 * External iframe clocks are approximate: providers can report several seconds
 * apart, and a provider-native seek cannot be known until its next report.
 * Their conservative window starts early and stays masked until a fresh clock
 * confirms the range ended. No metadata means leave verification/Play readable.
 */
export function useSceneBlurPlaybackState(options: SceneBlurPlaybackOptions): SceneBlurPlaybackState {
  const { config, root, sourceUrl, currentTime, duration, playing, playbackRate, enabled } = options;
  const usable = enabled && config.enabled && config.ranges.length > 0 && Boolean(sourceUrl);
  const latest = useRef(options);
  latest.current = options;
  const clock = useRef<ProviderClock | null>(null);
  const previous = useRef({ source: sourceUrl, time: currentTime, duration });
  const awaitingNewClock = useRef(false);
  const refresh = useRef<() => void>(() => {});
  const maskRef = useRef({ source: sourceUrl, active: false, remainingSeconds: null as number | null });
  const [mask, setMask] = useState(maskRef.current);

  const commit = useCallback((source: string | null, active: boolean, remainingSeconds: number | null = null) => {
    // The countdown changes at most once per second; intermediate animation
    // frames reuse the current state and do not trigger React renders.
    const remaining = active && Number.isFinite(remainingSeconds) ? remainingSeconds : null;
    if (maskRef.current.source === source && maskRef.current.active === active &&
        maskRef.current.remainingSeconds === remaining) return;
    const next = { source, active, remainingSeconds: remaining };
    maskRef.current = next;
    setMask(next);
  }, []);

  useEffect(() => {
    const prior = previous.current;
    const sourceChanged = prior.source !== sourceUrl;
    const clockChanged = prior.time !== currentTime || prior.duration !== duration;
    previous.current = { source: sourceUrl, time: currentTime, duration };
    if (sourceChanged) {
      clock.current = null;
      // A new iframe can briefly inherit the preceding movie's React clock.
      // Do not treat unchanged old metadata as a report from the new source.
      awaitingNewClock.current = !clockChanged;
    }
    if (clockChanged) awaitingNewClock.current = false;
    if (!usable || !sourceUrl || !Number.isFinite(currentTime) || currentTime < 0 ||
        !Number.isFinite(duration) || duration <= 0) {
      clock.current = null;
    } else if (!awaitingNewClock.current) {
      const last = clock.current;
      if (!last || last.source !== sourceUrl || last.time !== currentTime ||
          last.duration !== duration || last.playing !== playing) {
        clock.current = {
          source: sourceUrl, time: currentTime, duration, playing,
          at: performance.now(), rate: Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
        };
      }
    }
    refresh.current();
  }, [sourceUrl, currentTime, duration, playing, playbackRate, usable]);

  useEffect(() => {
    commit(sourceUrl, false);
    if (!usable) {
      clock.current = null;
      return;
    }
    let live = true;
    let animation = 0;
    let video: HTMLVideoElement | null = null;
    const events = ["seeking", "seeked", "timeupdate", "play", "playing", "pause", "waiting", "ended", "loadedmetadata"] as const;

    const read = () => {
      const value = latest.current;
      if (!live || value.sourceUrl !== sourceUrl || !value.enabled || !value.config.enabled || !value.config.ranges.length) {
        commit(sourceUrl, false);
        return;
      }
      if (video?.isConnected) {
        // Never advance native subtitles/masking from elapsed wall time: a
        // paused, seeking or buffering video can stay on exactly the same frame.
        const remainingSeconds = remainingSceneBlurSeconds(value.config, video.currentTime);
        commit(sourceUrl, isSceneBlurActive(value.config, video.currentTime), remainingSeconds);
        return;
      }
      const report = clock.current;
      if (!report || report.source !== sourceUrl || report.duration <= 0) {
        commit(sourceUrl, false);
        return;
      }
      // Provider events may arrive several seconds apart. Keep estimating from
      // the last trusted report while playback is confirmed active, otherwise
      // the countdown can become unknown and leave the scene blurred forever.
      const estimated = estimateSceneBlurPlaybackTime(
        report, performance.now(), value.playing, value.playbackRate,
      );
      const remainingSeconds = remainingSceneBlurSeconds(value.config, estimated, 1);
      commit(sourceUrl, remainingSeconds !== null, remainingSeconds);
    };
    const animate = () => {
      animation = 0;
      if (video && !video.isConnected) bindVideo();
      read();
      if (live && (video ? !video.paused && !video.ended : latest.current.playing)) {
        animation = requestAnimationFrame(animate);
      }
    };
    const update = () => {
      if (!live) return;
      bindVideo();
      read();
      const advancing = video ? !video.paused && !video.ended : latest.current.playing;
      if (advancing && !animation) animation = requestAnimationFrame(animate);
      if (!advancing && animation) { cancelAnimationFrame(animation); animation = 0; }
    };
    function bindVideo() {
      const candidate = root.current?.querySelector<HTMLVideoElement>("video:not([data-player-ad])") ?? null;
      if (candidate === video) return;
      events.forEach(event => video?.removeEventListener(event, update));
      video = candidate;
      events.forEach(event => video?.addEventListener(event, update));
    }
    refresh.current = update;
    const observer = new MutationObserver(update);
    if (root.current) observer.observe(root.current, { childList: true, subtree: true });
    update();

    return () => {
      live = false;
      cancelAnimationFrame(animation);
      observer.disconnect();
      events.forEach(event => video?.removeEventListener(event, update));
      if (refresh.current === update) refresh.current = () => {};
    };
  }, [root, sourceUrl, usable, commit]);

  useEffect(() => { refresh.current(); }, [config]);
  return usable && mask.source === sourceUrl
    ? { active: mask.active, remainingSeconds: mask.remainingSeconds }
    : { active: false, remainingSeconds: null };
}

/** Backward-compatible boolean API for existing player fixtures. */
export function useSceneBlurPlayback(options: SceneBlurPlaybackOptions): boolean {
  return useSceneBlurPlaybackState(options).active;
}
