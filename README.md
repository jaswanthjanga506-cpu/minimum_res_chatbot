# Minimum Gemini Chatbot

A small, responsive question-and-answer chatbot hosted on GitHub Pages with a Cloudflare Worker proxy for the Google Gemini Developer API.

## What it does

- Sends user questions to Gemini.
- Keeps up to eight recent conversation entries in browser memory.
- Clears the conversation with the Clear conversation button.
- Shows loading, network, configuration, quota, permission, and service errors.
- Uses no database and does not permanently store chat history.

## Technologies

- HTML
- CSS
- Browser-native JavaScript
- Cloudflare Workers JavaScript
- Google Gemini GenerateContent REST API
- GitHub Pages

No framework, package, SDK, build process, database, or application server is used.

## Architecture

```text
Browser -> GitHub Pages frontend -> Cloudflare Worker -> Gemini API
                                                     -> Worker -> Browser
```

The frontend never receives or stores the Gemini API key. The Worker reads `GEMINI_API_KEY` from a Cloudflare Worker Secret and sends it to Gemini using the `x-goog-api-key` header.

## File structure

```text
index.html
style.css
script.js
.nojekyll
README.md
backend/
  worker.js
```

## Frontend

`index.html` contains the chat interface and loads `style.css` and `script.js`. `script.js` sends JSON containing the current message and recent history to the Worker. It keeps history in a JavaScript array only, which resets when the browser refreshes or the Clear conversation button is pressed.

Set the Cloudflare Worker URL in `script.js`:

```javascript
const API_ENDPOINT = "PASTE_CLOUDFLARE_WORKER_URL_HERE";
```

Replace only the placeholder after the Worker is deployed. The `x-goog-api-key` and Gemini API key must never be added to frontend files.

## Cloudflare Worker

`backend/worker.js` is a Cloudflare module Worker. It:

- Allows only POST and OPTIONS requests.
- Validates the JSON body, message length, and conversation history.
- Maps supported roles to Gemini `user` and `model` roles.
- Sends the current message exactly once.
- Uses `gemini-3.5-flash-lite`.
- Requests at most 768 output tokens.
- Extracts plain text from Gemini's candidate content.
- Returns only `{ "reply": "..." }` or `{ "error": "..." }`.

The model ID is the `MODEL_ID` constant in the Worker. No API key should be placed in the source file.

### Worker configuration

In the Cloudflare dashboard, open **Workers & Pages**, create or select the Worker, open **Settings**, and configure:

1. **Secret:** `GEMINI_API_KEY`
   - Obtain a key from Google AI Studio.
   - Enter the real key only in the Cloudflare Secret field.
2. **Environment variable:** `ALLOWED_ORIGIN`
   - Set it to the exact GitHub Pages origin, such as `https://USERNAME.github.io`.
   - Do not include the repository path or a trailing slash.

For the Worker source, copy the complete contents of `backend/worker.js` into the Worker editor and deploy it. Cloudflare may expose a URL such as `https://your-worker.workers.dev`; copy that public URL into `script.js`. The README and repository must never contain the API key.

## Gemini request

The Worker uses:

```text
POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent
```

The request contains Gemini `contents` entries and `generationConfig.maxOutputTokens: 768`. Authentication uses the `x-goog-api-key` request header.

## Frontend and backend contract

Frontend request:

```json
{
  "message": "What is machine learning?",
  "history": [
    {
      "role": "user",
      "text": "What is artificial intelligence?"
    },
    {
      "role": "model",
      "text": "Artificial intelligence is..."
    }
  ]
}
```

Worker success:

```json
{
  "reply": "Machine learning is..."
}
```

Worker error:

```json
{
  "error": "A clear, safe error message"
}
```

## GitHub Pages deployment

1. Push this repository to GitHub on the `main` branch.
2. Open the repository **Settings**.
3. Open **Pages**.
4. Under **Build and deployment**, select **Deploy from a branch**.
5. Choose `main` and `/ (root)`.
6. Save and wait for GitHub Pages to publish the site.

No GitHub Actions workflow or build system is required. The `.nojekyll` file prevents Jekyll processing.

## Testing locally

Before Cloudflare credentials exist, open `index.html` through a local static HTTP server or GitHub Pages preview. The frontend will show that the Worker URL is not configured.

After creating and deploying the Worker:

1. Set `GEMINI_API_KEY` and `ALLOWED_ORIGIN`.
2. Set the Worker URL in `script.js`.
3. Push the frontend change.
4. Open the GitHub Pages site.
5. Send a short question.
6. Verify that a Gemini response appears.
7. Send a follow-up and confirm the chatbot can use recent context.
8. Clear the conversation and verify the messages and context reset.
9. Test an empty message and network/backend failure behavior.

Live Gemini success requires both the deployed Worker and a valid API key with available provider quota.

## Common errors

- **Worker URL is not configured:** Replace the placeholder in `script.js` with the deployed Worker URL.
- **Invalid Gemini API key:** Check the `GEMINI_API_KEY` Worker Secret.
- **Permission denied:** Confirm that the API key belongs to an enabled Google AI Studio project.
- **Origin is not allowed:** Set `ALLOWED_ORIGIN` to exactly `https://USERNAME.github.io`, with no repository path.
- **Quota exceeded:** Wait or review Google AI Studio quota and billing status.
- **Gemini temporarily unavailable:** Retry after the service becomes available.
- **Unexpected response:** Verify that the model and endpoint are still supported in the official Gemini API documentation.

## Security and resource limitations

- CORS restricts normal browser access but does not authenticate or protect a public Worker from custom clients.
- Cloudflare dashboard rate limiting rules or bot protection are recommended if abuse becomes a concern; they are not implemented in this project.
- Free-tier availability, quotas, and pricing are controlled by Google and may change.
- Conversation history is temporary and resets when the page is refreshed or cleared.
- Gemini's API key must remain a Cloudflare Secret.