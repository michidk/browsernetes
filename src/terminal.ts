import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";

export function createTerminal(host: HTMLElement): Terminal {
  const terminal = new Terminal({
    fontFamily: "ui-monospace,SFMono-Regular,Consolas,monospace",
    fontSize: 13,
    theme: { background: "#162638", foreground: "#e4edf7", cursor: "#86baff" },
    cursorBlink: true,
    scrollback: 10000,
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(search);
  terminal.loadAddon(new WebLinksAddon());
  const toolbar = document.createElement("div");
  toolbar.className = "terminal-tools";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Terminal controls");
  const query = document.createElement("input");
  query.type = "search";
  query.placeholder = "Find in terminal";
  query.setAttribute("aria-label", "Find in terminal");
  const feedback = document.createElement("span");
  feedback.className = "terminal-feedback";
  feedback.setAttribute("role", "status");
  const find = (backward = false) => {
    if (!query.value) {
      search.clearDecorations();
      feedback.textContent = "";
      return;
    }
    const found = backward
      ? search.findPrevious(query.value)
      : search.findNext(query.value);
    feedback.textContent = found ? "" : "No matches";
  };
  query.oninput = () => find();
  query.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      find(event.shiftKey);
    }
    if (event.key === "Escape") {
      query.value = "";
      search.clearDecorations();
      feedback.textContent = "";
      terminal.focus();
    }
  };
  const button = (label: string, title: string, action: () => void) => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.title = title;
    element.onclick = action;
    toolbar.append(element);
    return element;
  };
  toolbar.append(query);
  button("Previous", "Previous match · Shift+Enter", () => find(true));
  button("Next", "Next match · Enter", () => find());
  const copy = async () => {
    if (!terminal.hasSelection()) return;
    try {
      await navigator.clipboard.writeText(terminal.getSelection());
      feedback.textContent = "Copied";
    } catch {
      feedback.textContent =
        "Use your browser's copy shortcut for the selection.";
    }
  };
  const copyButton = button(
    "Copy",
    "Copy selection · Ctrl+Shift+C",
    () => void copy(),
  );
  copyButton.disabled = true;
  terminal.onSelectionChange(() => {
    copyButton.disabled = !terminal.hasSelection();
  });
  button("Paste", "Paste clipboard · Ctrl+Shift+V", () => {
    void navigator.clipboard
      .readText()
      .then((text) => {
        terminal.paste(text);
        terminal.focus();
        feedback.textContent = "";
      })
      .catch(() => {
        feedback.textContent =
          "Focus the terminal and use your browser's paste shortcut.";
        terminal.focus();
      });
  });
  button("Clear", "Clear scrollback", () => {
    terminal.clear();
    terminal.focus();
  });
  terminal.onData(() => {
    feedback.textContent = "";
  });
  toolbar.append(feedback);
  host.before(toolbar);
  terminal.open(host);
  fit.fit();
  new ResizeObserver(() => fit.fit()).observe(host);
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown" || !event.ctrlKey || !event.shiftKey)
      return true;
    if (event.code === "KeyC" && terminal.hasSelection()) {
      void copy();
      return false;
    }
    if (event.code === "KeyF") {
      query.focus();
      query.select();
      return false;
    }
    return true;
  });
  return terminal;
}
