import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, CalendarClock, Check, CirclePause, CirclePlay, Clock3,
  ExternalLink, Eye, Facebook, Film, Instagram, ListVideo, Loader2, Pencil, Plus, RefreshCw,
  Send, ShieldCheck, Trash2, Youtube,
} from "lucide-react";
import type { Movie } from "../../types";
import type { InstagramPublishingQuota } from "../../../features/social-publishing/connectionTypes";
import type { SocialPublicationJob } from "../../../features/social-publishing/types";
import { catalogCardImage } from "../../../features/social-publishing/catalogCardMedia";
import "./SocialAutomationModule.css";

type PostKind = "news" | "trailer" | "promotion";
type Platform = "instagram" | "facebook" | "youtube" | "telegram";
type Settings = {
  version: number;
  dailyCounts: Record<PostKind, number>;
  topics: { regions: Array<"foreign" | "korean" | "chinese">; categories: string[] };
  platforms: Record<Platform, boolean>;
  schedule: { timezone: "Asia/Baghdad"; startTime: string; endTime: string; paused: boolean };
  weeklyCalendar: {
    dailyTargets: { reels: { min: number; max: number }; feed: { min: number; max: number }; stories: { min: number; max: number }; cinemaChatCards: number };
    days: Record<"monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday", { enabled: boolean; slots: Array<{ id: string; category: string; format: "reels" | "feed" | "stories" | "carousel"; interactive: boolean; count: number; platforms: Platform[]; times: string[] }> }>;
  };
  captions: Record<PostKind, string>;
  design: { template: "cinemachat-cinematic" | "cinemachat-minimal"; includeBranding: boolean };
  updatedAt: string | null;
  updatedBy: string | null;
};
type SocialJob = {
  id: string; contentKind?: PostKind; title?: string; caption: string; description?: string;
  platforms: Platform[]; scheduledAt: string; status: string; createdAt: string;
  approvalStatus?: "pending" | "approved";
  platformStatus?: Partial<Record<Platform, { status: string; errorCode?: string }>>;
  automation?: SocialPublicationJob["automation"];
  provenance?: Pick<NonNullable<SocialPublicationJob["provenance"]>, "source" | "kurdishSubtitleStatus">;
  media?: { type: "text" | "image" | "video"; mimeType?: string; rightsConfirmed?: boolean; catalogImageUrl?: string };
};
type TodayPosts = { dayKey: string; jobs: SocialJob[]; truncated: boolean };
type Readiness = { mode: "DRY_RUN" | "LIVE"; livePublishingEnabled: boolean; schedulerEnabled?: boolean; platforms: Record<Platform, { configured: boolean }> };
type AccountConnection = {
  available: boolean;
  account: { id: string; name: string; handle?: string; verifiedAt: string; needsReconnect: boolean } | null;
  flow?: { id: string; phase: "waiting" | "exchanging" | "choose" | "denied"; choices?: Array<{ id: string; name: string }>; errorCode?: string };
};
type SocialConnectionOverview = { canManage: boolean; storageReady: boolean; platforms: Record<Platform, AccountConnection> };
type DailyRun = { dayKey: string; status: "running" | "partial" | "complete" | "failed"; created: Record<PostKind, number>; skipped: Record<PostKind, number>; errors: string[]; jobIds: string[] };
type Props = { request: (path: string, options?: RequestInit) => Promise<Response>; catalogMovies: Movie[] };
type Editor = { kind: PostKind; title: string; caption: string; localTime: string; platforms: Platform[]; mediaType: "text" | "image" | "video"; mediaUrl: string; rightsConfirmed: boolean; movieId: string };

const DEFAULTS: Settings = {
  version: 0,
  dailyCounts: { news: 2, trailer: 2, promotion: 1 },
  topics: { regions: ["foreign", "korean", "chinese"], categories: ["news", "trailers", "catalog-promotions"] },
  platforms: { instagram: false, facebook: false, youtube: false, telegram: false },
  schedule: { timezone: "Asia/Baghdad", startTime: "09:00", endTime: "21:00", paused: true },
  weeklyCalendar: {
    dailyTargets: { reels: { min: 1, max: 2 }, feed: { min: 1, max: 2 }, stories: { min: 1, max: 2 }, cinemaChatCards: 1 },
    days: {
      monday: { enabled: true, slots: [{ id: "monday-trailers", category: "Movie clips and trailers", format: "reels", interactive: false, count: 2, platforms: [], times: ["13:00", "19:00"] }] },
      tuesday: { enabled: true, slots: [{ id: "tuesday-verified-news", category: "Verified foreign movie news", format: "feed", interactive: false, count: 1, platforms: [], times: ["18:00"] }] },
      wednesday: { enabled: true, slots: [{ id: "wednesday-polls", category: "Polls and questions (official support required)", format: "stories", interactive: true, count: 0, platforms: [], times: [] }] },
      thursday: { enabled: true, slots: [{ id: "thursday-reviews", category: "Movie reviews: Why watch this movie?", format: "feed", interactive: false, count: 1, platforms: [], times: ["18:00"] }] },
      friday: { enabled: true, slots: [{ id: "friday-memes", category: "Movie memes and comedy", format: "reels", interactive: false, count: 1, platforms: [], times: ["16:00"] }, { id: "friday-post", category: "Movie memes and comedy", format: "feed", interactive: false, count: 1, platforms: [], times: ["20:00"] }] },
      saturday: { enabled: true, slots: [{ id: "saturday-top-five", category: "Top 5 movie recommendations", format: "carousel", interactive: false, count: 1, platforms: [], times: ["17:00"] }] },
      sunday: { enabled: true, slots: [{ id: "sunday-nostalgia", category: "Nostalgia and behind-the-scenes", format: "feed", interactive: false, count: 1, platforms: [], times: ["18:00"] }, { id: "sunday-reel", category: "Nostalgia and behind-the-scenes", format: "reels", interactive: false, count: 1, platforms: [], times: ["20:00"] }] },
    },
  },
  captions: { news: "", trailer: "", promotion: "" },
  design: { template: "cinemachat-cinematic", includeBranding: true },
  updatedAt: null, updatedBy: null,
};
const WEEKDAYS = [
  ["monday", "دووشەممە"], ["tuesday", "سێشەممە"], ["wednesday", "چوارشەممە"], ["thursday", "پێنجشەممە"],
  ["friday", "هەینی"], ["saturday", "شەممە"], ["sunday", "یەکشەممە"],
] as const;
const FORMAT_LABEL: Record<"reels" | "feed" | "stories" | "carousel", string> = { reels: "Reels", feed: "پۆستی Feed", stories: "Stories", carousel: "Carousel" };
const KIND_LABEL: Record<PostKind, string> = { news: "هەواڵی فیلم و زنجیرە", trailer: "ترەیلەری ڕێگەپێدراو", promotion: "ناسـاندنی فیلمی CinemaChat" };
const CHANNELS: Array<{ id: Platform; name: string; Icon: typeof Instagram }> = [
  { id: "instagram", name: "Instagram", Icon: Instagram },
  { id: "facebook", name: "Facebook Page", Icon: Facebook },
  { id: "youtube", name: "YouTube", Icon: Youtube },
  { id: "telegram", name: "Telegram", Icon: Send },
];
const API_ROOT = "/api/admin/social-publishing";
const SETTINGS_URL = "/api/admin/social-automation/settings";
const SITE_HOME = "https://www.cinamachat.com/";
const JOB_LABEL: Record<string, string> = {
  queued: "لە ڕیزدایە", retrying: "دووبارە هەوڵ دەدرێت", processing: "لە پرۆسەدایە",
  simulated: "تاقیکراوەتەوە (DRY_RUN)", succeeded: "بڵاو کراوەتەوە", partial: "بەشێکی سەرکەوتووە",
  failed: "هەڵەی هەبووە", cancelled: "هەڵوەشاوەتەوە",
};
const SOURCE_LABEL: Record<NonNullable<SocialJob["provenance"]>["source"], string> = {
  "cinemachat-catalog": "کاڵۆگی CinemaChat", "official-news": "سەرچاوەی فەرمیی هەواڵ",
  "licensed-trailer": "ترەیلەری مۆڵەتپێدراو", "verified-editorial": "ناوەڕۆکی پشتڕاستکراو",
};
// The editor accepts Baghdad wall time. Do not apply the browser's timezone.
const localBaghdadTime = (iso: string) => {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() + 3 * 60 * 60_000).toISOString().slice(0, 16);
};
const baghdadIso = (local: string) => new Date(`${local}:00+03:00`).toISOString();
const messageFrom = async (response: Response, fallback: string) => {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || fallback);
  return payload;
};

function PreparedPostPreview({ job, request, onClose, onApprove, approving }: {
  job: SocialJob; request: Props["request"]; onClose: () => void; onApprove: () => void; approving: boolean;
}) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [media, setMedia] = useState<string | null | undefined>(undefined);
  const [duration, setDuration] = useState<number | null>(null);
  const mediaType = job.media?.type;
  const hasMedia = mediaType === "image" || mediaType === "video";
  useEffect(() => {
    if (!hasMedia) return;
    const controller = new AbortController();
    void requestRef.current(`${API_ROOT}/queue/${encodeURIComponent(job.id)}/preview`, { signal: controller.signal })
      .then(async response => response.ok ? response.json() : null)
      .then(result => { if (!controller.signal.aborted) setMedia(result?.mediaUrl || null); })
      .catch(() => { if (!controller.signal.aborted) setMedia(null); });
    return () => controller.abort();
  }, [job.id, hasMedia]);

  const hashtags = [...new Set(Array.from(job.caption.matchAll(/(?:^|[\s(\[«“"'])#[\p{L}\p{M}\p{N}_\u200c\u200d]+/gu), match => match[0].slice(match[0].indexOf("#"))))];
  const time = localBaghdadTime(job.scheduledAt).slice(11);
  const title = job.title || (job.contentKind ? KIND_LABEL[job.contentKind] : "پۆستی ئامادەکراو");

  return <article className="social23__post-preview" aria-label="پێشبینینی پۆست">
    <div className="social23__post-preview-heading">
      <div><h3>{title}</h3><p><time dateTime={job.scheduledAt} dir="ltr">{time}</time> · کاتی بەغدا · {JOB_LABEL[job.status] || job.status}</p></div>
      <button type="button" className="social23__close" onClick={onClose} aria-label="داخستنی پێشبینین">×</button>
    </div>
    <div className="social23__post-preview-content">
      {hasMedia && <div className="social23__post-media">
        {media ? mediaType === "image"
          ? <img src={media} referrerPolicy="no-referrer" alt={`وێنەی ${title}`} onError={() => setMedia(null)} />
          : <video src={media} controls playsInline preload="metadata" aria-label={`ڤیدیۆی ${title}`} onError={() => setMedia(null)} onLoadedMetadata={event => {
            const seconds = event.currentTarget.duration;
            if (Number.isFinite(seconds) && seconds > 0) setDuration(Math.round(seconds));
          }} />
          : <p>{media === undefined ? "میدیا بار دەکرێت…" : "میدیای گشتی بۆ پێشبینین بەردەست نییە."}</p>}
        <small>{job.media?.rightsConfirmed ? "مافی بڵاوکردنەوە تۆمار کراوە" : "مافی بڵاوکردنەوە هێشتا پشتڕاست نەکراوەتەوە"}</small>
        {mediaType === "video" && duration !== null && <small>ماوە <bdi>{Math.floor(duration / 60)}:{String(duration % 60).padStart(2, "0")}</bdi></small>}
        <small>قەبارەی فایل لە ڕیزدا تۆمار نەکراوە.</small>
      </div>}
      <div className="social23__post-copy">
        {job.description && <p dir="auto">{job.description}</p>}
        <h4>کاپشن</h4><p className="social23__post-caption" dir="auto">{job.caption}</p>
        <h4>هاشتاگەکان</h4>
        {hashtags.length ? <ul className="social23__post-tags">{hashtags.map(tag => <li key={tag}><bdi>{tag}</bdi></li>)}</ul> : <p>ئەم کاپشنە هاشتاگی تێدا نییە.</p>}
        <h4>پلاتفۆرمەکان</h4>
        <ul className="social23__post-tags">{job.platforms.map(platform => {
          const delivery = job.platformStatus?.[platform];
          return <li key={platform}>{CHANNELS.find(channel => channel.id === platform)?.name || platform}{delivery && <> · {JOB_LABEL[delivery.status] || delivery.status}</>}</li>;
        })}</ul>
        <p>{job.approvalStatus === "approved" ? "پەسەند کراوە" : "چاوەڕوانی پەسەندکردنی دەستییە"}{job.automation && <> · {FORMAT_LABEL[job.automation.format]}</>}{job.provenance && <> · {SOURCE_LABEL[job.provenance.source]}</>}</p>
        {job.provenance?.kurdishSubtitleStatus === "available" && <p>ژێرنووسی کوردی بەردەستە.</p>}
        {job.provenance?.kurdishSubtitleStatus === "unavailable" && <p>ژێرنووسی کوردی بەردەست نییە.</p>}
        {job.approvalStatus !== "approved" && ["queued", "retrying"].includes(job.status) && (
          <button type="button" className="social23__button social23__button--gold" disabled={approving} onClick={onApprove}>
            <Check size={15} /> پەسەندکردن بۆ <bdi>{time}</bdi>
          </button>
        )}
        <a className="social23__button social23__button--gold" href={SITE_HOME} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} /> سەردانی CinemaChat بکە</a>
      </div>
    </div>
  </article>;
}

export function SocialAutomationModule({ request, catalogMovies }: Props) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [socialConnections, setSocialConnections] = useState<SocialConnectionOverview | null>(null);
  const [instagramQuota, setInstagramQuota] = useState<InstagramPublishingQuota | null>(null);
  const [loadingQuota, setLoadingQuota] = useState(false);
  const [quotaError, setQuotaError] = useState(false);
  const [dailyRun, setDailyRun] = useState<DailyRun | null>(null);
  const [providersReady, setProvidersReady] = useState({ officialNews: false, licensedTrailers: false, cinemaChatCatalog: false });
  const [jobs, setJobs] = useState<SocialJob[]>([]);
  const [today, setToday] = useState<TodayPosts | null>(null);
  const [todayLoading, setTodayLoading] = useState(true);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const todayRequestId = useRef(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SocialJob | null>(null);
  const [editorError, setEditorError] = useState("");
  const [telegramBotToken, setTelegramBotToken] = useState("");
  const [telegramChannel, setTelegramChannel] = useState("");
  const [editor, setEditor] = useState<Editor>({ kind: "news", title: "", caption: "", localTime: "", platforms: [], mediaType: "text", mediaUrl: "", rightsConfirmed: false, movieId: "" });

  const updateWeeklySlot = (weekday: keyof Settings["weeklyCalendar"]["days"], slotId: string, update: (slot: Settings["weeklyCalendar"]["days"][typeof weekday]["slots"][number]) => Settings["weeklyCalendar"]["days"][typeof weekday]["slots"][number]) => {
    setSettings(value => ({ ...value, weeklyCalendar: { ...value.weeklyCalendar, days: { ...value.weeklyCalendar.days, [weekday]: { ...value.weeklyCalendar.days[weekday], slots: value.weeklyCalendar.days[weekday].slots.map(item => item.id === slotId ? update(item) : item) } } } }));
  };

  const addWeeklySlot = (weekday: keyof Settings["weeklyCalendar"]["days"]) => {
    const id = `${weekday}-${Date.now().toString(36)}`;
    setSettings(value => ({ ...value, weeklyCalendar: { ...value.weeklyCalendar, days: { ...value.weeklyCalendar.days, [weekday]: { ...value.weeklyCalendar.days[weekday], slots: [...value.weeklyCalendar.days[weekday].slots, { id, category: "ناوەڕۆکی نوێ", format: "feed", interactive: false, count: 1, platforms: [], times: ["18:00"] }] } } } }));
  };

  const refreshToday = useCallback(async () => {
    const id = ++todayRequestId.current;
    setTodayLoading(true);
    try {
      const result = await messageFrom(await requestRef.current(`${API_ROOT}/today`), "پۆستەکانی ئەمڕۆ بەردەست نین.");
      if (todayRequestId.current === id) setToday(Array.isArray(result.jobs) && typeof result.dayKey === "string" ? result : null);
    } catch {
      if (todayRequestId.current === id) setToday(null);
    } finally {
      if (todayRequestId.current === id) setTodayLoading(false);
    }
  }, []);

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError("");
    const todayRequest = refreshToday();
    try {
      const [settingResponse, statusResponse, queueResponse, historyResponse, dailyRunResponse, connectionResponse] = await Promise.all([
        requestRef.current(SETTINGS_URL), requestRef.current(`${API_ROOT}/status`), requestRef.current(`${API_ROOT}/queue?limit=100`), requestRef.current(`${API_ROOT}/history?limit=100`), requestRef.current("/api/admin/social-automation/daily-run"), requestRef.current("/api/admin/social-connections"),
      ]);
      const [settingResult, statusResult, queueResult, historyResult, dailyRunResult, connectionResult] = await Promise.all([
        messageFrom(settingResponse, "ڕێکخستنەکان نەهاتوون."), messageFrom(statusResponse, "دۆخی پلاتفۆرمەکان بەردەست نییە."),
        messageFrom(queueResponse, "ڕیزی پۆستەکان بەردەست نییە."), messageFrom(historyResponse, "مێژووی پۆستەکان بەردەست نییە."), messageFrom(dailyRunResponse, "دۆخی ئۆتۆماتیکی ڕۆژانە بەردەست نییە."), messageFrom(connectionResponse, "دۆخی پەیوەندیی پلاتفۆرمەکان بەردەست نییە."),
      ]);
      setSettings({ ...DEFAULTS, ...settingResult.settings, weeklyCalendar: settingResult.settings.weeklyCalendar || DEFAULTS.weeklyCalendar });
      setReadiness(statusResult.readiness);
      setSocialConnections(connectionResult.connections);
      setDailyRun(dailyRunResult.run || null);
      setProvidersReady(dailyRunResult.providers || { officialNews: false, licensedTrailers: false, cinemaChatCatalog: false });
      const combined: SocialJob[] = [...(queueResult.jobs || []), ...(historyResult.jobs || [])];
      setJobs([...new Map(combined.map(job => [job.id, job])).values()]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "پەیوەندی بە خزمەتگوزاریی ئۆتۆماتیکەوە نەکرا.");
    } finally { setLoading(false); }
    await todayRequest;
  }, [refreshToday]);

  useEffect(() => { void refresh(); }, [refresh]);

  const showTodayPreview = (id: string) => {
    setPreviewId(id);
    document.getElementById(`social23-preview-${id}`)?.focus();
  };
  const closeTodayPreview = (id: string) => {
    setPreviewId(null);
    document.getElementById(`social23-preview-${id}`)?.focus();
  };

  const instagramAccount = socialConnections?.platforms?.instagram?.account;
  const visibleInstagramQuota = instagramQuota && instagramQuota.accountId === instagramAccount?.id && !instagramAccount.needsReconnect
    ? instagramQuota : null;
  const canReadQuota = Boolean(socialConnections?.canManage && instagramAccount && !instagramAccount.needsReconnect);
  const refreshInstagramQuota = async () => {
    if (!canReadQuota || loadingQuota) return;
    setLoadingQuota(true);
    setQuotaError(false);
    try {
      const result = await messageFrom(await request("/api/admin/social-connections/instagram/publishing-quota"), "");
      setInstagramQuota(result.quota);
    } catch {
      setInstagramQuota(null);
      setQuotaError(true);
    } finally {
      setLoadingQuota(false);
    }
  };

  const connectOAuthPlatform = async (platform: "facebook" | "instagram") => {
    setBusyId(`${platform}-connect`); setError(""); setNotice("");
    try {
      const payload = await messageFrom(await request(`/api/admin/social-connections/oauth/${platform}/start`, { method: "POST" }), `دەستپێکردنی OAuth ـی ${platform} سەرکەوتوو نەبوو.`);
      const authorizationUrl = new URL(String(payload.authorizationUrl || ""));
      if (authorizationUrl.origin !== "https://www.facebook.com") throw new Error("بەستەری Meta OAuth پشتڕاست نەکرایەوە.");
      const authWindow = window.open(authorizationUrl.toString(), "_blank");
      if (authWindow) authWindow.opener = null;
      else window.location.assign(authorizationUrl.toString());
      setNotice(`پەنجەرەی Meta بۆ ${platform} کراوەتەوە؛ دوای ڕێگەپێدان ئەکاونتەکە لە لیستەکە هەڵبژێرە.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : `پەیوەستکردنی ${platform} سەرکەوتوو نەبوو.`); }
    finally { setBusyId(""); }
  };

  const selectOAuthAccount = async (platform: "facebook" | "instagram", flowId: string, accountId: string) => {
    setBusyId(`${platform}-select`); setError("");
    try {
      await messageFrom(await request(`/api/admin/social-connections/oauth/${platform}/select`, { method: "POST", body: JSON.stringify({ flowId, accountId }) }), `هەڵبژاردنی ئەکاونتی ${platform} سەرکەوتوو نەبوو.`);
      await refresh(true);
      setNotice(`ئەکاونتی ${platform} لە سێرڤەر پشکنرا؛ هیچ پۆستێک بڵاونەکراوەتەوە.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : `هەڵبژاردنی ${platform} سەرکەوتوو نەبوو.`); }
    finally { setBusyId(""); }
  };

  const verifyConnection = async (platform: Exclude<Platform, "youtube">) => {
    setBusyId(`${platform}-verify`); setError("");
    try {
      await messageFrom(await request(`/api/admin/social-connections/${platform}/verify`, { method: "POST" }), `پشکنینی ${platform} سەرکەوتوو نەبوو.`);
      await refresh(true); setNotice(`پەیوەندیی ${platform} نوێ پشکنرایەوە.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : `پشکنینی ${platform} سەرکەوتوو نەبوو.`); }
    finally { setBusyId(""); }
  };

  const disconnectConnection = async (platform: Exclude<Platform, "youtube">) => {
    if (!window.confirm(`تۆماری پەیوەندیی ${platform} لە CinemaChat بسڕمەوە؟`)) return;
    setBusyId(`${platform}-disconnect`); setError("");
    try {
      await messageFrom(await request(`/api/admin/social-connections/${platform}`, { method: "DELETE" }), `لابردنی پەیوەندیی ${platform} سەرکەوتوو نەبوو.`);
      await refresh(true); setNotice(`تۆکنی پاشەکەوتکراوی ${platform} لە CinemaChat سڕایەوە. بۆ revoke ـی مۆڵەتی Meta، لە ڕێکخستنەکانی ئەکاونتی Meta بیسڕەوە.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : `لابردنی پەیوەندیی ${platform} سەرکەوتوو نەبوو.`); }
    finally { setBusyId(""); }
  };

  const connectTelegram = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusyId("telegram-connect"); setError("");
    const botToken = telegramBotToken;
    try {
      await messageFrom(await request("/api/admin/social-connections/telegram", { method: "POST", body: JSON.stringify({ botToken, channel: telegramChannel }) }), "پشکنینی بۆتی Telegram سەرکەوتوو نەبوو.");
      await refresh(true); setNotice("بۆتی Telegram پشکنرا و تۆکنی شفرەکراو لە سێرڤەر پاشەکەوت کرا؛ هیچ نامەیەک نەنێردرا.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "پەیوەستکردنی Telegram سەرکەوتوو نەبوو."); }
    finally { setTelegramBotToken(""); setBusyId(""); }
  };

  const queued = useMemo(() => jobs.filter(job => ["queued", "retrying", "processing"].includes(job.status)).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)), [jobs]);
  const history = useMemo(() => jobs.filter(job => !["queued", "retrying", "processing"].includes(job.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12), [jobs]);
  const dailyTotal = useMemo(() => Object.values(settings.dailyCounts).reduce((sum, value) => sum + value, 0), [settings.dailyCounts]);

  const saveSettings = async () => {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await request(SETTINGS_URL, { method: "PUT", body: JSON.stringify(settings) });
      const payload = await messageFrom(response, "ڕێکخستنەکان پاشەکەوت نەکران.");
      setSettings(payload.settings);
      const reconciliation = payload.reconciliation;
      setNotice(reconciliation?.error
        ? "ڕێکخستنەکان پاشەکەوت کران؛ بەڵام ڕیزی پۆستە چاوەڕوانەکان نوێ نەکرایەوە. تکایە نوێکردنەوە بکە."
        : reconciliation && typeof reconciliation.created === "number"
          ? `ڕێکخستنەکان پاشەکەوت کران؛ ${reconciliation.created} پۆستی نوێی شایستە خراوەتە ڕیز، ${reconciliation.skipped} دانە بەهۆی نەبوونی ناوەڕۆکی پشتڕاستکراو تێپەڕێنرا. DRY_RUN؛ بڵاوکردنەوەی ڕاستەقینە ناچالاکە.`
          : "ڕێکخستنەکان بە سەرکەوتوویی لە سێرڤەر پاشەکەوت کران.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "پاشەکەوتکردن سەرکەوتوو نەبوو."); }
    finally { setSaving(false); }
  };

  const openNew = (kind: PostKind = "news") => {
    const movie = kind === "promotion" ? catalogMovies.find(item => item.id && item.title && catalogCardImage(item)) : undefined;
    setEditing(null); setEditorError("");
    setEditor({ kind, title: movie?.title || "", caption: settings.captions[kind], localTime: localBaghdadTime(new Date(Date.now() + 60 * 60_000).toISOString()), platforms: Object.entries(settings.platforms).filter(([, enabled]) => enabled).map(([id]) => id as Platform), mediaType: "text", mediaUrl: "", rightsConfirmed: false, movieId: movie?.id || "" });
    setEditorOpen(true);
  };
  const openEdit = (job: SocialJob) => {
    setEditing(job); setEditorError("");
    setEditor({ kind: job.contentKind || "news", title: job.title || "", caption: job.caption, localTime: localBaghdadTime(job.scheduledAt), platforms: job.platforms, mediaType: "text", mediaUrl: "", rightsConfirmed: false, movieId: "" });
    setEditorOpen(true);
  };
  const creatingPromotion = !editing && editor.kind === "promotion";
  const selectedMovie = creatingPromotion ? catalogMovies.find(movie => movie.id === editor.movieId) : undefined;
  const selectedPoster = selectedMovie ? catalogCardImage(selectedMovie) : undefined;
  const confirmMediaRights = <label className="social23__check">
    <input type="checkbox" checked={editor.rightsConfirmed} onChange={event => setEditor(value => ({ ...value, rightsConfirmed: event.target.checked }))} required />
    <span>مافی بڵاوکردنەوەی ئەم میدیایەم هەیە</span>
  </label>;

  const submitPost = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusyId("editor"); setEditorError("");
    try {
      const selectedPlatforms = editing?.platforms ?? editor.platforms.filter(platform => platform !== "youtube" && settings.platforms[platform]);
      if (!selectedPlatforms.length) throw new Error("لانیکەم یەک پلاتفۆرمی چالاک دیاری بکە.");
      if (creatingPromotion && !selectedMovie) throw new Error("فیلمێک لە کاڵۆگی ڕاستەقینەی CinemaChat هەڵبژێرە.");
      if (creatingPromotion && !selectedPoster) throw new Error("وێنەی سەرەکیی ئەم فیلمە بەردەست نییە.");
      if (creatingPromotion && !editor.rightsConfirmed) throw new Error("مافی بڵاوکردنەوەی وێنەکە پشتڕاست بکەرەوە.");
      const attachingCustomMedia = !editing && !creatingPromotion && editor.mediaType !== "text";
      if (attachingCustomMedia && (!editor.mediaUrl.trim() || !editor.rightsConfirmed)) throw new Error("بەستەری HTTPS و پشتڕاستکردنەوەی مافی بڵاوکردنەوە پێویستە.");
      const body: Record<string, unknown> = {
        contentKind: editor.kind,
        platforms: selectedPlatforms,
        title: selectedMovie ? selectedMovie.title : editor.title.trim(),
        caption: editor.caption.trim(),
        scheduledAt: baghdadIso(editor.localTime),
        ...(selectedMovie ? { catalogTitleId: selectedMovie.id, expectedCatalogImageUrl: selectedPoster, confirmCatalogImageRights: true } : {}),
        ...(attachingCustomMedia ? { media: { type: editor.mediaType, url: editor.mediaUrl.trim(), rightsConfirmed: true } } : {}),
      };
      if (editing) {
        await messageFrom(await request(`${API_ROOT}/queue/${encodeURIComponent(editing.id)}`, { method: "PATCH", body: JSON.stringify(body) }), "پۆستی ڕیزکراو دەستکاری نەکرا.");
      } else {
        await messageFrom(await request(`${API_ROOT}/queue`, { method: "POST", body: JSON.stringify(body) }), "پۆستەکە نەخراوەتە ڕیز.");
      }
      setEditorOpen(false); setNotice("بابەتەکە بە شێوەی پۆستی ڕیزکراو تۆمار کرا؛ لێرەوە بڵاوناکرێتەوە.");
      await refresh(true);
    } catch (caught) { setEditorError(caught instanceof Error ? caught.message : "پاشەکەوتکردن سەرکەوتوو نەبوو."); }
    finally { setBusyId(""); }
  };
  const approveJob = async (job: SocialJob) => {
    const confirmCatalogImageRights = job.contentKind === "promotion" && job.media?.type === "image" && !job.media.rightsConfirmed;
    const scheduled = localBaghdadTime(job.scheduledAt);
    const mode = readiness?.livePublishingEnabled ? "بڵاوکردنەوە" : "تاقیکردنەوە (DRY_RUN)";
    const rights = confirmCatalogImageRights ? "\nبە پەسەندکردن، مافی بڵاوکردنەوەی وێنەی ئەم فیلمە پشتڕاست دەکەیتەوە." : "";
    if (!window.confirm(`ئەم پۆستە بۆ ${mode} لە ${scheduled.replace("T", " ")} بە کاتی بەغدا پەسەند دەکەیت؟${rights}`)) return;
    setBusyId(job.id); setError("");
    try {
      await messageFrom(await request(`${API_ROOT}/queue/${encodeURIComponent(job.id)}/approve`, {
        method: "POST",
        ...(confirmCatalogImageRights ? { body: JSON.stringify({ confirmCatalogImageRights: true }) } : {}),
      }), "پەسەندکردنی پۆست سەرکەوتوو نەبوو.");
      await refresh(true);
      const hour = scheduled.slice(11);
      const { startTime, endTime, paused } = settings.schedule;
      const withinWindow = startTime < endTime
        ? hour >= startTime && hour < endTime
        : hour >= startTime || hour < endTime;
      const status = paused ? "خشتە وەستێنراوە."
        : !readiness?.schedulerEnabled ? "بەڕێوەبەری خشتە لە سێرڤەر ناچالاکە."
        : !withinWindow ? "ئەم کاتە لە دەرەوەی کاتی کاری خشتەیە."
        : `سیستەم لە کاتی دیاریکراودا دەست بە ${mode} دەکات.`;
      setNotice(`پۆستەکە بۆ ${scheduled.replace("T", " ")} بە کاتی بەغدا پەسەند کرا. ${status}`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "پەسەندکردن سەرکەوتوو نەبوو."); }
    finally { setBusyId(""); }
  };
  const cancelJob = async (job: SocialJob) => {
    if (!window.confirm("پۆستە ڕیزکراوەکە هەڵبوەشێنمەوە؟")) return;
    setBusyId(job.id); setError("");
    try {
      await messageFrom(await request(`${API_ROOT}/queue/${encodeURIComponent(job.id)}`, { method: "DELETE" }), "پۆستەکە هەڵوەشێنرایەوە.");
      await refresh(true); setNotice("پۆستی ڕیزکراو هەڵوەشێندرایەوە.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "هەڵوەشاندنەوە سەرکەوتوو نەبوو."); }
    finally { setBusyId(""); }
  };

  const preparedToday = (today?.jobs ?? [])
    .filter(job => ["queued", "retrying", "processing"].includes(job.status))
    .sort((first, second) => Date.parse(first.scheduledAt) - Date.parse(second.scheduledAt));
  const nextPreparedPost = preparedToday[0];

  return (
    <main className="social23" dir="rtl" aria-labelledby="social23-title">
      <header className="social23__header">
        <div><p className="social23__eyebrow">CINEMACHAT · ADMIN 23</p><h1 id="social23-title">Social Publishing &amp; Automation</h1><p className="social23__intro">سۆشیال ئۆتۆماتیک — ڕێکخستن و بەڕێوەبردنی ڕیزی ناوەڕۆک؛ پەخشکردنی ڕاستەقینە ناچالاکە.</p></div>
        <div className="social23__mode" role="status"><ShieldCheck size={18} /><span><strong>{readiness?.mode || "DRY_RUN"}</strong><small>پەخشکردنی ڕاستەقینە ناچالاکە</small></span></div>
      </header>

      {error && <p className="social23__error" role="alert"><AlertTriangle size={16} />{error}</p>}
      <div className="social23__notice social23__prepared-summary">
        <div role="status">
          {notice && <p>{notice}</p>}
          <strong>پۆستە ئامادەکانی ئەمڕۆ</strong>
          {nextPreparedPost ? (
            <p>
              <bdi>{preparedToday.length.toLocaleString("ar-IQ")}{today?.truncated ? "+" : ""}</bdi> پۆست لە ڕیزدا ·
              {" "}<bdi>{nextPreparedPost.title || "پۆستی ئامادەکراو"}</bdi> ·
              {" "}<time dateTime={nextPreparedPost.scheduledAt} dir="ltr">{localBaghdadTime(nextPreparedPost.scheduledAt).slice(11)}</time> بە کاتی بەغدا ·
              {" "}{nextPreparedPost.approvalStatus === "approved" ? "پەسەندکراو" : "چاوەڕوانی پەسەندکردن"}
            </p>
          ) : (
            <p>{todayLoading ? "پۆستەکان بار دەکرێن…" : today ? "هیچ پۆستێکی ئامادە لە ڕیزدا نییە." : "دۆخی پۆستەکان نەخوێندراوەتەوە."}</p>
          )}
        </div>
        {nextPreparedPost && (
          <button type="button" className="social23__button social23__button--outline"
            onClick={() => showTodayPreview(nextPreparedPost.id)}>
            <Eye size={14} /> پێشبینینی پۆست
          </button>
        )}
        <button type="button" className="social23__button social23__button--outline"
          onClick={() => void refreshToday()} disabled={todayLoading}>
          <RefreshCw size={14} /> نوێکردنەوە
        </button>
      </div>

      <section className="social23__grid social23__channels" aria-label="دۆخی پلاتفۆرمەکان">
        {CHANNELS.map(({ id, name, Icon }) => {
          const connection = socialConnections?.platforms?.[id];
          const connected = Boolean(connection?.account && !connection.account.needsReconnect);
          return <article className="social23__panel social23__channel" key={id}>
            <div className="social23__channel-icon"><Icon size={21} /></div>
            <div className="social23__channel-copy"><h2>{name}</h2><p><span className={`social23__status-dot ${connected ? "is-configured" : ""}`} />{id === "youtube" ? "بەپێی بڕیاری خاوەن، ئێستا ناچالاکە" : connected ? `پەیوەست: ${connection?.account?.name}` : connection?.available ? "هەژمارێک پەیوەست نییە" : "ڕێکخستنی سێرڤەر پێویستە"}</p></div>
            <label className="social23__check social23__platform-switch"><input type="checkbox" checked={id === "youtube" ? false : settings.platforms[id]} disabled={id === "youtube"} onChange={event => setSettings(value => ({ ...value, platforms: { ...value.platforms, [id]: event.target.checked } }))} /><span>{id === "youtube" ? "ناچالاک" : "چالاک بۆ ڕیز"}</span></label>
            <div className="social23__connection-actions">
              {(id === "facebook" || id === "instagram") ? <>
                {connection?.flow?.phase === "choose" ? <div className="social23__connection-choices"><strong>هەژمار هەڵبژێرە</strong>{connection.flow.choices?.map(choice => <button key={choice.id} type="button" className="social23__button social23__button--outline" onClick={() => void selectOAuthAccount(id, connection.flow!.id, choice.id)} disabled={busyId === `${id}-select`}>{choice.name}</button>)}</div>
                  : <button className="social23__button social23__button--outline" type="button" onClick={() => void connectOAuthPlatform(id)} disabled={!socialConnections?.canManage || !connection?.available || busyId === `${id}-connect`}>{connected ? "بەستنی هەژمارێکی تر" : `پەیوەستکردنی ${name}`}</button>}
                {connected && <><button className="social23__button social23__button--outline" type="button" onClick={() => void verifyConnection(id)} disabled={busyId === `${id}-verify`}><RefreshCw size={14} />پشکنینەوە</button><button className="social23__button social23__button--outline" type="button" onClick={() => void disconnectConnection(id)} disabled={busyId === `${id}-disconnect`}><Trash2 size={14} />لابردنی تۆکنی ناوخۆ</button></>}
                {connection?.flow?.phase === "denied" && <small>OAuth تەواو نەبوو: {connection.flow.errorCode || "هەڵە"}</small>}
              </> : id === "telegram" ? connected ? <><strong>{connection?.account?.name}</strong><button className="social23__button social23__button--outline" type="button" onClick={() => void verifyConnection("telegram")} disabled={busyId === "telegram-verify"}><RefreshCw size={14} />پشکنینەوە</button><button className="social23__button social23__button--outline" type="button" onClick={() => void disconnectConnection("telegram")} disabled={busyId === "telegram-disconnect"}><Trash2 size={14} />لابردنی تۆکنی ناوخۆ</button></> : <form className="social23__telegram-form" onSubmit={event => void connectTelegram(event)}><label>تۆکنی Bot<input type="password" autoComplete="new-password" value={telegramBotToken} onChange={event => setTelegramBotToken(event.target.value)} maxLength={160} required /></label><label>Channel username / ID<input dir="ltr" value={telegramChannel} onChange={event => setTelegramChannel(event.target.value)} maxLength={80} placeholder="@channelname" required /></label><button className="social23__button social23__button--outline" type="submit" disabled={!socialConnections?.canManage || !connection?.available || busyId === "telegram-connect" || !socialConnections?.storageReady}>پشکنین و پەیوەستکردن</button></form> : <span className="social23__unavailable">YouTube ئێستا لە ناوەڕۆک و OAuth ـدا ناچالاکە.</span>}
              <span className="social23__unavailable">{connected ? "تۆکنی پەیوەندی لە سێرڤەر شفرە کراوە؛ ئەمە پۆستکردن چالاک ناکات." : connection?.available ? "OAuth / API ئامادەیە؛ پۆستکردن تەنها DRY_RUN ـە." : id === "youtube" ? "بەپێی بڕیاری خاوەن ناچالاکە." : "ڕێکخستنی پارێزراوی سێرڤەر پێویستە."}</span>
            </div>
          </article>;
        })}
      </section>

      <section className="social23__panel social23__limits" aria-labelledby="social23-limits-title">
        <h2 id="social23-limits-title">سنووری بڵاوکردنەوە</h2>
        <div className="social23__limit-grid">
          <article>
            <h3>Instagram</h3>
            <div aria-live="polite">
              {visibleInstagramQuota ? <>
                <p><strong>{visibleInstagramQuota.remaining} پۆست ماوە</strong> · {visibleInstagramQuota.used} لە {visibleInstagramQuota.total} بەکار هاتووە</p>
                <progress aria-label="سنووری پۆستی بەکارهاتووی Instagram" value={Math.min(visibleInstagramQuota.used, visibleInstagramQuota.total)} max={visibleInstagramQuota.total} />
                <small>{visibleInstagramQuota.windowSeconds / 3600} کاتژمێر · دوا پشکنین {localBaghdadTime(visibleInstagramQuota.checkedAt).replace("T", " ")}</small>
              </> : <p>{quotaError ? "سنوورەکە لە Meta بەردەست نەبوو." : "سنووری هەژمارەکە هێشتا نەخوێندراوەتەوە."}</p>}
            </div>
            <button className="social23__button social23__button--outline" type="button" disabled={!canReadQuota || loadingQuota} onClick={() => void refreshInstagramQuota()}>
              <RefreshCw size={14} />{loadingQuota ? "پشکنین…" : "نوێکردنەوەی سنوور"}
            </button>
            <small>API · وێنەی JPEG تا ٨ MB · ڕیڵی ٣ چرکە تا ١٥ دەقیقە، تا ٣٠٠ MB</small>
          </article>
          <article>
            <h3>Facebook Page</h3>
            <p>ژمارەی پۆستی ماوە بەردەست نییە. Meta سنووری داواکارییەکانی API هەیە.</p>
          </article>
          <article>
            <h3>Telegram</h3>
            <p>ژمارەی پۆستی ماوە بەردەست نییە. بۆ ناردن بە بەستەر، سنوور بۆ هەر فایلێکە.</p>
            <small>وێنە تا ٥ MB · ڤیدیۆ تا ٢٠ MB</small>
          </article>
        </div>
      </section>

      <section className="social23__panel social23__youtube-oauth" aria-labelledby="social23-youtube-title">
        <div className="social23__section-heading"><div><span className="social23__section-icon"><Youtube size={18} /></span><div><h2 id="social23-youtube-title">YouTube بۆ ئێستا ناچالاکە</h2><p>بەپێی بڕیاری خاوەن، OAuth، verification و publishing لەم قۆناغەدا کار ناکەن؛ دواتر بە جیا ڕێکدەخرێتەوە.</p></div></div><span className="social23__preview-tag">DISABLED</span></div>
      </section>

      <section className="social23__panel social23__daily-status" aria-live="polite">
        <div className="social23__section-heading"><div><span className="social23__section-icon"><CalendarClock size={18} /></span><div><h2>ئەنجامی ئۆتۆماتیکی ئەم ڕۆژە</h2><p>{dailyRun?.dayKey || "هێشتا هیچ خشتەیەک نەکراوە"} · Asia/Baghdad · {readiness?.mode || "DRY_RUN"}</p></div></div><span className={`social23__preview-tag social23__run-status--${dailyRun?.status || "idle"}`}>{dailyRun?.status || "چاوەڕوان"}</span></div>
        <div className="social23__daily-counts">{(Object.keys(KIND_LABEL) as PostKind[]).map(kind => <span key={kind}>{KIND_LABEL[kind]}: {dailyRun?.created[kind] || 0}/{settings.dailyCounts[kind]} · نەکرا: {dailyRun?.skipped[kind] || 0}</span>)}</div>
        <div className="social23__provider-note"><span>هەواڵی فەرمی: {providersReady.officialNews ? "بەردەست" : "provider نییە"}</span><span>تریلەری مۆڵەتپێدراو: {providersReady.licensedTrailers ? "بەردەست" : "پێڕستی مۆڵەتپێدراو نییە"}</span><span>کاڵۆگی CinemaChat: {providersReady.cinemaChatCatalog ? "بەردەست" : "بەردەست نییە"}</span></div>
        {dailyRun?.errors.length ? <p className="social23__error">هەڵەی worker: {dailyRun.errors.join("، ")}</p> : null}
      </section>

      <section className="social23__panel social23__today" aria-labelledby="social23-today-title" aria-busy={todayLoading}>
        <div className="social23__section-heading">
          <div><span className="social23__section-icon"><Eye size={18} /></span><div><h2 id="social23-today-title">پۆستە ئامادەکانی ئەمڕۆ</h2><p>{today && <><bdi>{today.dayKey}</bdi> · </>}کاتی بەغدا · <bdi>{readiness?.mode || "DRY_RUN"}</bdi></p></div></div>
          <button type="button" className="social23__button social23__button--outline" onClick={() => void refreshToday()} disabled={todayLoading}><RefreshCw size={14} /> نوێکردنەوە</button>
        </div>
        {today?.jobs.length ? <>
          <ul className="social23__today-list">
            {today.jobs.map(job => <li key={job.id}>
              <button id={`social23-preview-${job.id}`} type="button" aria-expanded={job.id === previewId} onClick={() => setPreviewId(job.id === previewId ? null : job.id)}>
                <time dateTime={job.scheduledAt} dir="ltr">{localBaghdadTime(job.scheduledAt).slice(11)}</time>
                <span><strong dir="auto">{job.title || (job.contentKind ? KIND_LABEL[job.contentKind] : "پۆستی ئامادەکراو")}</strong><small>{JOB_LABEL[job.status] || job.status}</small></span>
                <Eye size={16} aria-hidden="true" />
              </button>
              {job.id === previewId && <PreparedPostPreview job={job} request={request}
                onClose={() => closeTodayPreview(job.id)} onApprove={() => void approveJob(job)} approving={busyId === job.id} />}
            </li>)}
          </ul>
          {today.truncated && <p className="social23__today-note">یەکەم ١٠٠ پۆستی ئەمڕۆ پیشان دەدرێن.</p>}
        </> : <p className="social23__today-note" role="status">{todayLoading ? "پۆستەکانی ئەمڕۆ بار دەکرێن…" : today ? "هێشتا هیچ پۆستێکی ئامادەکراو بۆ ئەمڕۆ لە ڕیزدا نییە." : "پۆستەکانی ئەمڕۆ نەخوێندرانەوە. دووبارە نوێی بکەرەوە."}</p>}
      </section>

      <section className="social23__panel social23__weekly" aria-label="تەقویمی هەفتانە">
        <div className="social23__section-heading"><div><span className="social23__section-icon"><CalendarClock size={18} /></span><div><h2>تەقویمی ناوەڕۆکی هەفتانە</h2><p>ڕۆژ، بابەت، ژمارە، پلاتفۆرم و کات بە Asia/Baghdad پاشەکەوت دەکرێن.</p></div></div><span className="social23__preview-tag">تەنها DRY_RUN</span></div>
        <div className="social23__weekly-targets">
          {(["reels", "feed", "stories"] as const).map(format => <div className="social23__weekly-target" key={format}><strong>{FORMAT_LABEL[format]} ـی ڕۆژانە</strong><label>کەمترین<input type="number" min={0} max={20} value={settings.weeklyCalendar.dailyTargets[format].min} onChange={event => setSettings(value => ({ ...value, weeklyCalendar: { ...value.weeklyCalendar, dailyTargets: { ...value.weeklyCalendar.dailyTargets, [format]: { ...value.weeklyCalendar.dailyTargets[format], min: Math.min(Number(event.target.value) || 0, value.weeklyCalendar.dailyTargets[format].max) } } } }))} /></label><label>زۆرترین<input type="number" min={0} max={20} value={settings.weeklyCalendar.dailyTargets[format].max} onChange={event => setSettings(value => ({ ...value, weeklyCalendar: { ...value.weeklyCalendar, dailyTargets: { ...value.weeklyCalendar.dailyTargets, [format]: { ...value.weeklyCalendar.dailyTargets[format], max: Math.max(Number(event.target.value) || 0, value.weeklyCalendar.dailyTargets[format].min) } } } }))} /></label></div>)}
          <div className="social23__weekly-target"><strong>کارتی CinemaChat لە ژمارەی Feed ـدایە</strong><label>ژمارەی ڕۆژانە<input type="number" min={0} max={20} value={settings.weeklyCalendar.dailyTargets.cinemaChatCards} onChange={event => setSettings(value => ({ ...value, weeklyCalendar: { ...value.weeklyCalendar, dailyTargets: { ...value.weeklyCalendar.dailyTargets, cinemaChatCards: Math.max(0, Math.min(20, Number(event.target.value) || 0)) } } }))} /></label></div>
        </div>
        <div className="social23__week-grid">
          {WEEKDAYS.map(([weekday, label]) => {
            const config = settings.weeklyCalendar.days[weekday];
            return <article className="social23__week-day" key={weekday}>
              <header><strong>{label}</strong><label className="social23__check"><input type="checkbox" checked={config.enabled} onChange={event => setSettings(value => ({ ...value, weeklyCalendar: { ...value.weeklyCalendar, days: { ...value.weeklyCalendar.days, [weekday]: { ...value.weeklyCalendar.days[weekday], enabled: event.target.checked } } } }))} /><span>چالاک</span></label></header>
              {config.slots.map(slot => {
                const preparedPosts = today?.jobs.filter(job => job.automation?.weekday === weekday && job.automation.slotId === slot.id) ?? [];
                return <div className="social23__week-slot" key={slot.id}>
                <label>بابەت<input maxLength={100} value={slot.category} onChange={event => updateWeeklySlot(weekday, slot.id, item => ({ ...item, category: event.target.value }))} /></label>
                <div className="social23__week-row"><label>فۆرمات<select value={slot.format} onChange={event => updateWeeklySlot(weekday, slot.id, item => ({ ...item, format: event.target.value as typeof item.format }))}>{Object.entries(FORMAT_LABEL).map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label><label>ژمارە<input type="number" min={0} max={8} value={slot.count} onChange={event => { const count = Math.max(0, Math.min(8, Number(event.target.value) || 0)); updateWeeklySlot(weekday, slot.id, item => ({ ...item, count, times: Array.from({ length: count }, (_, index) => item.times[index] || "18:00") })); }} /></label></div>
                <label>کاتەکان بە کۆما جیا بکەرەوە<input dir="ltr" placeholder="13:00, 19:00" value={slot.times.join(", ")} onChange={event => { const times = event.target.value.split(",").map(value => value.trim()).filter(Boolean).slice(0, 8); updateWeeklySlot(weekday, slot.id, item => ({ ...item, count: times.length, times })); }} /></label>
                <label>پلاتفۆرمەکان</label><div className="social23__week-platforms">{CHANNELS.map(({ id, name }) => <label className="social23__check" key={id}><input type="checkbox" checked={id !== "youtube" && slot.platforms.includes(id)} disabled={id === "youtube"} onChange={event => updateWeeklySlot(weekday, slot.id, item => ({ ...item, platforms: event.target.checked ? [...new Set([...item.platforms, id])] : item.platforms.filter(platform => platform !== id) }))} /><span>{name}{id === "youtube" ? " · ناچالاک" : ""}</span></label>)}</div>
                {slot.format === "stories" && <label className="social23__check"><input type="checkbox" checked={slot.interactive} onChange={event => updateWeeklySlot(weekday, slot.id, item => ({ ...item, interactive: event.target.checked }))} /><span>ناوەڕۆکی کارلێک‌هەڵگر (وەک Poll)</span></label>}
                <div className="social23__week-slot-actions">
                  {preparedPosts.length > 0 && <button type="button" className="social23__button social23__button--outline" onClick={() => showTodayPreview(preparedPosts[0].id)}><Eye size={14} /> پێشبینینی ئەمڕۆ ({preparedPosts.length.toLocaleString("ar-IQ")})</button>}
                  <button type="button" className="social23__week-remove" onClick={() => setSettings(value => ({ ...value, weeklyCalendar: { ...value.weeklyCalendar, days: { ...value.weeklyCalendar.days, [weekday]: { ...value.weeklyCalendar.days[weekday], slots: value.weeklyCalendar.days[weekday].slots.filter(item => item.id !== slot.id) } } } }))}>لابردنی ئەم پلانه</button>
                </div>
              </div>})}
              <button type="button" className="social23__button social23__button--outline" onClick={() => addWeeklySlot(weekday)} disabled={config.slots.length >= 8}><Plus size={14} /> زیادکردنی پلانی ئەم ڕۆژە</button>
            </article>;
          })}
        </div>
        <p className="social23__safety-note"><AlertTriangle size={17} /><span>شێوازە فەرمییەکان هەموویان لەلایەن adapter ـی ئێمەوە جێبەجێ نەکراون: ئێستا Instagram تەنها Feed/Reels، Facebook Page تەنها Feed، Telegram تەنها نامەی Feed، و YouTube تەنها upload ـی ڤیدیۆییە. Story، Pollی کارلێک‌هەڵگر و Carousel تا adapter و مۆڵەتی پێویستیان ئامادە نەبێت queue ناکرێن. هەر ناوەڕۆکێک بێ سەرچاوەی پشتڕاستکراو یان مافی میدیا skip دەکرێت؛ گۆڕانکارییەکان بە پاشەکەوتی گشتی لە Firestore دەنووسرێن.</span></p>
      </section>

      <div className="social23__grid social23__settings-row">
        <section className="social23__panel social23__settings">
          <div className="social23__section-heading"><div><span className="social23__section-icon"><Film size={18} /></span><div><h2>پلانی ناوەڕۆکی ڕۆژانە</h2><p>ڕێکخستنەکان لە Firestore پاشەکەوت دەکرێن.</p></div></div><span className="social23__total">{dailyTotal} بابەت / ڕۆژ</span></div>
          <div className="social23__count-list">{(Object.keys(KIND_LABEL) as PostKind[]).map(kind => <label className="social23__count-row" key={kind}><span>{KIND_LABEL[kind]}</span><input type="number" min={0} max={20} value={settings.dailyCounts[kind]} aria-label={`ژمارەی ڕۆژانە: ${KIND_LABEL[kind]}`} onChange={event => setSettings(value => ({ ...value, dailyCounts: { ...value.dailyCounts, [kind]: Math.max(0, Math.min(20, Number(event.target.value) || 0)) } }))} /></label>)}</div>
          <fieldset className="social23__topics"><legend>جۆری بازاڕ</legend>{([ ["foreign", "بیانی"], ["korean", "کۆری"], ["chinese", "چینی"] ] as const).map(([key, label]) => <label key={key} className="social23__check"><input type="checkbox" checked={settings.topics.regions.includes(key)} onChange={event => setSettings(value => ({ ...value, topics: { ...value.topics, regions: event.target.checked ? [...value.topics.regions, key] : value.topics.regions.filter(item => item !== key) } }))} /><span>{label}</span></label>)}</fieldset>
          <div className="social23__caption-settings"><h3>قاڵبی دەقی کوردی</h3>{(Object.keys(KIND_LABEL) as PostKind[]).map(kind => <label key={kind}>{KIND_LABEL[kind]}<textarea rows={2} maxLength={500} value={settings.captions[kind]} onChange={event => setSettings(value => ({ ...value, captions: { ...value.captions, [kind]: event.target.value } }))} placeholder="قاڵبی دەقی پۆست…" /></label>)}</div>
          <label className="social23__timezone">شێوازی وێنە/هەویت<select value={settings.design.template} onChange={event => setSettings(value => ({ ...value, design: { ...value.design, template: event.target.value as Settings["design"]["template"] } }))}><option value="cinemachat-cinematic">CinemaChat · سینەماتیکی</option><option value="cinemachat-minimal">CinemaChat · سادە</option></select></label>
          <label className="social23__check social23__brand-check"><input type="checkbox" checked={settings.design.includeBranding} onChange={event => setSettings(value => ({ ...value, design: { ...value.design, includeBranding: event.target.checked } }))} /><span>نیشانی CinemaChat لە دیزاینەکەدا هەبێت</span></label>
          <button className="social23__button social23__button--gold" type="button" disabled={saving || loading} onClick={() => void saveSettings()}>{saving ? <Loader2 className="social23__spin" size={16} /> : <Check size={16} />}پاشەکەوتی ڕێکخستنەکان</button>
        </section>

        <section className="social23__panel social23__controls">
          <div className="social23__section-heading"><div><span className="social23__section-icon"><CalendarClock size={18} /></span><div><h2>خشتە و وەستان</h2><p>ناوچەی کاتی Asia/Baghdad</p></div></div></div>
          <div className="social23__pause-card"><div className={`social23__pause-indicator ${settings.schedule.paused ? "is-paused" : "is-preview"}`} /><div><strong>{settings.schedule.paused ? "خشتە وەستاوە" : "خشتە چالاکە"}</strong><small>هێڵی خشتە تا چالاککردنی worker ـی سێرڤەر پەخش ناکات.</small></div><button className="social23__button social23__button--outline" type="button" onClick={() => setSettings(value => ({ ...value, schedule: { ...value.schedule, paused: !value.schedule.paused } }))}>{settings.schedule.paused ? <CirclePlay size={17} /> : <CirclePause size={17} />}{settings.schedule.paused ? "خشتە چالاک بکە" : "خشتە بوەستێنە"}</button></div>
          <div className="social23__safety-note"><AlertTriangle size={17} /><span>{readiness?.schedulerEnabled ? "Worker ـی خشتە لە سێرڤەر چالاکە." : "Worker ـی خشتە لە سێرڤەر ناچالاکە."} پەخشکردنی ڕاستەقینە لەم build ـەدا ناچالاکە.</span></div>
          <div className="social23__schedule-inputs"><label>کاتی دەستپێک<input type="time" value={settings.schedule.startTime} onChange={event => setSettings(value => ({ ...value, schedule: { ...value.schedule, startTime: event.target.value } }))} /></label><label>کۆتایی خشتە<input type="time" value={settings.schedule.endTime} onChange={event => setSettings(value => ({ ...value, schedule: { ...value.schedule, endTime: event.target.value } }))} /></label></div>
          <div className="social23__provider-note"><strong>سەرچاوەی هەواڵ</strong><span>بۆ هەواڵی خۆکار لە تەقویمی هەفتانە، بابەتی هەواڵ و فۆرماتی Feed هەڵبژێرە. تەنها Facebook Page و Telegram وەک ئامانج هەڵبژێرە.</span></div>
          <button className="social23__button social23__button--outline" type="button" onClick={() => void refresh()} disabled={loading}><RefreshCw size={16} /> نوێکردنەوەی دۆخ</button>
        </section>
      </div>

      <section className="social23__panel social23__queue">
        <div className="social23__section-heading social23__queue-heading"><div><span className="social23__section-icon"><ListVideo size={18} /></span><div><h2>ڕیزی پۆستەکان</h2><p>پۆست تەنها خراوەتە ڕیز؛ هیچ publish/worker ـێک لێرەوە دەست پێناکات.</p></div></div><div className="social23__queue-actions"><button className="social23__button social23__button--outline" type="button" onClick={() => openNew("news")}><Plus size={16} />هەواڵ</button><button className="social23__button social23__button--outline" type="button" onClick={() => openNew("trailer")}><Plus size={16} />ترەیلەر</button><button className="social23__button social23__button--gold" type="button" onClick={() => openNew("promotion")}><Plus size={16} />ناسـاندنی کاڵۆگ</button></div></div>
        {loading ? <div className="social23__empty"><Loader2 className="social23__spin" size={20} />بارکردنی ڕیز…</div> : queued.length ? <div className="social23__queue-list">{queued.map(job =>
          <article className="social23__queue-item" key={job.id}>
            <time>{localBaghdadTime(job.scheduledAt).slice(11) || "--:--"}</time>
            <div className="social23__queue-main">
              <span className={`social23__kind social23__kind--${job.contentKind || "news"}`}>{KIND_LABEL[job.contentKind || "news"]}</span>
              <h3>{job.title || "بێ ناونیشان"}</h3>
              <p>{job.caption}</p>
              {job.media?.catalogImageUrl && <div className="social23__catalog-cover social23__catalog-cover--compact">
                <img src={job.media.catalogImageUrl} alt="وێنەی سەرەکیی فیلم" loading="lazy" referrerPolicy="no-referrer" />
                {!job.media.rightsConfirmed && <small>مافی بڵاوکردنەوە لە کاتی پەسەندکردن پشتڕاست بکەرەوە.</small>}
              </div>}
              <small>{job.platforms.join(" · ")} · {job.status} · {job.approvalStatus === "approved" ? "پەسەندکراو" : "چاوەڕوانی پەسەندکردنی دەستی"} · Asia/Baghdad</small>
            </div>
            <span className="social23__preview-tag">{readiness?.mode || "DRY_RUN"}</span>
            <div className="social23__item-actions">
              {job.approvalStatus !== "approved" && <button className="social23__approve-button" type="button" aria-label={`پەسەندکردنی ${job.title || "پۆست"}`} onClick={() => void approveJob(job)} disabled={busyId === job.id}><Check size={14} />پەسەندکردن</button>}
              <button type="button" aria-label={`دەستکاری ${job.title || "پۆست"}`} onClick={() => openEdit(job)}><Pencil size={16} /></button>
              <button type="button" aria-label={`هەڵوەشاندنەوەی ${job.title || "پۆست"}`} onClick={() => void cancelJob(job)} disabled={busyId === job.id}><Trash2 size={16} /></button>
            </div>
          </article>
        )}</div> : <div className="social23__empty">هیچ پۆستێک لە ڕیزدا نییە.</div>}
      </section>

      <section className="social23__grid social23__bottom-row"><article className="social23__panel social23__history"><div className="social23__section-heading"><div><span className="social23__section-icon"><Clock3 size={18} /></span><div><h2>مێژوو و دۆخی گەیاندن</h2><p>تەنها ئەو دۆخانەی backend تۆماری کردوونی.</p></div></div></div>{history.length ? <div className="social23__history-list">{history.map(job => <div key={job.id}><strong>{job.title || job.id.slice(0, 10)}</strong><span>{job.status} · {new Date(job.createdAt).toLocaleString("ckb-IQ")}</span>{Object.entries(job.platformStatus || {}).map(([platform, value]) => <small key={platform}>{platform}: {value?.status || "-"}{value?.errorCode ? ` · ${value.errorCode}` : ""}</small>)}</div>)}</div> : <div className="social23__empty social23__empty--small">مێژووی گەیاندن هێشتا بەتاڵە.</div>}</article><article className="social23__panel social23__history"><div className="social23__section-heading"><div><span className="social23__section-icon"><AlertTriangle size={18} /></span><div><h2>سەرچاوە و مافەکان</h2><p>پێویستە پێش ناردنی ناوەڕۆک دڵنیابکرێتەوە.</p></div></div></div><div className="social23__empty social23__empty--small">هەواڵی تەقویمی هەفتانە لە هەواڵەکانی ماڵپەڕ وەردەگیرێت. ئەگەر پوختەی کوردی و سەرچاوەی پشتڕاستکراو نەبێت، هەواڵەکە تێدەپەڕێنرێت. ڤیدیۆ و وێنە دەبێت بە مافی بڵاوکردنەوە بن.</div></article></section>

      {editorOpen && <div className="social23__modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setEditorOpen(false); }}><form className="social23__editor" dir="rtl" onSubmit={submitPost} aria-labelledby="social23-editor-title"><div className="social23__section-heading"><div><span className="social23__section-icon"><Pencil size={18} /></span><div><h2 id="social23-editor-title">{editing ? "دەستکاری پۆستی ڕیزکراو" : "پۆستی نوێ زیاد بکە"}</h2><p>کاتی Asia/Baghdad · پەخشکردن ناچالاکە.</p></div></div><button type="button" className="social23__close" onClick={() => setEditorOpen(false)} aria-label="داخستن">×</button></div>
        <label>جۆری ناوەڕۆک<select value={editor.kind} disabled={Boolean(editing)} onChange={event => setEditor(value => ({ ...value, kind: event.target.value as PostKind, rightsConfirmed: false }))}>{Object.entries(KIND_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {creatingPromotion ? <label>فیلم/زنجیرەی بەردەست لە کاڵۆگ
          <select value={editor.movieId} onChange={event => setEditor(value => ({ ...value, movieId: event.target.value, rightsConfirmed: false }))} required>
            <option value="">هەڵبژێرە…</option>
            {catalogMovies.filter(movie => movie.id && movie.title).map(movie => <option key={movie.id} value={movie.id}>{movie.title}{movie.year ? ` (${movie.year})` : ""}</option>)}
          </select>
        </label> : <label>ناونیشان<input value={editor.title} onChange={event => setEditor(value => ({ ...value, title: event.target.value }))} maxLength={200} required /></label>}
        {creatingPromotion && (selectedPoster ? <div className="social23__catalog-cover">
          <img src={selectedPoster} alt="" referrerPolicy="no-referrer" />
          <div><strong>وێنەی سەرەکیی کارتی فیلم</strong>{confirmMediaRights}</div>
        </div> : <p className="social23__safety-note">فیلمێک هەڵبژێرە کە وێنەی سەرەکیی گشتی و بەردەستی هەبێت.</p>)}
        <label>دەقی کوردی<textarea value={editor.caption} onChange={event => setEditor(value => ({ ...value, caption: event.target.value }))} maxLength={5000} rows={4} required /></label>
        {!editing && <label>پلاتفۆرمە چالاکەکان<div className="social23__editor-platforms">{CHANNELS.map(({ id, name }) => <label className="social23__check" key={id}><input type="checkbox" checked={id !== "youtube" && editor.platforms.includes(id)} disabled={id === "youtube" || !settings.platforms[id]} onChange={event => setEditor(value => ({ ...value, platforms: event.target.checked ? [...new Set([...value.platforms, id])] : value.platforms.filter(item => item !== id) }))} /><span>{name}{id === "youtube" || !settings.platforms[id] ? " · ناچالاک" : ""}</span></label>)}</div></label>}
        {!editing && !creatingPromotion && <>
          <label>میدیا<select value={editor.mediaType} onChange={event => setEditor(value => ({ ...value, mediaType: event.target.value as Editor["mediaType"], rightsConfirmed: false }))}>
            <option value="text">تەنها دەق</option><option value="image">وێنەی هاوبەشکراو</option><option value="video">ڤیدیۆی هاوبەشکراو</option>
          </select></label>
          {editor.mediaType !== "text" && <>
            <label>بەستەری میدیای HTTPS<input type="url" value={editor.mediaUrl} onChange={event => setEditor(value => ({ ...value, mediaUrl: event.target.value, rightsConfirmed: false }))} placeholder="https://…" required /></label>
            {confirmMediaRights}
          </>}
        </>}
        <label>کاتی پۆستکردن · Asia/Baghdad<input type="datetime-local" value={editor.localTime} onChange={event => setEditor(value => ({ ...value, localTime: event.target.value }))} required /></label>{editorError && <p className="social23__error" role="alert">{editorError}</p>}<div className="social23__editor-actions"><button className="social23__button social23__button--outline" type="button" onClick={() => setEditorOpen(false)}>پاشگەزبوونەوە</button><button className="social23__button social23__button--gold" type="submit" disabled={busyId === "editor" || !editor.localTime}>{busyId === "editor" ? <Loader2 className="social23__spin" size={16} /> : <Check size={16} />}{editing ? "پاشەکەوتی دەستکاری" : "خستنە ڕیزی پۆست"}</button></div>
      </form></div>}
    </main>
  );
}
