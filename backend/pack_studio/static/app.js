const query = new URLSearchParams(window.location.search);
const queryToken = query.get("token") || "";
if (queryToken) window.sessionStorage.setItem("chgka_pack_studio_token", queryToken);
const token = queryToken || window.sessionStorage.getItem("chgka_pack_studio_token") || "";
window.history.replaceState(null, "", window.location.pathname);

const elements = {
  sourcePath: document.querySelector("#sourcePath"),
  outputPath: document.querySelector("#outputPath"),
  progressText: document.querySelector("#progressText"),
  progressBar: document.querySelector("#progressBar"),
  assetCount: document.querySelector("#assetCount"),
  budgetCard: document.querySelector("#budgetCard"),
  budgetTotal: document.querySelector("#budgetTotal"),
  budgetTransfer: document.querySelector("#budgetTransfer"),
  budgetLargest: document.querySelector("#budgetLargest"),
  budgetStatus: document.querySelector("#budgetStatus"),
  assetList: document.querySelector("#assetList"),
  assetKind: document.querySelector("#assetKind"),
  assetPath: document.querySelector("#assetPath"),
  assetContext: document.querySelector("#assetContext"),
  profileButtons: document.querySelector("#profileButtons"),
  emptyState: document.querySelector("#emptyState"),
  sideView: document.querySelector("#sideView"),
  singleView: document.querySelector("#singleView"),
  metricsCard: document.querySelector("#metricsCard"),
  originalMetrics: document.querySelector("#originalMetrics"),
  candidateLabel: document.querySelector("#candidateLabel"),
  candidateMetrics: document.querySelector("#candidateMetrics"),
  savingMetric: document.querySelector("#savingMetric"),
  decisionCard: document.querySelector("#decisionCard"),
  decisionHint: document.querySelector("#decisionHint"),
  keepOriginal: document.querySelector("#keepOriginal"),
  acceptCandidate: document.querySelector("#acceptCandidate"),
  buildTitle: document.querySelector("#buildTitle"),
  buildStatus: document.querySelector("#buildStatus"),
  buildButton: document.querySelector("#buildButton"),
  fullscreenButton: document.querySelector("#fullscreenButton"),
  exitFullscreenButton: document.querySelector("#exitFullscreenButton"),
  viewer: document.querySelector("#viewer"),
};

let project = null;
let selectedId = null;
let selectedProfile = "careful";
let filter = "all";
let mode = "side";
let zoom = "fit";
let sliderPosition = 50;
let blinkTimer = null;
let syncingScroll = false;

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Pack-Studio-Token": token,
      ...(options.headers || {}),
    },
  });
  let body = null;
  try {
    body = await response.json();
  } catch (_error) {
    body = null;
  }
  if (!response.ok) {
    throw new Error(body?.detail || `HTTP ${response.status}`);
  }
  return body;
}

function imageUrl(assetId, variant, diff = false) {
  const suffix = diff ? "/diff" : "";
  return `/api/assets/${encodeURIComponent(assetId)}/${encodeURIComponent(variant)}${suffix}?token=${encodeURIComponent(token)}`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 ** 2).toFixed(2)} МБ`;
}

function metricsText(metrics) {
  return `${metrics.width}×${metrics.height} · ${formatBytes(metrics.bytes)}`;
}

function roleText(roles) {
  if (roles.includes("question") && roles.includes("author")) return "Вопрос · автор";
  return roles.includes("question") ? "Изображение вопроса" : "Фото автора";
}

function currentAsset() {
  return project?.assets.find((asset) => asset.id === selectedId) || null;
}

function filteredAssets() {
  if (!project) return [];
  if (filter === "pending") return project.assets.filter((asset) => !asset.decision);
  if (filter === "question") return project.assets.filter((asset) => asset.roles.includes("question"));
  if (filter === "author") return project.assets.filter((asset) => asset.roles.includes("author"));
  return project.assets;
}

function renderHeader() {
  elements.sourcePath.textContent = project.source;
  elements.sourcePath.title = project.source;
  elements.outputPath.textContent = project.output;
  elements.outputPath.title = project.output;
  elements.progressText.textContent = `${project.reviewed} / ${project.total}`;
  elements.progressBar.style.width = `${project.total ? (project.reviewed / project.total) * 100 : 100}%`;
  elements.assetCount.textContent = project.total;
}

function formatTransferSeconds(seconds) {
  if (seconds < 60) return `${seconds.toFixed(1)} с`;
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60);
  return `${minutes} мин ${remainder} с`;
}

function renderBudget() {
  const budget = project.budget;
  elements.budgetTotal.textContent = formatBytes(budget.total_bytes);
  elements.budgetTransfer.textContent = `≈ ${formatTransferSeconds(budget.transfer_seconds_at_1_mbps)} при 1 Мбит/с`;
  elements.budgetLargest.textContent = budget.largest_asset
    ? `Максимум: ${budget.largest_asset.path} · ${formatBytes(budget.largest_asset.bytes)}`
    : "В паке нет изображений";

  const largeAssets = budget.warnings.find((warning) => warning.code === "large_assets");
  const largePack = budget.warnings.some((warning) => warning.code === "large_pack");
  const warnings = [];
  if (largeAssets) warnings.push(`файлов тяжелее 1 МБ: ${largeAssets.count}`);
  if (largePack) warnings.push("общий размер выше 10 МБ");
  elements.budgetCard.classList.toggle("warning", warnings.length > 0);
  elements.budgetStatus.textContent = warnings.length > 0
    ? `Предупреждение: ${warnings.join("; ")}. Сборка не блокируется.`
    : "Размеры в пределах стартового бюджета.";
}

function renderAssetList() {
  elements.assetList.replaceChildren();
  const assets = filteredAssets();
  if (!assets.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "В этом фильтре ничего нет.";
    elements.assetList.append(empty);
    return;
  }
  for (const asset of assets) {
    const button = document.createElement("button");
    button.className = `asset-item${asset.id === selectedId ? " active" : ""}${asset.decision ? " reviewed" : ""}`;
    button.type = "button";
    button.dataset.assetId = asset.id;

    const state = document.createElement("span");
    state.className = "asset-state";
    state.textContent = asset.decision ? "✓" : "·";

    const body = document.createElement("span");
    const name = document.createElement("span");
    name.className = "asset-name";
    name.textContent = asset.path;
    const meta = document.createElement("span");
    meta.className = "asset-meta";
    meta.textContent = `${roleText(asset.roles)} · ${formatBytes(asset.original.bytes)}`;
    body.append(name, meta);
    button.append(state, body);
    button.addEventListener("click", () => selectAsset(asset.id));
    elements.assetList.append(button);
  }
}

function renderProfiles(asset) {
  elements.profileButtons.replaceChildren();
  for (const [profile, variant] of Object.entries(asset.variants)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.profile = profile;
    button.className = selectedProfile === profile ? "active" : "";
    button.textContent = variant.label;
    if (profile === asset.recommended) {
      const badge = document.createElement("span");
      badge.className = "recommendation-pill";
      badge.textContent = "рекомендуем";
      button.append(badge);
    }
    button.addEventListener("click", () => {
      selectedProfile = profile;
      renderWorkspace();
    });
    elements.profileButtons.append(button);
  }
}

function setActiveControls() {
  document.querySelectorAll("#modeButtons button").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === mode);
  });
  document.querySelectorAll("#zoomButtons button").forEach((button) => {
    button.classList.toggle("active", button.dataset.zoom === zoom);
  });
}

function canvasMarkup(source) {
  const canvas = document.createElement("div");
  canvas.className = "image-canvas";
  const image = document.createElement("img");
  image.src = source;
  image.alt = "";
  image.draggable = false;
  canvas.append(image);
  return canvas;
}

function updateCanvasSizes() {
  const asset = currentAsset();
  if (!asset) return;
  document.querySelectorAll(".image-canvas").forEach((canvas) => {
    const scroll = canvas.closest(".stage-scroll");
    if (!scroll) return;
    let scale;
    if (zoom === "fit") {
      scale = Math.min(
        Math.max(0.05, (scroll.clientWidth - 24) / asset.original.width),
        Math.max(0.05, (scroll.clientHeight - 24) / asset.original.height),
      );
    } else {
      scale = Number(zoom);
    }
    canvas.style.width = `${Math.max(1, Math.round(asset.original.width * scale))}px`;
    canvas.style.height = `${Math.max(1, Math.round(asset.original.height * scale))}px`;
  });
}

function syncSideScroll() {
  const panes = [...elements.sideView.querySelectorAll(".stage-scroll")];
  if (panes.length !== 2) return;
  for (const [source, target] of [[panes[0], panes[1]], [panes[1], panes[0]]]) {
    source.addEventListener("scroll", () => {
      if (syncingScroll) return;
      syncingScroll = true;
      const horizontal = source.scrollWidth - source.clientWidth;
      const vertical = source.scrollHeight - source.clientHeight;
      const targetHorizontal = target.scrollWidth - target.clientWidth;
      const targetVertical = target.scrollHeight - target.clientHeight;
      target.scrollLeft = horizontal > 0 ? (source.scrollLeft / horizontal) * targetHorizontal : 0;
      target.scrollTop = vertical > 0 ? (source.scrollTop / vertical) * targetVertical : 0;
      requestAnimationFrame(() => { syncingScroll = false; });
    });
  }
}

function renderSide(asset) {
  const grid = document.createElement("div");
  grid.className = "side-grid";
  const variants = [
    ["Оригинал", imageUrl(asset.id, "original")],
    [asset.variants[selectedProfile].label, imageUrl(asset.id, selectedProfile)],
  ];
  for (const [labelText, source] of variants) {
    const pane = document.createElement("div");
    pane.className = "image-pane";
    const label = document.createElement("span");
    label.className = "image-label";
    label.textContent = labelText;
    const scroll = document.createElement("div");
    scroll.className = "stage-scroll";
    scroll.append(canvasMarkup(source));
    pane.append(label, scroll);
    grid.append(pane);
  }
  elements.sideView.append(grid);
  syncSideScroll();
}

function renderSingle(asset) {
  const stage = document.createElement("div");
  stage.className = "single-stage";
  const scroll = document.createElement("div");
  scroll.className = "stage-scroll";
  const canvas = canvasMarkup(
    mode === "diff"
      ? imageUrl(asset.id, selectedProfile, true)
      : imageUrl(asset.id, "original"),
  );

  if (mode === "slider") {
    const candidate = document.createElement("img");
    candidate.src = imageUrl(asset.id, selectedProfile);
    candidate.alt = "";
    candidate.style.clipPath = `inset(0 ${100 - sliderPosition}% 0 0)`;
    candidate.className = "candidate-overlay";
    canvas.append(candidate);
    const slider = document.createElement("input");
    slider.className = "slider-control";
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.value = String(sliderPosition);
    slider.setAttribute("aria-label", "Положение шторки");
    slider.addEventListener("input", () => {
      sliderPosition = Number(slider.value);
      candidate.style.clipPath = `inset(0 ${100 - sliderPosition}% 0 0)`;
    });
    stage.append(slider);
  }

  if (mode === "blink") {
    const image = canvas.querySelector("img");
    const badge = document.createElement("span");
    badge.className = "blink-badge";
    badge.textContent = "A · оригинал";
    let candidateVisible = false;
    const toggle = () => {
      candidateVisible = !candidateVisible;
      image.src = imageUrl(asset.id, candidateVisible ? selectedProfile : "original");
      badge.textContent = candidateVisible ? "B · кандидат" : "A · оригинал";
    };
    blinkTimer = window.setInterval(toggle, 700);
    canvas.addEventListener("click", toggle);
    stage.append(badge);
  }

  scroll.append(canvas);
  stage.prepend(scroll);
  elements.singleView.append(stage);
}

function renderViewer(asset) {
  window.clearInterval(blinkTimer);
  blinkTimer = null;
  elements.sideView.replaceChildren();
  elements.singleView.replaceChildren();
  elements.emptyState.classList.add("hidden");
  elements.sideView.classList.toggle("hidden", mode !== "side");
  elements.singleView.classList.toggle("hidden", mode === "side");
  if (mode === "side") renderSide(asset);
  else renderSingle(asset);
  requestAnimationFrame(updateCanvasSizes);
}

function renderMetrics(asset) {
  const variant = asset.variants[selectedProfile];
  elements.originalMetrics.textContent = metricsText(asset.original);
  elements.candidateLabel.textContent = variant.label;
  elements.candidateMetrics.textContent = metricsText(variant);
  const savings = variant.savings_percent;
  elements.savingMetric.textContent = savings >= 0 ? `−${savings}%` : `+${Math.abs(savings)}%`;
  elements.savingMetric.classList.toggle("negative", savings < 0);
}

function renderDecision(asset) {
  const variant = asset.variants[selectedProfile];
  elements.acceptCandidate.textContent = `Выбрать: ${variant.label.toLowerCase()}`;
  elements.keepOriginal.classList.toggle("selected", asset.decision === "original");
  elements.acceptCandidate.classList.toggle("selected", asset.decision === selectedProfile);
  if (!asset.decision) {
    elements.decisionHint.textContent = "Выберите вариант после визуальной проверки.";
  } else if (asset.decision === "original") {
    elements.decisionHint.textContent = "Сейчас выбран оригинал без изменений.";
  } else {
    elements.decisionHint.textContent = `Сейчас выбран профиль «${asset.variants[asset.decision].label}».`;
  }
}

function renderWorkspace() {
  const asset = currentAsset();
  setActiveControls();
  if (!asset) {
    elements.assetKind.textContent = "—";
    elements.assetPath.textContent = "Выберите изображение";
    elements.assetContext.textContent = "";
    elements.profileButtons.replaceChildren();
    elements.emptyState.classList.remove("hidden");
    elements.sideView.classList.add("hidden");
    elements.singleView.classList.add("hidden");
    elements.metricsCard.classList.add("hidden");
    elements.decisionCard.classList.add("hidden");
    elements.fullscreenButton.disabled = true;
    return;
  }
  if (!asset.variants[selectedProfile]) selectedProfile = asset.recommended;
  elements.assetKind.textContent = roleText(asset.roles);
  elements.assetPath.textContent = asset.path;
  elements.assetContext.textContent = asset.contexts.join(" · ");
  elements.metricsCard.classList.remove("hidden");
  elements.decisionCard.classList.remove("hidden");
  elements.fullscreenButton.disabled = false;
  renderProfiles(asset);
  renderViewer(asset);
  renderMetrics(asset);
  renderDecision(asset);
}

function renderBuild() {
  elements.buildButton.disabled = !project.complete;
  if (project.complete) {
    elements.buildTitle.textContent = "Все изображения проверены";
    elements.buildStatus.textContent = "Можно атомарно пересобрать и валидировать итоговый pack.";
  } else {
    const left = project.total - project.reviewed;
    elements.buildTitle.textContent = `Осталось проверить: ${left}`;
    elements.buildStatus.textContent = "Output обновляется после каждого решения; финальная сборка требует все решения.";
  }
}

function renderAll() {
  renderHeader();
  renderBudget();
  renderAssetList();
  renderWorkspace();
  renderBuild();
}

function selectAsset(assetId) {
  selectedId = assetId;
  const asset = currentAsset();
  selectedProfile = asset?.recommended || "careful";
  renderAll();
}

function showStatus(message, kind = "neutral") {
  elements.buildStatus.textContent = message;
  elements.buildStatus.classList.toggle("status-success", kind === "success");
  elements.buildStatus.classList.toggle("status-error", kind === "error");
}

async function decide(choice) {
  const asset = currentAsset();
  if (!asset) return;
  const currentIndex = project.assets.findIndex((item) => item.id === asset.id);
  try {
    showStatus("Сохраняю решение…");
    project = await api(`/api/assets/${encodeURIComponent(asset.id)}/decision`, {
      method: "POST",
      body: JSON.stringify({ choice }),
    });
    const next = project.assets
      .slice(currentIndex + 1)
      .find((item) => !item.decision) || project.assets.find((item) => !item.decision);
    if (next) {
      selectedId = next.id;
      selectedProfile = next.recommended;
    }
    renderAll();
    showStatus("Решение сохранено в output.", "success");
  } catch (error) {
    showStatus(error.message, "error");
  }
}

document.querySelectorAll(".filter").forEach((button) => {
  button.addEventListener("click", () => {
    filter = button.dataset.filter;
    document.querySelectorAll(".filter").forEach((item) => item.classList.toggle("active", item === button));
    renderAssetList();
  });
});

document.querySelectorAll("#modeButtons button").forEach((button) => {
  button.addEventListener("click", () => {
    mode = button.dataset.mode;
    renderWorkspace();
  });
});

document.querySelectorAll("#zoomButtons button").forEach((button) => {
  button.addEventListener("click", () => {
    zoom = button.dataset.zoom;
    setActiveControls();
    updateCanvasSizes();
  });
});

elements.keepOriginal.addEventListener("click", () => decide("original"));
elements.acceptCandidate.addEventListener("click", () => decide(selectedProfile));
async function closeFullscreen() {
  elements.viewer.classList.remove("fullscreen-fallback");
  if (document.fullscreenElement) await document.exitFullscreen();
  requestAnimationFrame(updateCanvasSizes);
}

elements.fullscreenButton.addEventListener("click", async () => {
  try {
    if (document.fullscreenElement || elements.viewer.classList.contains("fullscreen-fallback")) {
      await closeFullscreen();
      return;
    }
    if (elements.viewer.requestFullscreen) {
      await elements.viewer.requestFullscreen();
    }
    if (!document.fullscreenElement) {
      elements.viewer.classList.add("fullscreen-fallback");
    }
    requestAnimationFrame(updateCanvasSizes);
  } catch (error) {
    elements.viewer.classList.add("fullscreen-fallback");
    requestAnimationFrame(updateCanvasSizes);
  }
});
elements.exitFullscreenButton.addEventListener("click", closeFullscreen);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && elements.viewer.classList.contains("fullscreen-fallback")) {
    closeFullscreen();
  }
});

elements.buildButton.addEventListener("click", async () => {
  try {
    elements.buildButton.disabled = true;
    showStatus("Пересобираю output и запускаю штатную проверку пака…");
    project = await api("/api/build", { method: "POST", body: "{}" });
    renderAll();
    showStatus(project.message, "success");
  } catch (error) {
    renderBuild();
    showStatus(error.message, "error");
  }
});

window.addEventListener("resize", () => requestAnimationFrame(updateCanvasSizes));
document.addEventListener("fullscreenchange", () => requestAnimationFrame(updateCanvasSizes));

async function start() {
  if (!token) {
    showStatus("Откройте URL, который напечатал Pack Studio в терминале.", "error");
    return;
  }
  try {
    project = await api("/api/project");
    const firstPending = project.assets.find((asset) => !asset.decision);
    const first = firstPending || project.assets[0];
    selectedId = first?.id || null;
    selectedProfile = first?.recommended || "careful";
    renderAll();
  } catch (error) {
    showStatus(error.message, "error");
  }
}

start();
