type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

function fill(node: Element, props: Props | null, children: Child[]): void {
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on") && typeof value === "function") node.addEventListener(name.slice(2), value as EventListener);
    else if (value === true) node.setAttribute(name, "");
    else node.setAttribute(name, String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
}

/** Text always goes in as a text node, so server data can never become markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  fill(node, props, children);
  return node;
}

export function s(tag: string, props: Props | null = null, ...children: Child[]): SVGElement {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  fill(node, props, children);
  return node;
}

const PATHS: Record<string, string> = {
  home: "M3 11.5 12 4l9 7.5M5.5 10v10h13V10M10 20v-5h4v5",
  monitoring: "M3 12h4l2.5-6 4 12 2.5-6H21",
  history: "M12 7v5l3.5 2M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4 4v4h4",
  medications: "M8.5 20a4.5 4.5 0 0 1-3.2-7.7l7-7a4.5 4.5 0 0 1 6.4 6.4l-7 7A4.5 4.5 0 0 1 8.5 20ZM9 8.7l6.3 6.3",
  profile: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20.5c.8-3.8 3.8-6 7.5-6s6.7 2.2 7.5 6",
  ok: "M5 12.5 10 17.5 19 7.5",
  check: "M5 12.5 10 17.5 19 7.5",
  urgent: "M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2L8.2 3ZM12 7.5v5.5M12 16.3v.2",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5.5M12 7.6v.2",
  invalid: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9 9l6 6M15 9l-6 6",
  empty: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 12h8",
  alert: "M12 4 2.8 20h18.4L12 4ZM12 10v4.5M12 17.3v.2",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.5V12l3 2",
  skip: "M6 12h12",
};

export function icon(name: string): SVGElement {
  return s("svg", { viewBox: "0 0 24 24", width: 24, height: 24, "aria-hidden": "true", focusable: "false", class: "icon" }, s("path", { d: PATHS[name] ?? "" }));
}

export function toast(message: string, kind: "ok" | "bad" = "ok"): void {
  const host = document.getElementById("toast");
  if (!host) return;
  const note = h("p", { class: `toast ${kind}` }, message);
  host.replaceChildren(note);
  setTimeout(() => note.remove(), 6000);
}

export function confirmBox(title: string, text: string, yes: string, no: string): Promise<boolean> {
  return new Promise((resolve) => {
    const box = h(
      "dialog",
      { "aria-labelledby": "confirm-title" },
      h("h2", { id: "confirm-title" }, title),
      h("p", null, text),
      h(
        "div",
        { class: "row" },
        h("button", { type: "button", class: "button plain", onclick: () => box.close("no") }, no),
        h("button", { type: "button", class: "button danger", onclick: () => box.close("yes") }, yes),
      ),
    );
    box.addEventListener("close", () => {
      box.remove();
      resolve(box.returnValue === "yes");
    });
    document.body.append(box);
    box.showModal();
  });
}
