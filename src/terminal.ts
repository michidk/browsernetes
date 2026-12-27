import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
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
  terminal.loadAddon(fit);
  terminal.loadAddon(new WebLinksAddon());
  terminal.open(host);
  fit.fit();
  new ResizeObserver(() => fit.fit()).observe(host);
  terminal.attachCustomKeyEventHandler((event) => {
    if (
      event.type === "keydown" &&
      event.ctrlKey &&
      event.shiftKey &&
      event.code === "KeyC" &&
      terminal.hasSelection()
    ) {
      void navigator.clipboard.writeText(terminal.getSelection());
      return false;
    }
    return true;
  });
  return terminal;
}
