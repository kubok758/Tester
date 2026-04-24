const PYODIDE_VERSION = "0.29.3";
const PYODIDE_BASE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

let pyodideReadyPromise = null;
let pyodide = null;

function post(type, payload = {}) {
  self.postMessage({ type, ...payload });
}

function safeFileName(fileName) {
  const cleaned = String(fileName || "main.py")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .trim();
  return cleaned || "main.py";
}

function formatError(error) {
  if (!error) return "Неизвестная ошибка.";
  if (error.message) return error.message;
  return String(error);
}

class StdinHandler {
  constructor(stdinText) {
    this.lines = stdinText ? String(stdinText).split(/\r?\n/) : [];
    this.index = 0;
    this.isatty = false;
  }

  stdin() {
    if (this.index >= this.lines.length) return undefined;
    const line = this.lines[this.index++];
    post("stdin", { text: line });
    return line;
  }
}

async function loadRuntime() {
  if (!pyodideReadyPromise) {
    post("status", { text: "Загружаю Pyodide runtime…" });
    importScripts(`${PYODIDE_BASE_URL}pyodide.js`);
    pyodideReadyPromise = loadPyodide({ indexURL: PYODIDE_BASE_URL });
  }

  pyodide = await pyodideReadyPromise;
  return pyodide;
}

async function prepareFileSystem(runtime, fileName, code) {
  const runnerDir = "/home/pyodide/html-python-runner";
  runtime.FS.mkdirTree(runnerDir);
  runtime.FS.chdir(runnerDir);
  runtime.FS.writeFile(`${runnerDir}/${fileName}`, code, { encoding: "utf8" });
}

async function runPython({ code, fileName, stdin }) {
  const runtime = await loadRuntime();
  const cleanedFileName = safeFileName(fileName);

  runtime.setStdout({
    batched: (text) => post("stdout", { text }),
  });

  runtime.setStderr({
    batched: (text) => post("stderr", { text }),
  });

  runtime.setStdin(new StdinHandler(stdin));

  await prepareFileSystem(runtime, cleanedFileName, code);

  try {
    post("status", { text: "Проверяю и подгружаю импорты…" });
    await runtime.loadPackagesFromImports(code, {
      messageCallback: (message) => post("status", { text: message }),
      errorCallback: (message) => post("stderr", { text: message }),
    });
  } catch (error) {
    post("stderr", {
      text: `Не удалось автоматически загрузить некоторые импорты: ${formatError(error)}`,
    });
  }

  runtime.globals.set("__runner_file_name", cleanedFileName);
  post("status", { text: `Запускаю ${cleanedFileName}…` });

  const result = await runtime.runPythonAsync(`
import importlib
import os
import runpy
import sys

os.chdir('/home/pyodide/html-python-runner')
importlib.invalidate_caches()
sys.argv = [__runner_file_name]
runpy.run_path(__runner_file_name, run_name='__main__')
`);

  if (result !== undefined && result !== null) {
    post("result", { text: String(result) });
  }
}

self.addEventListener("message", async (event) => {
  const payload = event.data || {};
  if (payload.type !== "run") return;

  try {
    await runPython(payload);
    post("done", { ok: true });
  } catch (error) {
    post("error", { text: formatError(error) });
    post("done", { ok: false });
  }
});
