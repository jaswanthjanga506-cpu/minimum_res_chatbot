const MODEL_ID = "gemini-3.5-flash-lite";
const MAX_MESSAGE_LENGTH = 4000;
const MAX_HISTORY_ENTRIES = 8;
const MAX_OUTPUT_TOKENS = 768;

function createCorsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  };
}

function jsonResponse(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...createCorsHeaders(origin),
      "Content-Type": "application/json"
    }
  });
}

function isValidHistory(history) {
  if (!Array.isArray(history) || history.length > MAX_HISTORY_ENTRIES) {
    return false;
  }

  return history.every((entry) => {
    return (
      entry &&
      typeof entry === "object" &&
      (entry.role === "user" || entry.role === "model") &&
      typeof entry.text === "string" &&
      entry.text.trim().length > 0 &&
      entry.text.length <= MAX_MESSAGE_LENGTH
    );
  });
}

function mapGeminiError(status) {
  if (status === 400) {
    return "Gemini rejected the request. Please try again.";
  }
  if (status === 401) {
    return "The Gemini API key is invalid.";
  }
  if (status === 403) {
    return "Gemini API permission was denied.";
  }
  if (status === 429) {
    return "Gemini API quota was exceeded. Try again later.";
  }
  if (status >= 500) {
    return "The Gemini service is temporarily unavailable.";
  }
  return "Gemini could not complete the request.";
}

function extractReply(geminiResponse) {
  if (!Array.isArray(geminiResponse.candidates)) {
    return "";
  }

  for (const candidate of geminiResponse.candidates) {
    const parts = candidate?.content?.parts;
    if (!Array.isArray(parts)) {
      continue;
    }

    const text = parts
      .filter((part) => typeof part?.text === "string")
      .map((part) => part.text)
      .join("")
      .trim();

    if (text) {
      return text;
    }
  }

  return "";
}

export default {
  async fetch(request, env) {
    const allowedOrigin = env.ALLOWED_ORIGIN?.trim();
    const origin = request.headers.get("Origin");

    if (!allowedOrigin) {
      return new Response("Worker configuration error: ALLOWED_ORIGIN is not set.", {
        status: 500
      });
    }

    if (origin && origin !== allowedOrigin) {
      return jsonResponse(403, { error: "Request origin is not allowed." }, allowedOrigin);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: createCorsHeaders(allowedOrigin)
      });
    }

    if (request.method !== "POST") {
      return jsonResponse(405, { error: "Only POST requests are allowed." }, allowedOrigin);
    }

    if (!request.headers.get("Content-Type")?.toLowerCase().includes("application/json")) {
      return jsonResponse(415, { error: "Content-Type must be application/json." }, allowedOrigin);
    }

    if (!env.GEMINI_API_KEY) {
      return jsonResponse(500, { error: "The Gemini API key is not configured." }, allowedOrigin);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(400, { error: "The request body must be valid JSON." }, allowedOrigin);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse(400, { error: "The request body must be a JSON object." }, allowedOrigin);
    }

    if (typeof body.message !== "string" || !body.message.trim()) {
      return jsonResponse(400, { error: "A non-empty message is required." }, allowedOrigin);
    }

    if (body.message.length > MAX_MESSAGE_LENGTH) {
      return jsonResponse(400, { error: "The message is too long." }, allowedOrigin);
    }

    if (!isValidHistory(body.history)) {
      return jsonResponse(400, { error: "History must contain supported conversation entries." }, allowedOrigin);
    }

    const contents = [
      ...body.history.map((entry) => ({
        role: entry.role,
        parts: [{ text: entry.text }]
      })),
      {
        role: "user",
        parts: [{ text: body.message.trim() }]
      }
    ];

    const endpoint =
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_ID}:generateContent`;

    let geminiResponse;
    try {
      geminiResponse = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          contents,
          generationConfig: {
            maxOutputTokens: MAX_OUTPUT_TOKENS
          }
        })
      });
    } catch {
      return jsonResponse(502, { error: "Could not connect to the Gemini service." }, allowedOrigin);
    }

    let geminiBody;
    try {
      geminiBody = await geminiResponse.json();
    } catch {
      return jsonResponse(502, { error: "Gemini returned an invalid response." }, allowedOrigin);
    }

    if (!geminiResponse.ok) {
      let status = 502;
      if (geminiResponse.status === 400) {
        status = 400;
      } else if (geminiResponse.status === 401) {
        status = 401;
      } else if (geminiResponse.status === 403) {
        status = 403;
      } else if (geminiResponse.status === 429) {
        status = 429;
      }
      return jsonResponse(status, { error: mapGeminiError(geminiResponse.status) }, allowedOrigin);
    }

    const reply = extractReply(geminiBody);
    if (!reply) {
      return jsonResponse(502, { error: "Gemini returned an empty response." }, allowedOrigin);
    }

    return jsonResponse(200, { reply }, allowedOrigin);
  }
};
