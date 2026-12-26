export type Child = Node | string | number | null | undefined | false | Child[];

export type ElementProps = {
  class?: string;
  text?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  [attribute: string]: unknown;
};

/**
 * Minimal DOM builder. Text children are inserted as text nodes (never HTML),
 * so database values can never be interpreted as markup.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (key === "text" && typeof value === "string") {
      node.textContent = value;
      continue;
    }
    if (key === "class" && typeof value === "string") {
      node.className = value;
      continue;
    }
    if (key === "value" && typeof value === "string") {
      (node as unknown as { value: string }).value = value;
      continue;
    }
    if ((key === "checked" || key === "disabled") && value === true) {
      (node as unknown as Record<string, boolean>)[key] = true;
      continue;
    }
    if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      continue;
    }
    if (value === true) {
      node.setAttribute(key, "");
      continue;
    }
    node.setAttribute(key, String(value));
  }

  append(node, children);
  return node;
}

function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (Array.isArray(child)) {
      append(parent, child);
      continue;
    }
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(node: Node): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export function replace(node: Element, ...children: Child[]): void {
  clear(node);
  append(node, children);
}

/** Small inline icon drawn with SVG primitives — no external icon assets. */
export function icon(name: IconName, size = 16): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

export type IconName =
  | "dashboard"
  | "database"
  | "search"
  | "refresh"
  | "cube"
  | "layers"
  | "tag"
  | "info"
  | "close"
  | "chevronLeft"
  | "chevronRight"
  | "alert"
  | "sparkle";

const ICON_PATHS: Record<IconName, string[]> = {
  dashboard: ["M4 4h7v7H4z", "M13 4h7v4h-7z", "M13 10h7v10h-7z", "M4 13h7v7H4z"],
  database: [
    "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z",
    "M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6",
    "M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6",
  ],
  search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "M20 20l-4.2-4.2"],
  refresh: ["M20 12a8 8 0 1 1-2.3-5.6", "M20 4v5h-5"],
  cube: ["M12 3l8 4.5v9L12 21l-8-4.5v-9z", "M12 12l8-4.5", "M12 12v9", "M12 12L4 7.5"],
  layers: ["M12 3l9 5-9 5-9-5z", "M3 13l9 5 9-5", "M3 17l9 5 9-5"],
  tag: ["M4 5h9l7 7-8 8-8-8z", "M8.5 8.5h.01"],
  info: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 11v6", "M12 8h.01"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  chevronLeft: ["M14 6l-6 6 6 6"],
  chevronRight: ["M10 6l6 6-6 6"],
  alert: ["M12 4l9 16H3z", "M12 10v4", "M12 17h.01"],
  sparkle: ["M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"],
};
