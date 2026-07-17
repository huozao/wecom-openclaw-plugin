import crypto from "node:crypto";

import { sendText as sendAgentText } from "./agent/api-client.js";
import { wecomFetch } from "./http.js";
import { loadOutboundMediaFromUrl } from "./openclaw-compat.js";
import type { ResolvedWeComAccount } from "./utils.js";

const INVISIBLE_PADDING_RE = /[\u200B\u200C\u200D\u2060\uFEFF]/g;
const MAX_INLINE_IMAGES = 4;
const RESPONSE_TIMEOUT_MS = 20_000;

export type ResponseUrlImage = { base64: string; md5: string };

export function normalizeResponseUrlText(text: string): string {
  return String(text || "").replace(INVISIBLE_PADDING_RE, "").trim();
}

export function buildResponseUrlFinalPayload(params: {
  streamId: string;
  text: string;
  images?: ResponseUrlImage[];
}): Record<string, unknown> {
  const images = params.images ?? [];
  return {
    msgtype: "stream",
    stream: {
      id: params.streamId,
      finish: true,
      content: normalizeResponseUrlText(params.text) || (images.length ? "图片已生成" : "处理完成"),
      ...(images.length
        ? {
            msg_item: images.map((image) => ({
              msgtype: "image",
              image,
            })),
          }
        : {}),
    },
  };
}

async function loadImages(params: {
  mediaUrls: string[];
  mediaLocalRoots: string[];
  maxBytes?: number;
  log?: (...args: any[]) => void;
}): Promise<ResponseUrlImage[]> {
  const images: ResponseUrlImage[] = [];
  for (const mediaUrl of [...new Set(params.mediaUrls)].slice(0, MAX_INLINE_IMAGES)) {
    try {
      const media = await loadOutboundMediaFromUrl(mediaUrl, {
        mediaLocalRoots: params.mediaLocalRoots,
        maxBytes: params.maxBytes,
      });
      if (!String(media.contentType || "").toLowerCase().startsWith("image/")) {
        params.log?.(`[wecom][response-url] skip non-image media: ${media.contentType || "unknown"}`);
        continue;
      }
      images.push({
        base64: media.buffer.toString("base64"),
        md5: crypto.createHash("md5").update(media.buffer).digest("hex"),
      });
    } catch (err) {
      params.log?.(`[wecom][response-url] media load failed: ${String(err)}`);
    }
  }
  return images;
}

export async function deliverResponseUrlFinal(params: {
  responseUrl?: string;
  streamId: string;
  text: string;
  mediaUrls?: string[];
  mediaLocalRoots?: string[];
  maxBytes?: number;
  proxyUrl?: string;
  log?: (...args: any[]) => void;
}): Promise<{ images: number }> {
  const responseUrl = params.responseUrl?.trim();
  if (!responseUrl) throw new Error("missing response_url");

  const images = await loadImages({
    mediaUrls: params.mediaUrls ?? [],
    mediaLocalRoots: params.mediaLocalRoots ?? [],
    maxBytes: params.maxBytes,
    log: params.log,
  });
  const payload = buildResponseUrlFinalPayload({
    streamId: params.streamId,
    text: params.text,
    images,
  });
  const res = await wecomFetch(
    responseUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    { proxyUrl: params.proxyUrl, timeoutMs: RESPONSE_TIMEOUT_MS },
  );
  const body = await res.text();
  if (!res.ok) throw new Error(`response_url failed: HTTP ${res.status}`);
  if (body) {
    try {
      const decoded = JSON.parse(body) as { errcode?: number; errmsg?: string };
      if (decoded.errcode && decoded.errcode !== 0) {
        throw new Error(`response_url failed: ${decoded.errcode} ${decoded.errmsg || ""}`.trim());
      }
    } catch (err) {
      if (err instanceof SyntaxError) {
        params.log?.(`[wecom][response-url] non-JSON success body ignored`);
      } else {
        throw err;
      }
    }
  }
  return { images: images.length };
}

export async function sendAgentPrivateFallback(params: {
  account: ResolvedWeComAccount;
  userId?: string;
  text: string;
  mediaUrls?: string[];
}): Promise<boolean> {
  const userId = params.userId?.trim();
  if (!userId || !params.account.agent?.configured) return false;
  const links = [...new Set(params.mediaUrls ?? [])]
    .slice(0, MAX_INLINE_IMAGES)
    .map((url) => `图片：${url}`);
  const content = [
    "统一 AI 助手群内回复失败，已改为应用私信：",
    normalizeResponseUrlText(params.text),
    ...links,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1900);
  await sendAgentText({ agent: params.account.agent, toUser: userId, text: content });
  return true;
}
