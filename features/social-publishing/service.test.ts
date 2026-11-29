import assert from "node:assert/strict";
import test from "node:test";
import type { SocialPublicationJob, SocialPlatform, SocialAdapters } from "./types";
import { SocialPublishingInputError, SocialPublishingService } from "./service";
import type { SocialPublicationStore } from "./store";
import { SocialProviderError } from "./adapters";
import { DEFAULT_SOCIAL_AUTOMATION_SETTINGS } from "./settings";
import { WeeklySocialAutomationEngine } from "./weeklyAutomation";
import { createWebsiteNewsProvider } from "./websiteNews";
import { createEntertainmentNewsService, OFFICIAL_ENTERTAINMENT_FEEDS } from "../../server/heroFeeds";

test("a mocked Gemini translation flows from the website feed into a Section 23 draft", async (t) => {
  const now = () => Date.parse("2026-11-28T17:55:00Z");
  const source = OFFICIAL_ENTERTAINMENT_FEEDS[1];
  const link = "https://variety.com/2026/film/news/synthetic-test/";
  const summary = "ئەم پوختەیە تەنها بۆ تاقیکردنەوەی هەواڵی فیلمە.";
  let aiCalls = 0;
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "synthetic-section23-fixture";
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  const getNews = createEntertainmentNewsService({ now, request: async (input, init) => {
    const url = new URL(String(input));
    if (url.href === source.url) return new Response(`<rss><channel><item>
      <title>Synthetic movie news</title><link>${link}</link><pubDate>Sat, 28 Nov 2026 12:00:00 GMT</pubDate>
      <category>Movies</category><description>A synthetic film story.</description>
    </item></channel></rss>`, { headers: { "Content-Type": "application/rss+xml" } });
    if (url.host !== "generativelanguage.googleapis.com") return new Response(null, { status: 404 });
    aiCalls += 1;
    const payload = JSON.parse(String(init?.body));
    const prompt: string = payload.contents[0].parts[0].text;
    const items = JSON.parse(prompt.split("INPUT=")[1]) as Array<{ id: string }>;
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      items: items.map(({ id }) => ({ id, titleKu: "هەواڵی فیلمی تاقیکردنەوە", descriptionKu: summary })),
    }) }] } }] });
  } });
  const draft = await createWebsiteNewsProvider(getNews, now)({
    scheduleId: "2026-11-23", weekday: "saturday", itemIndex: 0,
    slot: { id: "news", category: "هەواڵی فیلم", format: "feed", count: 1, interactive: false, platforms: ["facebook"], times: ["21:00"] },
    scheduledAt: "2026-11-28T18:00:00.000Z", platforms: ["facebook"],
  });
  assert.equal(aiCalls, 1);
  assert.equal(draft?.provenance?.sourceUrl, link);
  assert.ok(draft?.caption.includes(summary));
  assert.equal(draft?.media?.type, "text");
});

test("website news is queued once, awaits approval, and survives weekly reconciliation at delivery time", async () => {
  let now = Date.parse("2026-11-28T17:55:00Z");
  const store = new MemoryStore();
  const send = async () => { assert.fail("DRY_RUN must not call social providers"); };
  const service = new SocialPublishingService({
    store, adapters: adapters({ facebook: send }), env: { SOCIAL_PUBLISHING_MODE: "DRY_RUN" }, now: () => now,
  });
  const settings = structuredClone(DEFAULT_SOCIAL_AUTOMATION_SETTINGS);
  settings.platforms.facebook = true;
  settings.weeklyCalendar.days.saturday.slots = [{
    id: "saturday-news", category: "هەواڵی فیلم و دراما", format: "feed",
    count: 1, times: ["21:00"], platforms: ["facebook"], interactive: false,
  }];
  const article = {
    id: "demo", title: "Synthetic film news", titleKu: "هەواڵی فیلمی تاقیکردنەوە",
    description: "Synthetic summary", descriptionKu: "ئەم پوختەیە تەنها بۆ تاقیکردنەوەی هەواڵی فیلمە.",
    link: "https://deadline.com/synthetic-film-news", source: "Deadline",
    publishedAt: "2026-11-28T12:00:00Z",
  };
  const provider = createWebsiteNewsProvider(async () => [
    { ...article, link: "https://untrusted.example/synthetic" },
    { ...article, descriptionKu: undefined },
    article,
  ], () => now);
  const engine = new WeeklySocialAutomationEngine({ publishing: service, provider, now: () => now });
  const first = await engine.reconcile(settings);
  assert.equal(first.created, 1);
  const job = await store.get(first.jobIds[0]);
  assert.equal(job?.provenance?.sourceUrl, article.link);
  assert.equal(job?.scheduledAt, "2026-11-28T18:00:00.000Z");
  assert.equal(job?.approvalStatus, "pending");
  assert.equal((await engine.reconcile(settings)).created, 0);
  await service.approveQueued(first.jobIds[0], "owner");
  now = Date.parse("2026-11-28T18:00:00Z");
  assert.equal((await engine.reconcile(settings)).cancelled, 0);
  assert.equal(await service.runOnce(), true);
  assert.equal((await store.get(first.jobIds[0]))?.status, "simulated");
  assert.equal((await engine.reconcile(settings)).created, 0);
});

class MemoryStore implements SocialPublicationStore {
  readonly jobs = new Map<string, SocialPublicationJob>();

  async enqueue(job: SocialPublicationJob) {
    const existing = this.jobs.get(job.id);
    if (existing) return { job: existing, duplicate: true };
    this.jobs.set(job.id, job);
    return { job, duplicate: false };
  }

  async claimDue(now: number): Promise<SocialPublicationJob | null> {
    const job = [...this.jobs.values()]
      .filter((entry) => entry.approvalStatus === "approved" && ["queued", "retrying"].includes(entry.status) && entry.dueAt <= now)
      .sort((a, b) => a.dueAt - b.dueAt)[0];
    if (!job) return null;
    const claimed = {
      ...job,
      status: "processing" as const,
      dueAt: now + 60_000,
      attempts: job.attempts + 1,
    };
    this.jobs.set(job.id, claimed);
    return claimed;
  }

  async get(id: string): Promise<SocialPublicationJob | null> {
    return this.jobs.get(id) || null;
  }

  async delete(id: string): Promise<boolean> {
    return this.jobs.delete(id);
  }

  async save(job: SocialPublicationJob): Promise<void> {
    this.jobs.set(job.id, job);
  }

  async list(limit: number): Promise<SocialPublicationJob[]> {
    return [...this.jobs.values()].slice(0, limit);
  }
}

function adapters(
  publish: Partial<Record<SocialPlatform, () => Promise<{ providerPostId?: string }>>> = {},
): SocialAdapters {
  const makeAdapter = (platform: SocialPlatform) => ({
    isConfigured: () => true,
    publish: publish[platform] || (async () => ({ providerPostId: `${platform}-post` })),
  });
  return {
    instagram: makeAdapter("instagram"),
    facebook: makeAdapter("facebook"),
    youtube: makeAdapter("youtube"),
    telegram: makeAdapter("telegram"),
  };
}

const publication = {
  platforms: ["telegram", "facebook"] as SocialPlatform[],
  caption: "تاقیکردنەوە",
  scheduledAt: new Date(1_000).toISOString(),
};

test("queue deduplicates identical posts and DRY_RUN never calls provider adapters", async () => {
  const store = new MemoryStore();
  let adapterCalls = 0;
  const platformAdapters = adapters({
    telegram: async () => {
      adapterCalls += 1;
      return {};
    },
    facebook: async () => {
      adapterCalls += 1;
      return {};
    },
  });
  const service = new SocialPublishingService({
    store,
    adapters: platformAdapters,
    env: {},
    now: () => 1_000,
  });

  const first = await service.enqueue(publication, "admin");
  const duplicate = await service.enqueue(
    { ...publication, scheduledAt: new Date(1_500).toISOString() },
    "another-admin",
  );
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(first.job.id, duplicate.job.id);
  assert.equal(first.job.approvalStatus, "pending");
  assert.equal(await service.runOnce(), false, "unapproved jobs must not reach a delivery adapter");
  await service.approveQueued(first.job.id, "synthetic-owner");
  assert.equal(await service.runOnce(), true);
  assert.equal(adapterCalls, 0);
  assert.equal(store.jobs.get(first.job.id)?.status, "simulated");
});

test("future posts remain queued until their scheduled time", async () => {
  const store = new MemoryStore();
  let now = 1_000;
  const service = new SocialPublishingService({
    store,
    adapters: adapters(),
    env: {},
    now: () => now,
  });
  const result = await service.enqueue(
    { ...publication, scheduledAt: new Date(60_000).toISOString() },
    "admin",
  );
  await service.approveQueued(result.job.id, "synthetic-owner");

  assert.equal(await service.runOnce(), false);
  now = 60_000;
  assert.equal(await service.runOnce(), true);
  assert.equal(store.jobs.get(result.job.id)?.status, "simulated");
});

test("temporary provider failures retry without duplicating successful platform delivery", async () => {
  const store = new MemoryStore();
  let now = 1_000;
  let telegramAttempts = 0;
  let facebookAttempts = 0;
  const service = new SocialPublishingService({
    store,
    adapters: adapters({
      telegram: async () => {
        telegramAttempts += 1;
        if (telegramAttempts === 1) {
          throw new SocialProviderError("TELEGRAM_HTTP_503", true);
        }
        return { providerPostId: "telegram-post" };
      },
      facebook: async () => {
        facebookAttempts += 1;
        return { providerPostId: "facebook-post" };
      },
    }),
    env: {
      SOCIAL_PUBLISHING_MODE: "LIVE",
      SOCIAL_PUBLISHING_LIVE_ENABLED: "true",
      SOCIAL_PUBLISHING_ALLOW_LIVE: "true",
    },
    allowLive: true,
    now: () => now,
  });
  const result = await service.enqueue(publication, "admin");
  await service.approveQueued(result.job.id, "synthetic-owner");

  await service.runOnce();
  assert.equal(store.jobs.get(result.job.id)?.status, "retrying");
  assert.equal(facebookAttempts, 1);
  now += 30_000;
  await service.runOnce();

  const completed = store.jobs.get(result.job.id);
  assert.equal(completed?.status, "succeeded");
  assert.equal(telegramAttempts, 2);
  assert.equal(facebookAttempts, 1);
});

test("invalid platforms and timestamps are rejected before reaching storage", async () => {
  const store = new MemoryStore();
  const service = new SocialPublishingService({ store, adapters: adapters(), env: {} });

  await assert.rejects(
    service.enqueue({ ...publication, platforms: ["unknown" as SocialPlatform] }, "admin"),
    SocialPublishingInputError,
  );
  await assert.rejects(
    service.enqueue({ ...publication, scheduledAt: "not-a-date" }, "admin"),
    SocialPublishingInputError,
  );
  await assert.rejects(
    service.enqueue({ ...publication, media: { type: "video", url: "https://cdn.example.test/trailer.mp4" } }, "admin"),
    SocialPublishingInputError,
  );
  assert.equal(store.jobs.size, 0);
});

test("queued posts can be edited or cancelled without invoking provider adapters", async () => {
  const store = new MemoryStore();
  let publishCalls = 0;
  const service = new SocialPublishingService({
    store,
    adapters: adapters({ telegram: async () => { publishCalls += 1; return {}; } }),
    env: {},
    now: () => 1_000,
  });
  const queued = await service.enqueue({ ...publication, contentKind: "trailer" }, "admin");
  const edited = await service.updateQueued(queued.job.id, {
    title: "Authorized trailer",
    caption: "Sorani caption",
    scheduledAt: new Date(90_000).toISOString(),
  });
  assert.equal(edited.title, "Authorized trailer");
  assert.equal(edited.contentKind, "trailer");
  assert.equal(edited.status, "queued");
  assert.equal(edited.approvalStatus, "pending", "edited content returns to manual approval");
  assert.equal(await service.cancelQueued(queued.job.id), true);
  assert.equal(publishCalls, 0);
  assert.equal(store.jobs.size, 0);
});

test("live mode remains disabled without explicit code-level opt-in and every environment gate", () => {
  const service = new SocialPublishingService({
    store: new MemoryStore(),
    adapters: adapters(),
    env: {
      SOCIAL_PUBLISHING_MODE: "LIVE",
      SOCIAL_PUBLISHING_LIVE_ENABLED: "true",
      SOCIAL_PUBLISHING_ALLOW_LIVE: "true",
    },
  });
  assert.equal(service.readiness().mode, "DRY_RUN");
  assert.equal(service.readiness().livePublishingEnabled, false);

  const missingEnvironmentGate = new SocialPublishingService({
    store: new MemoryStore(),
    adapters: adapters(),
    env: { SOCIAL_PUBLISHING_MODE: "LIVE", SOCIAL_PUBLISHING_LIVE_ENABLED: "true" },
    allowLive: true,
  });
  assert.equal(missingEnvironmentGate.readiness().livePublishingEnabled, false);
});
