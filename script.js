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

function appendInlineMarkdown(parent, text) {
  const tokenPattern = /(`[^`\n]+`|\*\*[^*\n]+?\*\*|__[^_\n]+?__|\*[^*\n]+\*|_[^_\n]+_)/g;
  let lastIndex = 0;
  let match;

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }

    const token = match[0];
    const isCode = token.startsWith("`");
    const isBold = token.startsWith("**") || token.startsWith("__");
    const markerLength = isCode ? 1 : isBold ? 2 : 1;
    const element = document.createElement(isCode ? "code" : isBold ? "strong" : "em");
    const content = token.slice(markerLength, token.length - markerLength);

    if (isCode) {
      element.textContent = content;
    } else {
      appendInlineMarkdown(element, content);
    }

    parent.appendChild(element);
    lastIndex = tokenPattern.lastIndex;
  }

  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function renderAssistantMarkdown(container, text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let paragraphLines = [];
  let activeList = null;
  let codeLines = null;
  let codeElement = null;

  function flushParagraph() {
    if (paragraphLines.length === 0) {
      return;
    }

    const paragraph = document.createElement("p");
    paragraph.className = "assistant-paragraph";
    paragraphLines.forEach((line, index) => {
      if (index > 0) {
        paragraph.appendChild(document.createElement("br"));
      }
      appendInlineMarkdown(paragraph, line);
    });
    container.appendChild(paragraph);
    paragraphLines = [];
  }

  function closeList() {
    activeList = null;
  }

  for (const line of lines) {
    if (codeLines !== null) {
      if (/^\s*```+\s*$/.test(line)) {
        codeElement.textContent = codeLines.join("\n");
        container.appendChild(codeElement.parentElement);
        codeLines = null;
        codeElement = null;
      } else {
        codeLines.push(line);
      }
      continue;
    }

    const fence = line.match(/^\s*```(?:.*)$/);
    if (fence) {
      flushParagraph();
      closeList();
      const pre = document.createElement("pre");
      pre.className = "assistant-code-block";
      codeElement = document.createElement("code");
      pre.appendChild(codeElement);
      codeLines = [];
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,3})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flushParagraph();
      closeList();
      const headingElement = document.createElement(`h${heading[1].length}`);
      appendInlineMarkdown(headingElement, heading[2]);
      container.appendChild(headingElement);
      continue;
    }

    const unorderedItem = line.match(/^\s*[-*+]\s+(.+)$/);
    const orderedItem = line.match(/^\s*\d+[.)]\s+(.+)$/);
    const listMatch = unorderedItem || orderedItem;
    if (listMatch) {
      flushParagraph();
      const listTag = unorderedItem ? "ul" : "ol";
      if (!activeList || activeList.tagName.toLowerCase() !== listTag) {
        closeList();
        activeList = document.createElement(listTag);
        activeList.className = "assistant-list";
        container.appendChild(activeList);
      }

      const item = document.createElement("li");
      appendInlineMarkdown(item, listMatch[1]);
      activeList.appendChild(item);
      continue;
    }

    closeList();
    if (line.trim() === "") {
      flushParagraph();
    } else {
      paragraphLines.push(line);
    }
  }

  if (codeLines !== null) {
    codeElement.textContent = codeLines.join("\n");
    container.appendChild(codeElement.parentElement);
  }
  flushParagraph();
}

function addMessage(text, type) {
  removeWelcomeMessage();

  const message = document.createElement("div");
  message.className = `message ${type}`;
  if (type === "message-model") {
    renderAssistantMarkdown(message, text);
  } else {
    message.textContent = text;
  }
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

  const requestController = new AbortController();
  activeRequest = requestController;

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
      signal: requestController.signal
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
    if (activeRequest === requestController) {
      activeRequest = null;
      setLoading(false);
    }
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

  const kicker = document.createElement("p");
  kicker.className = "welcome-kicker";
  kicker.textContent = "GEMINI CHAT";

  const heading = document.createElement("h2");
  heading.textContent = "What would you like to explore?";

  const description = document.createElement("p");
  description.textContent = "Ask a question, work through an idea, or just get started.";

  welcome.append(kicker, heading, description);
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
