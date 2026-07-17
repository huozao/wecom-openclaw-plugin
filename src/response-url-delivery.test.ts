import { describe, expect, it } from "vitest";

import { buildResponseUrlFinalPayload, normalizeResponseUrlText } from "./response-url-delivery.js";

describe("response_url delivery", () => {
  it("removes invisible OpenClaw padding", () => {
    expect(normalizeResponseUrlText("\u200B\u200B天气很好\u2060")).toBe("天气很好");
  });

  it("builds one final stream containing text and images", () => {
    expect(
      buildResponseUrlFinalPayload({
        streamId: "stream-1",
        text: "天气很好",
        images: [{ base64: "aGVsbG8=", md5: "5d41402abc4b2a76b9719d911017c592" }],
      }),
    ).toEqual({
      msgtype: "stream",
      stream: {
        id: "stream-1",
        finish: true,
        content: "天气很好",
        msg_item: [
          {
            msgtype: "image",
            image: { base64: "aGVsbG8=", md5: "5d41402abc4b2a76b9719d911017c592" },
          },
        ],
      },
    });
  });
});
