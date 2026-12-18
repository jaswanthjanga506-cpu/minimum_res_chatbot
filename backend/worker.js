const MODEL_ID = "gemini-3.5-flash-lite";
const MAX_MESSAGE_LENGTH = 4000;
const MAX_HISTORY_ENTRIES = 8;
const MAX_OUTPUT_TOKENS = 768;
const MAX_GEMINI_ATTEMPTS = 3;
const MAX_RETRY_DELAY_MS = 3000;
const RESPONSE_STYLE_INSTRUCTION =
  "You are a helpful general-purpose assistant. Answer directly in clear, natural language. Keep ordinary answers concise, but provide detail when the question needs it. Use headings only for answers with distinct sections, bullets when useful, bold for important terms, numbered steps for procedures, and fenced code blocks for code. Avoid unnecessary introductions, repeated questions, forced conclusions, excessive formatting, and unsupported claims.";
const RETRYABLE_STATUS_CODES = new Set([408, 500, 502, 503, 504]);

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

function mapGeminiError(status, geminiBody = null) {
  if (status === 400) {
    return "Gemini could not accept this request. Check the message and try again.";
  }
  if (status === 401 || status === 403 || status === 404) {
    return "The Gemini API configuration is invalid or does not have permission to use this model. Check the Worker API key and model access.";
  }
  if (status === 429) {
    return isExhaustedQuota(geminiBody)
      ? "The Gemini API quota is exhausted. Check your Google AI Studio quota or billing settings."
      : "Gemini is receiving too many requests right now. Please wait a moment and try again.";
  }
  if (status === 408 || status >= 500) {
    return "The Gemini service is temporarily unavailable.";
  }
  return "Gemini could not complete the request because of an unexpected server response.";
}

function isExhaustedQuota(geminiBody) {
  const error = geminiBody?.error;
  const details = Array.isArray(error?.details) ? error.details : [];
  const diagnosticText = [
    error?.status,
    error?.message,
    ...details.flatMap((detail) => [
      detail?.quotaId,
      detail?.quotaMetric,
      detail?.description,
      detail?.reason
    ])
  ]
    .filter((value) => typeof value === "string")
    .join(" ")
    .toLowerCase();

  return /\b(per.?day|daily|billing|quota exhausted|insufficient quota|limit:\s*0)\b/.test(
    diagnosticText
  );
}

function parseRetryDelay(value) {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
  }

  const retryInfo = value.trim().match(/^(\d+(?:\.\d+)?)s$/);
  if (retryInfo) {
    return Math.min(Number(retryInfo[1]) * 1000, MAX_RETRY_DELAY_MS);
  }

  const dateDelay = Date.parse(value) - Date.now();
  return Number.isFinite(dateDelay) && dateDelay >= 0
    ? Math.min(dateDelay, MAX_RETRY_DELAY_MS)
    : null;
}

function getRetryAfterMs(response, geminiBody) {
  const headerDelay = parseRetryDelay(response.headers.get("Retry-After"));
  if (headerDelay !== null) {
    return headerDelay;
  }

  const details = Array.isArray(geminiBody?.error?.details)
    ? geminiBody.error.details
    : [];
  const retryInfo = details.find((detail) =>
    typeof detail?.["@type"] === "string" &&
    detail["@type"].endsWith("google.rpc.RetryInfo")
  );

  return parseRetryDelay(retryInfo?.retryDelay);
}

function retryDelayMs(attempt, retryAfterMs = null) {
  const backoffMs = 800 * 2 ** (attempt - 1);
  const minimumDelay = retryAfterMs === null ? backoffMs : Math.max(backoffMs, retryAfterMs);
  const jitterMs = Math.floor(Math.random() * 250);
  return Math.min(minimumDelay + jitterMs, MAX_RETRY_DELAY_MS);
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function logRetry(attempt, category, status = null) {
  console.warn("Retrying Gemini request", {
    attempt,
    category,
    ...(status === null ? {} : { status })
  });
}

async function requestGemini(endpoint, apiKey, requestBody) {
  for (let attempt = 1; attempt <= MAX_GEMINI_ATTEMPTS; attempt += 1) {
    let response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify(requestBody)
      });
    } catch {
      if (attempt < MAX_GEMINI_ATTEMPTS) {
        logRetry(attempt, "network");
        await wait(retryDelayMs(attempt));
        continue;
      }

      return {
        status: 502,
        error: "Could not connect to Gemini after several attempts. Check your connection and try again."
      };
    }

    if (response.ok) {
      try {
        return { status: 200, body: await response.json() };
      } catch {
        return { status: 502, error: "Gemini returned an invalid response." };
      }
    }

    if (response.status === 429) {
      let geminiBody = null;
      try {
        geminiBody = await response.json();
      } catch {
        geminiBody = null;
      }

      const retryAfterMs = getRetryAfterMs(response, geminiBody);
      if (
        retryAfterMs !== null &&
        !isExhaustedQuota(geminiBody) &&
        attempt < MAX_GEMINI_ATTEMPTS
      ) {
        logRetry(attempt, "rate_limit", response.status);
        await wait(retryDelayMs(attempt, retryAfterMs));
        continue;
      }

      return {
        status: 429,
        error: mapGeminiError(response.status, geminiBody)
      };
    }

    if (RETRYABLE_STATUS_CODES.has(response.status)) {
      if (attempt < MAX_GEMINI_ATTEMPTS) {
        logRetry(attempt, "temporary_http", response.status);
        await wait(retryDelayMs(attempt));
        continue;
      }

      return {
        status: response.status === 408 ? 503 : response.status,
        error: mapGeminiError(response.status)
      };
    }

    return {
      status: response.status >= 400 && response.status < 500 ? response.status : 502,
      error: mapGeminiError(response.status)
    };
  }

  return {
    status: 502,
    error: "The Gemini request could not be completed."
  };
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

    const result = await requestGemini(endpoint, env.GEMINI_API_KEY, {
      contents,
      systemInstruction: {
        parts: [{ text: RESPONSE_STYLE_INSTRUCTION }]
      },
      generationConfig: {
        maxOutputTokens: MAX_OUTPUT_TOKENS
      }
    });

    if (result.status !== 200) {
      return jsonResponse(result.status, { error: result.error }, allowedOrigin);
    }

    const reply = extractReply(result.body);
    if (!reply) {
      return jsonResponse(502, { error: "Gemini returned an empty response." }, allowedOrigin);
    }

    return jsonResponse(200, { reply }, allowedOrigin);
  }
};
