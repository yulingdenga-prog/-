const HTML_TAG_RE = /<[^>]*>/g;

export function parseFeed(xml, source = {}) {
  const channelTitle = extractTag(xml, "title") || source.name || source.id || "Unknown source";
  const itemBlocks = extractBlocks(xml, "item");
  const entryBlocks = itemBlocks.length ? [] : extractBlocks(xml, "entry");

  return (itemBlocks.length ? itemBlocks : entryBlocks).map((block) =>
    normalizeItem(block, {
      sourceId: source.id,
      sourceName: source.name || channelTitle,
      isAtom: entryBlocks.length > 0
    })
  );
}

export function stripHtml(value) {
  return decodeXml(value || "")
    .replace(HTML_TAG_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function decodeXml(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-fA-F]+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function normalizeItem(block, context) {
  const title = stripHtml(extractTag(block, "title"));
  const description = stripHtml(
    extractTag(block, "description") ||
      extractTag(block, "summary") ||
      extractTag(block, "content") ||
      extractTag(block, "content:encoded")
  );
  const link = extractLink(block, context.isAtom);
  const pubDateRaw =
    extractTag(block, "pubDate") ||
    extractTag(block, "published") ||
    extractTag(block, "updated") ||
    extractTag(block, "dc:date");
  const pubDate = parseDate(pubDateRaw);
  const id = stripHtml(extractTag(block, "guid") || extractTag(block, "id") || link || title);
  const imageUrl = extractMediaUrl(block);

  return {
    id,
    title,
    description,
    link,
    pubDate: pubDate ? pubDate.toISOString() : null,
    sourceId: context.sourceId,
    sourceName: context.sourceName,
    imageUrl
  };
}

function extractBlocks(xml, tagName) {
  const escapedTag = escapeRegExp(tagName);
  const re = new RegExp(`<${escapedTag}\\b[^>]*>[\\s\\S]*?<\\/${escapedTag}>`, "gi");
  return xml.match(re) || [];
}

function extractTag(xml, tagName) {
  const escapedTag = escapeRegExp(tagName);
  const re = new RegExp(`<${escapedTag}\\b[^>]*>([\\s\\S]*?)<\\/${escapedTag}>`, "i");
  const match = re.exec(xml);
  return match ? match[1].trim() : "";
}

function extractLink(block, isAtom) {
  if (isAtom) {
    const hrefMatch = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i.exec(block);
    if (hrefMatch) {
      return decodeXml(hrefMatch[1]).trim();
    }
  }

  return stripHtml(extractTag(block, "link"));
}

function extractMediaUrl(block) {
  const mediaMatch =
    /<(?:media:thumbnail|media:content|enclosure)\b[^>]*(?:url|href)=["']([^"']+)["'][^>]*>/i.exec(block);
  return mediaMatch ? decodeXml(mediaMatch[1]).trim() : "";
}

function parseDate(value) {
  if (!value) {
    return null;
  }

  const parsed = new Date(stripHtml(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
