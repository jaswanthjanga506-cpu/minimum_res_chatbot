const API_ENDPOINT = "https://geminichatbotapi.jaswanthjanga506.workers.dev";
const MAX_HISTORY_ENTRIES = 8;

const chatForm = document.getElementById("chat-form");
const messageInput = document.getElementById("message-input");
const sendButton = document.getElementById("send-button");
const clearButton = document.getElementById("clear-button");
const chatMessages = document.getElementById("chat-messages");
const statusElement = document.getElementById("status");

let conversation = [];
let isWaiting = false;
let activeRequest = null;

function setLoading(loading) {
  isWaiting = loading;
  sendButton.disabled = loading;
  messageInput.disabled = false;

  if (loading) {
    statusElement.textContent = "Gemini is thinking...";
    statusElement.className = "status loading";
  } else {
    statusElement.textContent = "";
    statusElement.className = "status";
  }
}

function removeWelcomeMessage() {
  const welcome = document.getElementById("welcome");
  if (welcome) {
    welcome.remove();
  }
}

function addMessage(text, type) {
  removeWelcomeMessage();

  const message = document.createElement("div");
  message.className = `message ${type}`;
  message.textContent = text;
  chatMessages.appendChild(message);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showError(text) {
  addMessage(text, "message-error");
  statusElement.textContent = "";
  statusElement.className = "status";
}

function resizeInput() {
  messageInput.style.height = "auto";
  messageInput.style.height = `${Math.min(messageInput.scrollHeight, 140)}px`;
}

async function sendMessage() {
  const message = messageInput.value.trim();

  if (!message) {
    statusElement.textContent = "Please enter a message.";
    statusElement.className = "status";
    messageInput.focus();
    return;
  }

  if (isWaiting) {
    return;
  }

  if (!/^https?:\/\//i.test(API_ENDPOINT) || API_ENDPOINT.includes("PASTE_CLOUDFLARE")) {
    showError("The chatbot is not configured yet. Add the Cloudflare Worker URL in script.js.");
    return;
  }

  const previousHistory = conversation.slice(-MAX_HISTORY_ENTRIES);
  addMessage(message, "message-user");
  messageInput.value = "";
  resizeInput();
  setLoading(true);

  activeRequest = new AbortController();

  try {
    const response = await fetch(API_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        message,
        history: previousHistory
      }),
      signal: activeRequest.signal
    });

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("The chatbot returned an invalid response.");
    }

    if (!response.ok) {
      throw new Error(data.error || "The chatbot could not complete your request.");
    }

    if (typeof data.reply !== "string" || !data.reply.trim()) {
      throw new Error("Gemini returned an empty response.");
    }

    const reply = data.reply.trim();
    addMessage(reply, "message-model");
    conversation.push({ role: "user", text: message });
    conversation.push({ role: "model", text: reply });
    conversation = conversation.slice(-MAX_HISTORY_ENTRIES);
  } catch (error) {
    if (error.name === "AbortError") {
      return;
    }

    const networkFailure =
      error instanceof TypeError ||
      (typeof error.message === "string" && error.message.toLowerCase().includes("failed to fetch"));

    showError(
      networkFailure
        ? "Network failure or backend unavailable. Check the Worker URL and try again."
        : error.message
    );
  } finally {
    activeRequest = null;
    setLoading(false);
  }
}

function clearConversation() {
  if (activeRequest) {
    activeRequest.abort();
  }
  activeRequest = null;
  isWaiting = false;
  conversation = [];
  chatMessages.replaceChildren();

  const welcome = document.createElement("div");
  welcome.id = "welcome";
  welcome.className = "welcome";

  const mark = document.createElement("div");
  mark.className = "welcome-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "G";

  const heading = document.createElement("h2");
  heading.textContent = "How can I help?";

  const description = document.createElement("p");
  description.textContent = "Ask a question to start a conversation.";

  welcome.append(mark, heading, description);
  chatMessages.appendChild(welcome);

  messageInput.value = "";
  resizeInput();
  setLoading(false);
  messageInput.focus();
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendMessage();
});

messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});

messageInput.addEventListener("input", resizeInput);
clearButton.addEventListener("click", clearConversation);
