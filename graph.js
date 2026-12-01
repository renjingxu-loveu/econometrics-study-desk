const SVG_NS = "http://www.w3.org/2000/svg";
const VIEWS = new WeakMap();
const CHAPTER_TONES = {
  4: { accent: "#174c3f", pale: "#e5f1e8", strong: "#b9d4c0" },
  5: { accent: "#8b4f2d", pale: "#faeee3", strong: "#d8a17a" },
  6: { accent: "#426582", pale: "#e9f1f8", strong: "#a9bdd1" },
  7: { accent: "#6c5692", pale: "#f0ebf8", strong: "#bdafd5" },
};
const PREVIOUS_LABEL = "前置知识";
const BOX_HEIGHT = 69;
const BOARD_WIDTH = 950;
let mapNumber = 0;

function html(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value) node.textContent = value;
  return node;
}

function svg(tag, attrs = {}, value) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([key, attrValue]) => node.setAttribute(key, attrValue));
  if (value) node.textContent = value;
  return node;
}

function graphModel(chapters, relationships) {
  const byId = new Map();
  chapters.forEach((chapter) => {
    chapter.topics.forEach((topic) => byId.set(String(topic.id), {
      ...topic,
      id: String(topic.id),
      chapter: String(chapter.id),
    }));
  });
  const keyedEdges = new Map();
  const add = (edge) => {
    const from = String(edge.from);
    const to = String(edge.to);
    if (from !== to && byId.has(from) && byId.has(to)) {
      keyedEdges.set(`${from}:${to}`, { from, to, label: edge.label || PREVIOUS_LABEL });
    }
  };
  byId.forEach((topic) => {
    (topic.prerequisites || []).forEach((id) => add({ from: id, to: topic.id }));
  });
  relationships.forEach(add);
  return { byId, edges: [...keyedEdges.values()] };
}

function makeSvg(title, description, width, height) {
  const id = `study-map-${++mapNumber}`;
  const map = svg("svg", {
    class: "sg-map",
    viewBox: `0 0 ${width} ${height}`,
    role: "group",
    "aria-labelledby": `${id}-title ${id}-desc`,
  });
  map.append(svg("title", { id: `${id}-title` }, title));
  map.append(svg("desc", { id: `${id}-desc` }, description));
  const defs = svg("defs");
  for (const [suffix, fill] of [["quiet", "#9eafa4"], ["focus", "#2f7058"]]) {
    const arrow = svg("marker", {
      id: `${id}-${suffix}`, viewBox: "0 0 8 8", refX: 7, refY: 4,
      markerWidth: 8, markerHeight: 8, orient: "auto", markerUnits: "userSpaceOnUse",
    });
    arrow.append(svg("path", { d: "M 0 0 L 8 4 L 0 8 Z", fill }));
    defs.append(arrow);
  }
  map.append(defs);
  return { map, id };
}

function onAction(node, callback) {
  node.addEventListener("click", callback);
  node.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      callback();
    }
  });
}

function wrapTitle(title, limit) {
  const characters = [...title];
  const lines = [];
  let current = "";
  let length = 0;
  for (const char of characters) {
    const units = /[\u0000-\u007f]/.test(char) ? 0.53 : 1;
    if (length + units > limit && current) {
      lines.push(current.trim());
      if (lines.length === 2) return [lines[0], lines[1].trimEnd() + "…"];
      current = "";
      length = 0;
    }
    current += char;
    length += units;
  }
  if (current) lines.push(current.trim());
  return lines;
}

function paintNode(map, { topic, box, active, done, action, caption }, onPreview) {
  const { x, y, width, height } = box;
  const tone = CHAPTER_TONES[topic.chapter] || CHAPTER_TONES[4];
  const accessibleTitle = `${topic.id} ${topic.title}${done ? "，已完成" : ""}`;
  const node = svg("g", {
    class: `sg-map-node${active ? " sg-map-node-active" : ""}`,
    tabindex: "0",
    role: "button",
    transform: `translate(${x},${y})`,
    "aria-label": accessibleTitle,
  });
  node.style.setProperty("--sg-tone", tone.accent);
  node.style.setProperty("--sg-tint", tone.pale);
  node.style.setProperty("--sg-border", tone.strong);
  node.append(
    svg("title", {}, accessibleTitle),
    svg("rect", { width, height, rx: 12, class: "sg-node-body" }),
    svg("text", { x: 14, y: 22, class: "sg-node-caption" }, caption || topic.id),
  );
  const title = svg("text", { x: 14, y: 42, class: "sg-node-title" });
  wrapTitle(topic.title, (width - 28) / 14).forEach((line, index) => {
    title.append(svg("tspan", { x: 14, dy: index ? 17 : 0 }, line));
  });
  node.append(title);
  if (done) {
    node.append(
      svg("circle", { cx: width - 17, cy: 16, r: 8, class: "sg-done-bg" }),
      svg("path", {
        d: `M ${width - 20.5} 16 l 2.2 2.2 l 4.6 -4.6`,
        class: "sg-done-check",
        "aria-hidden": "true",
      }),
    );
  }
  onAction(node, action);
  if (onPreview) node.addEventListener("focus", onPreview);
  map.append(node);
  return node;
}

function localRanks(ids, edges) {
  const ranks = new Map(ids.map((id) => [id, 0]));
  const parents = new Map(ids.map((id) => [id, []]));
  for (const edge of edges) parents.get(edge.to).push(edge.from);
  const visited = new Set();
  function findRank(id, visiting) {
    if (visited.has(id)) return ranks.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const rank = Math.max(0, ...parents.get(id).map((parent) => findRank(parent, visiting) + 1));
    visiting.delete(id);
    visited.add(id);
    ranks.set(id, rank);
    return rank;
  }
  ids.forEach((id) => findRank(id, new Set()));
  return ranks;
}

function topicBoxes(topics, local, external) {
  const ranks = localRanks(topics.map(({ id }) => id), local);
  const maxRank = Math.max(0, ...ranks.values());
  const cols = Math.min(5, maxRank + 1);
  const columns = Array.from({ length: cols }, () => []);
  for (const topic of topics) {
    const column = maxRank === 0 ? 0 : Math.round(ranks.get(topic.id) * (cols - 1) / maxRank);
    columns[column].push(topic.id);
  }
  const rows = Math.max(1, ...columns.map((ids) => ids.length));
  const boxWidth = Math.min(177, Math.floor((BOARD_WIDTH - 56 - 34 * (cols - 1)) / cols));
  const strideX = cols === 1 ? 0 : (BOARD_WIDTH - 56 - boxWidth) / (cols - 1);
  const strideY = BOX_HEIGHT + 26;
  const mainHeight = 44 + rows * strideY;
  const boxes = new Map();
  columns.forEach((ids, column) => {
    ids.forEach((id, row) => {
      const x = cols === 1 ? (BOARD_WIDTH - boxWidth) / 2 : 28 + column * strideX;
      const y = 26 + (row + (rows - ids.length) / 2) * strideY;
      boxes.set(id, { x, y, width: boxWidth, height: BOX_HEIGHT });
    });
  });
  external.forEach((id, index) => {
    const width = 177;
    const x = (BOARD_WIDTH - 56) * (index + 0.5) / external.length + 28 - width / 2;
    boxes.set(id, { x, y: mainHeight + 29, width, height: BOX_HEIGHT, external: true });
  });
  return { boxes, mainHeight, height: mainHeight + (external.length ? 122 : 0) };
}

function pathBetween(from, to) {
  if (from.external || to.external) {
    const x1 = from.x + from.width / 2;
    const x2 = to.x + to.width / 2;
    const downward = from.y < to.y;
    const y1 = from.y + (downward ? from.height : 0);
    const y2 = to.y + (downward ? 0 : to.height);
    const middle = (y1 + y2) / 2;
    return `M ${x1} ${y1} C ${x1} ${middle}, ${x2} ${middle}, ${x2} ${y2}`;
  }
  const y1 = from.y + from.height / 2;
  const y2 = to.y + to.height / 2;
  if (from.x === to.x) {
    const x = from.x + from.width;
    return `M ${x} ${y1} C ${x + 29} ${y1}, ${x + 29} ${y2}, ${x} ${y2}`;
  }
  const forward = from.x < to.x;
  const x1 = from.x + (forward ? from.width : 0);
  const x2 = to.x + (forward ? 0 : to.width);
  const middle = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${middle} ${y1}, ${middle} ${y2}, ${x2} ${y2}`;
}

function appendEdge(map, id, boxes, edge, { linked = false, cross = false } = {}) {
  const path = svg("path", {
    class: `sg-edge${linked ? " sg-edge-linked" : ""}${cross ? " sg-edge-cross" : ""}`,
    d: pathBetween(boxes.get(edge.from), boxes.get(edge.to)),
    "marker-end": `url(#${id}-${linked ? "focus" : "quiet"})`,
    "aria-hidden": "true",
  });
  path.append(svg("title", {}, edge.label));
  map.append(path);
  return path;
}

function externalTopics(model, within) {
  const weights = new Map();
  for (const edge of model.edges) {
    const incoming = !within.has(edge.from) && within.has(edge.to);
    const outgoing = within.has(edge.from) && !within.has(edge.to);
    const id = incoming ? edge.from : edge.to;
    if (incoming || outgoing) {
      weights.set(id, (weights.get(id) || 0) + (edge.label === PREVIOUS_LABEL ? 1 : 2));
    }
  }
  return [...weights]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN", { numeric: true }))
    .slice(0, 4)
    .map(([id]) => id);
}

function drawChapter(chapter, model, state, focusId, onChoose, onPreview) {
  const topics = chapter.topics.map((topic) => model.byId.get(String(topic.id)));
  const within = new Set(topics.map((topic) => topic.id));
  const local = model.edges.filter(({ from, to }) => within.has(from) && within.has(to));
  const external = externalTopics(model, within);
  const { boxes, mainHeight, height } = topicBoxes(topics, local, external);
  const { map, id } = makeSvg(
    `第 ${chapter.id} 章 ${chapter.title}`,
    "从左到右阅读知识依赖关系。使用 Tab 聚焦知识点，Enter 打开学习内容。",
    BOARD_WIDTH,
    height,
  );
  if (external.length) {
    map.append(
      svg("line", { x1: 24, x2: 926, y1: mainHeight + 5, y2: mainHeight + 5, class: "sg-divider" }),
      svg("text", { x: 26, y: mainHeight + 21, class: "sg-section-caption" }, "跨章联系"),
    );
  }
  for (const edge of model.edges) {
    if (!boxes.has(edge.from) || !boxes.has(edge.to)) continue;
    const cross = !within.has(edge.from) || !within.has(edge.to);
    if (cross && !within.has(edge.from) && !within.has(edge.to)) continue;
    appendEdge(map, id, boxes, edge, { linked: edge.from === focusId || edge.to === focusId, cross });
  }
  for (const [topicId, box] of boxes) {
    paintNode(map, {
      topic: model.byId.get(topicId),
      box,
      active: topicId === focusId,
      done: !!state.topics?.[topicId]?.done,
      action: () => onChoose(topicId),
    }, () => onPreview(topicId));
  }
  return map;
}

function drawOverview(chapters, model, state, chooseChapter) {
  const { map, id } = makeSvg(
    "计量经济学课程关系",
    "四章的关键联系从左到右显示。选择任意章节查看其图谱。",
    BOARD_WIDTH,
    220,
  );
  const width = Math.min(178, Math.floor((BOARD_WIDTH - 56) / chapters.length - 12));
  const stride = chapters.length > 1 ? (BOARD_WIDTH - 56 - width) / (chapters.length - 1) : 0;
  const boxes = new Map();
  chapters.forEach((chapter, i) => boxes.set(String(chapter.id), {
    x: 28 + i * stride, y: 99, width, height: 80,
  }));
  const chapterEdges = new Set();
  for (const edge of model.edges) {
    const from = model.byId.get(edge.from).chapter;
    const to = model.byId.get(edge.to).chapter;
    if (from === to || chapterEdges.has(`${from}:${to}`)) continue;
    chapterEdges.add(`${from}:${to}`);
    const a = boxes.get(from);
    const b = boxes.get(to);
    if (Math.abs(a.x - b.x) <= stride + 1) {
      appendEdge(map, id, boxes, { from, to, label: edge.label }, { linked: true });
    } else {
      const x1 = a.x + a.width / 2;
      const x2 = b.x + b.width / 2;
      const yBend = Math.abs(x2 - x1) > 2 * stride + 1 ? 4 : 22;
      map.append(svg("path", {
        class: "sg-edge sg-edge-cross",
        d: `M ${x1} 99 C ${x1} ${yBend}, ${x2} ${yBend}, ${x2} 99`,
        "marker-end": `url(#${id}-quiet)`,
        "aria-hidden": "true",
      }));
    }
  }
  for (const chapter of chapters) {
    const chapterId = String(chapter.id);
    const completed = chapter.topics.filter(({ id: topicId }) => state.topics?.[topicId]?.done).length;
    paintNode(map, {
      topic: { id: `第 ${chapter.id} 章`, chapter: chapterId, title: chapter.title },
      box: boxes.get(chapterId),
      caption: `第 ${chapter.id} 章 · ${completed}/${chapter.topics.length}`,
      done: !!chapter.topics.length && completed === chapter.topics.length,
      action: () => chooseChapter(chapterId),
    });
  }
  return map;
}

function paintDetails(panel, model, id, state, onSelect) {
  panel.replaceChildren();
  const node = model.byId.get(id);
  if (!node) {
    panel.append(html("p", "sg-note", "选择一章查看具体知识点及前后关系。"));
    return;
  }
  const head = html("div", "sg-detail-head");
  const title = html("h3", "sg-detail-title", `${node.id} ${node.title}`);
  const status = html("span", "sg-status", state.topics?.[id]?.done ? "已完成" : "未完成");
  head.append(title, status);
  panel.append(head);
  const grid = html("div", "sg-detail-grid");
  for (const [label, outward] of [["前置知识", false], ["后续联系", true]]) {
    const column = html("div", "sg-detail-column");
    column.append(html("h4", "sg-detail-label", label));
    const relevant = model.edges.filter((edge) => (outward ? edge.from : edge.to) === id);
    if (!relevant.length) column.append(html("p", "sg-note", "此处无关联节点。"));
    for (const edge of relevant) {
      const other = model.byId.get(outward ? edge.to : edge.from);
      const action = html("button", "sg-detail-target");
      action.type = "button";
      action.append(html("span", "sg-detail-link", `${other.id} ${other.title}`));
      if (edge.label !== PREVIOUS_LABEL) action.append(html("small", "sg-edge-description", edge.label));
      action.addEventListener("click", () => onSelect(other.id));
      column.append(action);
    }
    grid.append(column);
  }
  panel.append(grid);
}

export function renderGraph(container, {
  chapters, relationships = [], state = {}, selected, onSelect = () => {},
}) {
  if (!container || !Array.isArray(chapters) || !chapters.length) return;
  const model = graphModel(chapters, relationships);
  const chosenId = String(selected ?? "");
  const previous = VIEWS.get(container);
  const selectedChapter = model.byId.get(chosenId)?.chapter;
  const view = {
    previousSelection: chosenId,
    chapter: previous && previous.previousSelection === chosenId
      ? previous.chapter
      : selectedChapter || String(chapters[0].id),
    focusId: chosenId,
  };
  VIEWS.set(container, view);
  const shell = html("section", "study-graph");
  shell.setAttribute("aria-label", "教材知识图谱");
  const tabs = html("div", "sg-tabs");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", "图谱查看范围");
  const board = html("div", "sg-board");
  board.tabIndex = 0;
  board.setAttribute("aria-label", "关系图区域，窄屏可横向滚动");
  const legend = html("div", "sg-legend");
  legend.append(
    html("span", "sg-legend-prereq", "前置或推导关系"),
    html("span", "sg-legend-cross", "跨章联系"),
    html("span", "sg-legend-done", "已完成"),
  );
  const details = html("div", "sg-details");
  const buttons = new Map();
  const choose = (id) => {
    view.focusId = id;
    paintDetails(details, model, id, state, choose);
    onSelect(id);
  };
  const chooseChapter = (id) => {
    view.chapter = id;
    redraw();
  };
  for (const [id, label] of [["overview", "全卷概览"], ...chapters.map(
    (chapter) => [String(chapter.id), `第 ${chapter.id} 章`],
  )]) {
    const tab = html("button", "sg-tab", label);
    tab.type = "button";
    tab.addEventListener("click", () => chooseChapter(id));
    buttons.set(id, tab);
    tabs.append(tab);
  }
  function redraw() {
    for (const [id, tab] of buttons) tab.setAttribute("aria-pressed", id === view.chapter);
    if (view.chapter === "overview") {
      board.replaceChildren(drawOverview(chapters, model, state, chooseChapter));
      paintDetails(details, model, "", state, choose);
      return;
    }
    const chapter = chapters.find(({ id }) => String(id) === view.chapter) || chapters[0];
    const focusId = model.byId.get(view.focusId)?.chapter === String(chapter.id)
      ? view.focusId
      : String(chapter.topics[0]?.id ?? "");
    const preview = (id) => paintDetails(details, model, id, state, choose);
    board.replaceChildren(drawChapter(chapter, model, state, focusId, choose, preview));
    preview(focusId);
  }
  shell.append(tabs, board, legend, details);
  container.replaceChildren(shell);
  redraw();
}
