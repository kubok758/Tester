const elements = {
  fileInput: document.querySelector("#fileInput"),
  dropZone: document.querySelector("#dropZone"),
  fileMeta: document.querySelector("#fileMeta"),
  fileMode: document.querySelector("#fileMode"),
  runButton: document.querySelector("#runButton"),
  stopButton: document.querySelector("#stopButton"),
  clearButton: document.querySelector("#clearButton"),
  codeEditor: document.querySelector("#codeEditor"),
  editorStatus: document.querySelector("#editorStatus"),
  stdinGroup: document.querySelector("#stdinGroup"),
  stdinInput: document.querySelector("#stdinInput"),
  previewFrame: document.querySelector("#previewFrame"),
  previewEmpty: document.querySelector("#previewEmpty"),
  previewTab: document.querySelector("#previewTab"),
  consoleTab: document.querySelector("#consoleTab"),
  previewPane: document.querySelector("#previewPane"),
  consolePane: document.querySelector("#consolePane"),
  consoleOutput: document.querySelector("#consoleOutput"),
  tabs: document.querySelectorAll(".tab"),
};

const state = {
  fileName: "",
  fileSize: 0,
  mode: "unknown",
  worker: null,
  running: false,
};

const ACCEPTED_MODES = new Set(["html", "python"]);

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value.toFixed(value >= 10 || exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

function detectMode(fileName, mimeType = "") {
  const lowerName = fileName.toLowerCase();
  const lowerMime = mimeType.toLowerCase();

  if (lowerName.endsWith(".html") || lowerName.endsWith(".htm") || lowerMime.includes("html")) {
    return "html";
  }

  if (lowerName.endsWith(".py") || lowerMime.includes("python")) {
    return "python";
  }

  return "unknown";
}

function modeLabel(mode) {
  if (mode === "html") return "HTML";
  if (mode === "python") return "Python";
  return "Неизвестно";
}

function setMode(mode) {
  state.mode = mode;
  elements.fileMode.textContent = mode === "unknown" ? "Нет файла" : modeLabel(mode);
  elements.fileMode.classList.toggle("pill--muted", mode === "unknown");
  elements.stdinGroup.hidden = mode !== "python";
}

function setStatus(text, variant = "default") {
  elements.editorStatus.textContent = text;
  elements.editorStatus.classList.toggle("pill--muted", variant === "muted");
}

function switchTab(target) {
  const isPreview = target === "preview";
  elements.previewPane.classList.toggle("is-active", isPreview);
  elements.consolePane.classList.toggle("is-active", !isPreview);

  elements.previewTab.classList.toggle("is-active", isPreview);
  elements.consoleTab.classList.toggle("is-active", !isPreview);
  elements.previewTab.setAttribute("aria-selected", String(isPreview));
  elements.consoleTab.setAttribute("aria-selected", String(!isPreview));
}

function clearConsole(message = "Консоль очищена.") {
  elements.consoleOutput.innerHTML = "";
  appendConsole("muted", message);
}

function appendConsole(type, text) {
  const line = document.createElement("div");
  line.className = `console-line console-line--${type}`;
  line.textContent = text;
  elements.consoleOutput.append(line);
  elements.consoleOutput.scrollTop = elements.consoleOutput.scrollHeight;
}

function clearPreview() {
  elements.previewFrame.removeAttribute("srcdoc");
  elements.previewEmpty.classList.remove("is-hidden");
}

function updateRunButtons() {
  const hasRunnableCode = ACCEPTED_MODES.has(state.mode) && elements.codeEditor.value.trim().length > 0;
  elements.runButton.disabled = !hasRunnableCode || state.running;
  elements.stopButton.disabled = !state.running;
}

function resetAll() {
  terminateWorker("Выполнение остановлено при очистке.");
  state.fileName = "";
  state.fileSize = 0;
  setMode("unknown");
  elements.fileInput.value = "";
  elements.codeEditor.value = "";
  elements.fileMeta.textContent = "Файл не выбран";
  elements.stdinInput.value = "";
  clearPreview();
  clearConsole("Консоль появится здесь после запуска Python или после console.log() в HTML.");
  setStatus("Готов");
  switchTab("preview");
  updateRunButtons();
}

async function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result ?? "")));
    reader.addEventListener("error", () => reject(reader.error ?? new Error("Не удалось прочитать файл.")));
    reader.readAsText(file);
  });
}

async function handleFile(file) {
  if (!file) return;

  const mode = detectMode(file.name, file.type);
  state.fileName = file.name;
  state.fileSize = file.size;
  setMode(mode);

  try {
    const text = await readFileAsText(file);
    elements.codeEditor.value = text;
    elements.fileMeta.textContent = `${file.name} · ${formatBytes(file.size)} · ${modeLabel(mode)}`;
    clearPreview();
    clearConsole("Файл загружен. Нажми «Запустить».");
    setStatus("Файл загружен");

    if (mode === "html") {
      switchTab("preview");
    } else {
      switchTab("console");
    }

    if (!ACCEPTED_MODES.has(mode)) {
      appendConsole("error", "Поддерживаются только .html, .htm и .py файлы.");
      setStatus("Неподдерживаемый файл", "muted");
    }
  } catch (error) {
    appendConsole("error", `Ошибка чтения файла: ${error.message || error}`);
    setStatus("Ошибка", "muted");
  } finally {
    updateRunButtons();
  }
}

function createHtmlBridge() {
  return `<script>
(() => {
  const safeStringify = (value) => {
    try {
      if (typeof value === "string") return value;
      if (value instanceof Error) return value.stack || value.message;
      const json = JSON.stringify(value, (_, item) =>
        typeof item === "bigint" ? item.toString() + "n" : item,
        2
      );
      return json === undefined ? String(value) : json;
    } catch (error) {
      return String(value);
    }
  };

  const send = (level, args) => {
    parent.postMessage({
      __htmlPythonRunner: true,
      level,
      message: Array.from(args).map(safeStringify).join(" ")
    }, "*");
  };

  ["log", "info", "warn", "error"].forEach((level) => {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      send(level, args);
      original(...args);
    };
  });

  console.clear = () => send("muted", ["console.clear()"]);

  window.addEventListener("error", (event) => {
    send("error", [event.message + " at " + event.filename + ":" + event.lineno + ":" + event.colno]);
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason && event.reason.stack ? event.reason.stack : event.reason;
    send("error", ["Unhandled promise rejection: " + safeStringify(reason)]);
  });
})();
<\/script>`;
}

function injectBridgeIntoHtml(html) {
  const bridge = createHtmlBridge();

  if (/<\/head\s*>/i.test(html)) {
    return html.replace(/<\/head\s*>/i, `${bridge}</head>`);
  }

  if (/<body[^>]*>/i.test(html)) {
    return html.replace(/<body[^>]*>/i, (match) => `${match}${bridge}`);
  }

  return `${bridge}${html}`;
}

function runHtml() {
  terminateWorker();
  const html = elements.codeEditor.value;
  clearConsole("HTML запущен. console.log(), console.warn() и ошибки появятся здесь.");
  elements.previewFrame.srcdoc = injectBridgeIntoHtml(html);
  elements.previewEmpty.classList.add("is-hidden");
  switchTab("preview");
  setStatus("HTML запущен");
  updateRunButtons();
}

function createPythonWorker() {
  const worker = new Worker(new URL("py-worker.js", document.baseURI), { name: "python-runner" });

  worker.addEventListener("message", (event) => {
    const { type, text, ok } = event.data || {};

    if (type === "status") appendConsole("status", `▶ ${text}`);
    if (type === "stdout") appendConsole("stdout", text);
    if (type === "stderr") appendConsole("stderr", text);
    if (type === "stdin") appendConsole("stdin", `stdin → ${text}`);
    if (type === "result") appendConsole("result", `↳ ${text}`);
    if (type === "error") appendConsole("error", text);

    if (type === "done") {
      state.running = false;
      setStatus(ok ? "Готово" : "Ошибка", ok ? "default" : "muted");
      updateRunButtons();
    }
  });

  worker.addEventListener("error", (event) => {
    appendConsole("error", `Worker error: ${event.message}`);
    state.running = false;
    state.worker = null;
    setStatus("Ошибка", "muted");
    updateRunButtons();
  });

  return worker;
}

function runPython() {
  if (state.running) {
    terminateWorker("Предыдущий Python запуск остановлен.");
  }

  switchTab("console");
  clearConsole("Запускаю Python. Первый запуск может занять немного времени из-за загрузки runtime.");

  state.running = true;
  setStatus("Python запускается");
  updateRunButtons();

  if (!state.worker) {
    state.worker = createPythonWorker();
  }

  state.worker.postMessage({
    type: "run",
    code: elements.codeEditor.value,
    fileName: state.fileName || "main.py",
    stdin: elements.stdinInput.value,
  });
}

function terminateWorker(message = "Выполнение остановлено.") {
  if (!state.worker) return;
  state.worker.terminate();
  state.worker = null;
  state.running = false;
  appendConsole("warn", message);
  setStatus("Остановлено", "muted");
  updateRunButtons();
}

function runCurrentFile() {
  if (state.mode === "html") runHtml();
  if (state.mode === "python") runPython();
}

function preventDefaults(event) {
  event.preventDefault();
  event.stopPropagation();
}

["dragenter", "dragover", "dragleave", "drop"].forEach((eventName) => {
  elements.dropZone.addEventListener(eventName, preventDefaults);
});

["dragenter", "dragover"].forEach((eventName) => {
  elements.dropZone.addEventListener(eventName, () => elements.dropZone.classList.add("is-dragover"));
});

["dragleave", "drop"].forEach((eventName) => {
  elements.dropZone.addEventListener(eventName, () => elements.dropZone.classList.remove("is-dragover"));
});

elements.dropZone.addEventListener("drop", (event) => {
  const file = event.dataTransfer.files?.[0];
  handleFile(file);
});

elements.fileInput.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  handleFile(file);
});

elements.codeEditor.addEventListener("input", () => {
  setStatus("Изменено");
  updateRunButtons();
});

elements.runButton.addEventListener("click", runCurrentFile);
elements.stopButton.addEventListener("click", () => terminateWorker("Python выполнение остановлено пользователем."));
elements.clearButton.addEventListener("click", resetAll);

elements.tabs.forEach((tab) => {
  tab.addEventListener("click", () => switchTab(tab.dataset.target));
});

window.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.__htmlPythonRunner !== true) return;
  appendConsole(data.level || "log", data.message || "");
});

resetAll();
