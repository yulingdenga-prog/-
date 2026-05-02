#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFeed } from "./rss.mjs";

const DEFAULT_CONFIG = "config.json";
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const configPath = path.resolve(rootDir, args.config || DEFAULT_CONFIG);
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const sources = selectSources(config, args.source);
  const limit = toNumber(args.limit, config.limit || 10);
  const daysBack = toNumber(args.days, config.daysBack || 1);
  const outputDir = path.resolve(rootDir, args.out || config.outputDir || "output");

  const items = [];
  for (const source of sources) {
    items.push(...(await fetchSource(source)));
  }

  const prepared = dedupe(items)
    .filter((item) => isRecent(item, daysBack))
    .sort(sortByNewest)
    .slice(0, limit);

  const generatedAt = new Date();
  const dateLabel = formatDate(generatedAt, config.timezone);
  const markdown = renderMarkdown({
    items: prepared,
    config,
    dateLabel,
    generatedAt,
    daysBack,
    sources
  });

  await mkdir(outputDir, { recursive: true });

  const sourceLabel = args.source || config.defaultSource || "all";
  const baseName = `${dateLabel}_${slug(sourceLabel)}`;
  const markdownPath = path.join(outputDir, `${baseName}.md`);
  const jsonPath = path.join(outputDir, `${baseName}.json`);

  await writeFile(markdownPath, markdown, "utf8");
  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generatedAt: generatedAt.toISOString(),
        timezone: config.timezone,
        sources: sources.map(({ id, name, url }) => ({ id, name, url })),
        count: prepared.length,
        items: prepared
      },
      null,
      2
    ),
    "utf8"
  );

  console.log(`Generated ${prepared.length} item(s).`);
  console.log(`Markdown: ${markdownPath}`);
  console.log(`JSON: ${jsonPath}`);
}

function parseArgs(argv) {
  const args = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      continue;
    }

    const key = token.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
      continue;
    }

    args[key] = next;
    index += 1;
  }

  return args;
}

function selectSources(config, requestedSource) {
  const sourceId = requestedSource || config.defaultSource;
  const enabledSources = (config.sources || []).filter((source) => source.enabled !== false);

  if (!sourceId || sourceId === "all") {
    return enabledSources;
  }

  const found = enabledSources.find((source) => source.id === sourceId);
  if (!found) {
    const available = enabledSources.map((source) => source.id).join(", ") || "none";
    throw new Error(`Unknown source "${sourceId}". Available sources: ${available}`);
  }

  return [found];
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      "user-agent": "daily-news-rss/0.1 (+https://example.local)"
    }
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  }

  return response.text();
}

async function fetchSource(source) {
  if (source.type === "gdelt-doc") {
    return fetchGdeltDoc(source);
  }

  const xml = await fetchText(source.url);
  return parseFeed(xml, source);
}

async function fetchGdeltDoc(source) {
  const url = new URL(source.url || "https://api.gdeltproject.org/api/v2/doc/doc");
  url.searchParams.set("query", source.query || "conflict");
  url.searchParams.set("mode", "artlist");
  url.searchParams.set("format", "json");
  url.searchParams.set("maxrecords", String(source.maxRecords || 50));
  url.searchParams.set("timespan", source.timespan || "1d");
  url.searchParams.set("sort", source.sort || "datedesc");

  const payload = JSON.parse(await fetchText(url));
  const allowedLanguages = new Set(source.languageFilter || []);

  return (payload.articles || [])
    .filter((article) => !allowedLanguages.size || allowedLanguages.has(article.language))
    .filter((article) => article.title && article.url)
    .map((article) => {
      const pubDate = parseGdeltDate(article.seendate);

      return {
        id: article.url,
        title: article.title.replace(/\s+/g, " ").trim(),
        description: describeGdeltArticle(article, source),
        link: article.url,
        pubDate: pubDate ? pubDate.toISOString() : null,
        sourceId: source.id,
        sourceName: source.name,
        imageUrl: article.socialimage || "",
        domain: article.domain || "",
        sourceCountry: article.sourcecountry || "",
        language: article.language || ""
      };
    });
}

function parseGdeltDate(value) {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value || "");
  if (!match) {
    return null;
  }

  const [, year, month, day, hour, minute, second] = match.map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
}

function describeGdeltArticle(article, source = {}) {
  if (source.summaryTemplate) {
    return source.summaryTemplate
      .replace("{domain}", article.domain || "")
      .replace("{sourceCountry}", article.sourcecountry || "")
      .replace("{language}", article.language || "");
  }

  const parts = [];
  if (article.domain) {
    parts.push(`Source domain: ${article.domain}`);
  }
  if (article.sourcecountry) {
    parts.push(`Source country: ${article.sourcecountry}`);
  }
  if (article.language) {
    parts.push(`Language: ${article.language}`);
  }

  if (!parts.length) {
    return "GDELT detected this article in the recent global news stream. Open the source link before publishing.";
  }

  return `${parts.join("; ")}. Open the source link before publishing.`;
}

function dedupe(items) {
  const seen = new Set();
  const results = [];

  for (const item of items) {
    const key = item.link || item.id || item.title;
    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);
    if (item.title) {
      results.push(item);
    }
  }

  return results;
}

function isRecent(item, daysBack) {
  if (!item.pubDate || !daysBack) {
    return true;
  }

  const cutoff = Date.now() - daysBack * 24 * 60 * 60 * 1000;
  return new Date(item.pubDate).getTime() >= cutoff;
}

function sortByNewest(left, right) {
  return new Date(right.pubDate || 0).getTime() - new Date(left.pubDate || 0).getTime();
}

function renderMarkdown({ items, config, dateLabel, generatedAt, daysBack, sources }) {
  const titleTemplate = config.wechat?.titleTemplate || "每日新闻 {date}";
  const title = titleTemplate.replace("{date}", dateLabel);
  const intro = config.wechat?.intro || "";
  const includeOriginalLinks = config.wechat?.includeOriginalLinks !== false;
  const sourceNames = sources.map((source) => source.name || source.id).join(", ");
  const labels = config.wechat?.labels || {};

  const lines = [
    `# ${title}`,
    "",
    intro,
    "",
    `${labels.generatedAt || "生成时间"}：${formatDateTime(generatedAt, config.timezone)}`,
    `${labels.sources || "来源"}：${sourceNames}`,
    `${labels.window || "范围"}：${(config.wechat?.windowTemplate || "最近 {days} 天").replace(
      "{days}",
      String(daysBack)
    )}`,
    "",
    `## ${labels.topStories || "今日重点"}`,
    ""
  ];

  if (!items.length) {
    lines.push(labels.noItems || "今天没有抓取到符合条件的新闻。");
    return `${lines.join("\n")}\n`;
  }

  items.forEach((item, index) => {
    lines.push(`### ${index + 1}. ${item.title}`);
    if (item.description) {
      lines.push(`${labels.summary || "摘要"}：${item.description}`);
    }
    if (item.pubDate) {
      lines.push(`${labels.time || "时间"}：${formatDateTime(new Date(item.pubDate), config.timezone)}`);
    }
    if (includeOriginalLinks && item.link) {
      lines.push(`${labels.original || "原文"}：${item.link}`);
    }
    lines.push("");
  });

  lines.push(`## ${labels.checklistTitle || "发布前检查"}`);
  lines.push("");
  const checklist = config.wechat?.checklist || [
    "核对标题、时间和事实。",
    "不直接转载全文，必要时改写为自己的短评或摘要。",
    "保留原文链接或来源说明。"
  ];
  checklist.forEach((item) => lines.push(`- ${item}`));

  return `${lines.join("\n")}\n`;
}

function toNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function formatDate(date, timezone = "UTC") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function formatDateTime(date, timezone = "UTC") {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

function slug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
