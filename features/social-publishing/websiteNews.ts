import type { HeroNewsItem } from "../../server/heroFeeds";
import { VERIFIED_OFFICIAL_NEWS_HOSTS } from "./dailyAutomation";
import { SOCIAL_WEEKDAYS } from "./settings";
import type { WeeklyContentProvider } from "./weeklyAutomation";

const MAX_NEWS_AGE_MS = 7 * 24 * 60 * 60_000;
const PLACEHOLDER_SUMMARY = "نوێترین هەواڵ و زانیاریی فیلم و دراما لە سەرچاوە فەرمییەکانەوە.";

export function createWebsiteNewsProvider(
  getEntertainmentNews: () => Promise<HeroNewsItem[]>,
  now = Date.now,
): WeeklyContentProvider {
  return async ({ slot, scheduledAt, itemIndex, platforms, weekday }) => {
    // RSS article images do not grant redistribution rights. This provider
    // supplies only text, to destinations that accept it as a feed post.
    if (slot.format !== "feed" || !/news|هەواڵ/i.test(slot.category) ||
        !platforms.length || platforms.some(platform => platform !== "facebook" && platform !== "telegram")) return null;
    const currentTime = now();
    const deliveryTime = Date.parse(scheduledAt);
    const entries = (await getEntertainmentNews()).flatMap(item => {
      const summary = item.descriptionKu?.trim();
      const published = Date.parse(item.publishedAt);
      if (!summary || summary.startsWith(PLACEHOLDER_SUMMARY) || !/[ڕڵۆێە]/.test(summary) ||
          !item.title.trim() || !Number.isFinite(published) || published > currentTime ||
          deliveryTime - published > MAX_NEWS_AGE_MS) return [];
      try {
        const url = new URL(item.link);
        if (url.protocol !== "https:" || url.username || url.password || url.port ||
            !VERIFIED_OFFICIAL_NEWS_HOSTS.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) return [];
        url.hash = "";
        url.search = "";
        return [{ item, summary, sourceUrl: url.href }];
      } catch { return []; }
    });
    const weekDay = SOCIAL_WEEKDAYS.indexOf(weekday);
    const unique = [...new Map(entries.map(entry => [entry.sourceUrl, entry])).values()];
    const entry = unique[(weekDay + itemIndex) % Math.max(1, unique.length)];
    if (!entry) return null;
    const { item, summary, sourceUrl } = entry;
    const title = (item.titleKu?.trim() || item.title.trim()).slice(0, 200);
    return {
      contentKind: "news",
      title,
      caption: `🎬 ${title}\n\n${summary.slice(0, 900)}\n\nسەرچاوە: ${sourceUrl}\nwww.cinamachat.com\n#سینەماچات #هەواڵی_فیلم`,
      description: sourceUrl,
      scheduledAt,
      platforms,
      media: { type: "text" },
      provenance: { source: "official-news", sourceUrl, verifiedAt: new Date(currentTime).toISOString() },
    };
  };
}
