// ajustes-ranking-tipo-1112
// ajustes-ranking-rotas-1112
// ajustes-rankings-1112
// ajustes-reuniao-1112
const state = {runs: [], runSummaries: [], comparison: null, activeRunIndex: 0, activeDayKey: null, activeKpa: "maps"};
const pendingRunLoads = new Map();
const runPartReceivers = new Map();
const cachedRunIndices = new Map();

window.__UAM_RUN_PART__ = (token, index, count, text) => {
  const receiver = runPartReceivers.get(token);
  if (!receiver || count !== receiver.length || !Number.isInteger(index) || index < 0 || index >= count || typeof text !== "string") {
    throw new Error("Fragmento de cenário inválido");
  }
  receiver[index] = text;
};

function loadRunPart(path) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = path;
    script.onload = () => { script.remove(); resolve(); };
    script.onerror = () => { script.remove(); reject(new Error(`Falha ao carregar ${path}`)); };
    document.head.appendChild(script);
  });
}

// One download per run package, shared by every caller (a variant also needs its 1.0 NM run).
const runTextLoads = new Map();
function loadRunText(summary) {
  if (runTextLoads.has(summary.data_token)) return runTextLoads.get(summary.data_token);
  const fragments = new Array(summary.data_parts.length).fill(null);
  runPartReceivers.set(summary.data_token, fragments);
  const promise = Promise.allSettled(summary.data_parts.map(loadRunPart)).then(results => {
    const failed = results.find(result => result.status === "rejected");
    if (failed) throw failed.reason;
    if (fragments.some(part => part === null)) throw new Error("Pacote de cenário incompleto");
    return fragments.join("");
  }).finally(() => {
    runPartReceivers.delete(summary.data_token);
    runTextLoads.delete(summary.data_token);
  });
  runTextLoads.set(summary.data_token, promise);
  return promise;
}

function loadRunDetails(index) {
  if (pendingRunLoads.has(index)) return pendingRunLoads.get(index);
  const summary = state.runs[index];
  const promise = loadRunText(summary).then(async text => {
    const run = JSON.parse(text);
    if (run.id !== summary.id || run.metadata?.scenario_key !== summary.metadata?.scenario_key) throw new Error("Identidade do cenário divergente");
    // LoWC variants (0.6 and 0.3 NM) carry only what changes with the criterion; tracks, routes, maps and the 3D view
    // are those of the same configuration at 1.0 NM.
    if (run.inherits_from) {
      const baseSummary = state.runSummaries.find(item => item.id === run.inherits_from);
      if (!baseSummary) throw new Error("Cenário de 1,0 NM da variante não encontrado");
      const base = JSON.parse(await loadRunText(baseSummary));
      if (base.id !== run.inherits_from) throw new Error("Identidade do cenário divergente");
      for (const key of run.inherited_fields || []) run[key] = base[key];
    }
    if (state.runs[index] !== summary || state.activeRunIndex !== index) return;
    state.runs[index] = {...run, data_token: summary.data_token};
    cachedRunIndices.set(index, true);
    // Keep at most two complete scenarios; summaries stay available for filters
    // and cross-scenario stability comparisons.
    for (const cached of cachedRunIndices.keys()) {
      if (cachedRunIndices.size <= 2) break;
      if (cached === state.activeRunIndex || cached === index) continue;
      state.runs[cached] = state.runSummaries[cached];
      cachedRunIndices.delete(cached);
    }
  }).finally(() => {
    pendingRunLoads.delete(index);
  });
  pendingRunLoads.set(index, promise);
  return promise;
}

const scenarioFilters = [
  {id: "corridor-select", key: "airspace", options: [["shared_reh", "Compartilhamento de REH"], ["dedicated_uam", "Corredores UAM dedicados"]]},
  {id: "management-select", key: "management", options: [["none", "Sem gestão estratégica"], ["dcb_milp_waypoint", "DCB por waypoint", "Balanceamento demanda-capacidade (DCB)"], ["dcb_milp_grid", "DCB por quadrícula", "Balanceamento demanda-capacidade (DCB)"], ["micro_moolchandani", "Desconflito de trajetórias", ""]]},
  {id: "condition-select", key: "condition", options: [["nominal", "Nominal"], ["disturbed", "Fora da condição nominal"]]},
  {id: "vertiports-select", key: "vertiports", options: [["0", "C0 · somente helicópteros"], ["6", "Estágio inicial (6 vertiportos)"], ["12", "Estágio intermediário (12 vertiportos)"], ["", "Não informado"]]},
  {id: "separation-select", key: "separation_seconds", options: [["", "Não se aplica"], ["38", "1,0 NM"], ["23", "0,6 NM"], ["11", "0,3 NM"]]},
];

// Off-nominal runs keep the scenario code and carry the disturbance in their dimensions.
const disturbanceLabels = {departure: "atraso de partida", wind: "vento", blockage: "bloqueio de espaço aéreo"};
function runDimensions(run) {
  return run.metadata?.scenario_dimensions || window.__UAM_SCENARIO_CATALOG__?.scenarios?.find(row => row.scenario === run.metadata?.scenario_key) || null;
}

// Scenario of the report (C0 to C10): the family of the internal code; under a perturbation, C3, C4, C7 and C8 are C5, C6,
// C9 and C10. The variations (demand stage, separation criterion) are described in the scenario card.
function reportScenario(run) {
  const family = String(run?.metadata?.scenario_key || "").split(".")[0];
  if (!family) return run?.name || "";
  const disturbed = run?.metadata?.disturbed || runDimensions(run)?.condition === "disturbed";
  return disturbed ? ({C3: "C5", C4: "C6", C7: "C9", C8: "C10"}[family] || family) : family;
}

function filterValue(dimensions, key) {
  return String(dimensions?.[key] ?? "");
}

function normalizeModel(model) {
  if (model.runs) return model;
  if (!model.dashboard) return {...model, runs: []};
  return {...model, runs: [{id: "run_1", name: model.dashboard.source_log,
    dashboard: model.dashboard, metadata: model.dashboard.metadata}],
    comparison: model.comparison || {days: []}};
}

function renderComparison(model) {
  const days = model.comparison?.days || [];
  state.activeDayKey = state.activeDayKey || days[0]?.day_key || null;
  const daySelect = document.getElementById("day-select");
  daySelect.innerHTML = days
    .map((day) => `<option value="${escapeHtml(day.day_key)}">${escapeHtml(day.day_label)}</option>`)
    .join("");
  daySelect.value = state.activeDayKey || "";
  daySelect.disabled = days.length <= 1;
  document.getElementById("day-filter").hidden = days.length <= 1;
  populateRunSelect();

}

function populateRunSelect() {
  const select = document.getElementById("run-select");
  const day = state.comparison?.days?.find((item) => item.day_key === state.activeDayKey);
  const rows = day?.rows || state.runs.map((run, index) => ({ run_index: index, variant_label: run.name }));
  if (!rows.some((row) => row.run_index === state.activeRunIndex)) {
    state.activeRunIndex = rows[0]?.run_index ?? 0;
  }
  select.innerHTML = rows
    .map((row) => `<option value="${row.run_index}">${escapeHtml(row.variant_label)}</option>`)
    .join("");
  select.value = String(state.activeRunIndex);
  select.disabled = rows.length <= 1;
  populateScenarioFilters();
  renderSelectedRun();
}

function populateScenarioFilters(changedIndex = -1) {
  const day = state.comparison?.days?.find(item => item.day_key === state.activeDayKey);
  const indices = day?.rows?.map(row => row.run_index) || state.runs.map((_, index) => index);
  let candidates = indices.filter(index => runDimensions(state.runs[index]));
  const fallback = !candidates.length;
  document.getElementById("legacy-run-filter").hidden = !fallback;
  const previous = runDimensions(state.runs[state.activeRunIndex]);
  scenarioFilters.forEach((filter, index) => {
    const select = document.getElementById(filter.id);
    const available = new Set(candidates.map(i => filterValue(runDimensions(state.runs[i]), filter.key)));
    const desired = changedIndex >= 0 && index <= changedIndex ? select.value : filterValue(previous, filter.key);
    const value = available.has(desired) ? desired : filter.options.find(([value]) => available.has(value))?.[0] ?? "";
    const groups = new Map();
    for (const [option, name, group] of filter.options) {
      const label = option === "" && filter.key === "separation_seconds" && candidates.some(i => runDimensions(state.runs[i]).management?.startsWith("micro_"))
        ? "Não informado" : name;
      const enabled = available.has(option);
      if (option === "" && !enabled) continue;
      const suffix = enabled ? "" : filter.key === "vertiports" && option === "0" ? " · somente na condição nominal" : " · indisponível";
      const item = `<option value="${option}"${enabled ? "" : " disabled"}>${label}${suffix}</option>`;
      groups.set(group, (groups.get(group) || "") + item);
    }
    select.innerHTML = [...groups].map(([group, items]) => group ? `<optgroup label="${group}">${items}</optgroup>` : items).join("");
    select.value = value;
    select.disabled = available.size <= 1;
    select.title = "Combinações disponíveis nos resultados processados";
    candidates = candidates.filter(i => filterValue(runDimensions(state.runs[i]), filter.key) === value);
  });
  if (candidates.length) {
    if (!candidates.includes(state.activeRunIndex)) state.activeRunIndex = candidates[0];
    document.getElementById("run-select").value = String(state.activeRunIndex);
  }
  const run = state.runs[state.activeRunIndex];
  setText("scenario-selection", run ? `Cenário ${reportScenario(run)} · ${run.replica_count || run.density?.replica_count || 1} réplicas disponíveis` : "Nenhum resultado disponível");
}

function formatNumber(value, digits = 0) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString("pt-BR", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// Meeting of 11/12/2026: only the value and its unit in bold, the description in normal type below, and no references to
// Product III (page, equation or version) in the interface.
function noRefs(text) {
  return String(text || "").replace(/\s*\((?:Produto (?:III|3)|Eq\.)[^)]*\)/g, "").replace(/ do Produto III/g, "").trim();
}
function kpiNoteHtml(text, label = "Detalhes") {
  const clean = noRefs(text);
  if (!clean) return "";
  if (clean.length <= 85) return `<small>${escapeHtml(clean)}</small>`;
  return `<details class="kpi-note"><summary>${escapeHtml(label)}</summary><p>${escapeHtml(clean)}</p></details>`;
}
function pluralAircraft(value) {
  return Math.round(Number(value)) === 1 ? "aeronave" : "aeronaves";
}
function splitUnit(unit) {
  const text = String(unit || "").trim();
  if (text.startsWith("%")) return ["%", text.slice(1).trim()];
  if (text.startsWith("eventos estimados")) return ["", text];
  const match = text.match(/^(MAC\/100\.000 h de voo|eventos\/h de voo|eventos|evento|operações\/h|aeronave\(s\)|aeronaves?|min|NM|s|m|voos)(?::)?(?=\s|$)/);
  return match ? [match[1], text.slice(match[0].length).trim()] : ["", text];
}
function valueHtml(value, unit) {
  if (value == null) return '<p class="kv"><strong>Indisponível</strong></p>';
  const [token, description] = splitUnit(unit);
  return `<p class="kv"><strong>${escapeHtml(displayValue(value, token))}</strong>${description ? `<span>${escapeHtml(description)}</span>` : ""}</p>`;
}
function statusHtml(text) {
  return `<p class="kv"><strong>${escapeHtml(text)}</strong></p>`;
}
// Predictability: bar ranking of the OD pairs split by the route actually flown, least predictable first (11/12/2026).
const rankingColors = ["#FECC5C", "#FD8D3C", "#E31A1C", "#800026"];
function odName([lon, lat]) {
  const key = `${Number(lon).toFixed(4)},${Number(lat).toFixed(4)}`;
  return window.__UAM_OD_NAMES__?.[key] || `${formatNumber(lat, 3)}°, ${formatNumber(lon, 3)}°`;
}
function predictabilityItems(run, vehicle) {
  const layers = run?.indicator_maps || {};
  const table = window.__UAM_ROUTE_VARIABILITY__?.[run?.inherits_from || run?.id];
  if (table && layers.planned_routes?.features?.length) {
    const groups = new Map();
    for (const feature of layers.planned_routes.features) {
      const stats = table[feature.properties.route_id]?.[vehicle];
      if (!stats) continue;
      const c = feature.geometry.coordinates, key = `${c[0]}|${c.at(-1)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({coords: c, flights: stats[0], iqr_s: stats[1], std_s: stats[2]});
    }
    const items = [];
    for (const list of groups.values()) {
      list.sort((a, b) => b.flights - a.flights);
      list.forEach((item, i) => items.push({...item, route: list.length > 1 ? `rota ${i + 1} de ${list.length}` : ""}));
    }
    return {items, unit: "rotas"};
  }
  return {items: (layers.od_pairs?.features || []).map(f => ({coords: f.geometry.coordinates, flights: f.properties.flights,
    iqr_s: f.properties.iqr_s, std_s: f.properties.std_s, route: ""})), unit: "pares"};
}
let rankingRun = null;
function renderPredictabilityRanking(run = rankingRun) {
  const node = document.getElementById("predictability-ranking");
  if (!node) return;
  rankingRun = run;
  const metric = document.getElementById("predictability-map-metric").value;
  const minimum = Number(document.getElementById("predictability-minimum").value);
  const limit = Number(document.getElementById("predictability-limit").value);
  const vehicle = document.getElementById("predictability-vehicle").value;
  const {items, unit} = predictabilityItems(run, vehicle);
  const eligible = items.filter(item => item.flights >= minimum && Number.isFinite(item[metric]))
    .sort((a, b) => b[metric] - a[metric] || b.flights - a.flights);
  const shown = eligible.slice(0, limit);
  const max = Math.max(...shown.map(item => item[metric]), 30);   // scale of at least 30 s (the first band), so small values stay short
  const band = value => { const i = [30, 60, 120].findIndex(limitValue => value <= limitValue); return i < 0 ? 3 : i; };
  setText("predictability-ranking-status", items.length
    ? `${shown.length} de ${eligible.length} ${unit} com pelo menos ${minimum} voos nas réplicas.`
    : vehicle === "eVTOL" ? "Sem voos de eVTOL nesta configuração." : "Sem voos de helicópteros nesta configuração.");
  node.innerHTML = shown.map((item, i) => {
    const value = item[metric];
    const label = `${odName(item.coords[0])} → ${odName(item.coords.at(-1))}${item.route ? ` · ${item.route}` : ""}`;
    return `<div class="ranking-row"><span class="ranking-pos">${i + 1}</span><span class="ranking-label" title="${escapeHtml(label)}">${escapeHtml(label)}</span>` +
      `<span class="ranking-track"><span class="ranking-bar-slot"><span class="ranking-bar" style="width:${Math.max(.5, 100 * value / max).toFixed(1)}%;background:${rankingColors[band(value)]}"></span></span>` +
      `<b>${escapeHtml(formatNumber(value, value < 10 ? 1 : 0))} s</b><small>${escapeHtml(formatNumber(item.flights))} voos</small></span></div>`;
  }).join("") + (shown.length
    ? `<div class="ranking-row ranking-axis-row" aria-hidden="true"><span></span><span></span><span class="ranking-track"><span class="ranking-axis-track"><span>0 s</span><span>${escapeHtml(formatNumber(max / 2, 0))} s</span><span>${escapeHtml(formatNumber(max, 0))} s</span></span><span class="ranking-axis-spacer"></span></span></div>`
    : "");
  document.getElementById("predictability-ranking-legend").innerHTML = shown.length
    ? ["Até 30 s", "Mais de 30 até 60 s", "Mais de 60 até 120 s", "Acima de 120 s"].map((label, i) => `<li><i style="background:${rankingColors[i]}"></i>${label}</li>`).join("") : "";
}
for (const id of ["predictability-vehicle", "predictability-map-metric", "predictability-minimum", "predictability-limit"])
  document.getElementById(id)?.addEventListener("change", () => renderPredictabilityRanking());
// Equity: ranking of the mean ground delay of the managed flights by group (largest first).
function renderEquityBars(dashboard) {
  const node = document.getElementById("equity-bars");
  if (!node) return;
  const equity = dashboard?.equity;
  if (!equity || equity.available === false) {
    node.innerHTML = `<p class="equity-empty">${escapeHtml(noRefs(equity?.reason || "Sem atrasos de voos geridos nesta configuração."))}</p>`;
    return;
  }
  const means = equity.group_mean_delay_min || {};
  const colors = {helicoptero: "#16a34a", eVTOL: "#0284c7", aerodromo: "#4f46e5", heliponto: "#0d9488", vertiporto: "#2563eb"};
  const groups = [["Por tipo de aeronave", [["helicoptero", "Helicópteros"], ["eVTOL", "eVTOL"]]],
    ["Por tipo de origem", [["aerodromo", "Aeródromo"], ["heliponto", "Heliponto"], ["vertiporto", "Vertiporto"]]]];
  const max = Math.max(...Object.values(means).filter(Number.isFinite), 0) || 1;
  node.innerHTML = groups.map(([title, rows]) => {
    const items = [...rows].sort(([a], [b]) => (means[b] ?? -1) - (means[a] ?? -1)).map(([key, label]) => {
      const value = means[key];
      const bar = Number.isFinite(value)
        ? `<span class="equity-bar-slot"><span class="equity-bar" style="width:${Math.max(.8, 100 * value / max).toFixed(1)}%;background:${colors[key] || "#2a78d6"}"></span></span><b>${escapeHtml(formatNumber(value, 2))} min</b>`
        : '<em>sem voos geridos</em>';
      return `<div class="equity-row"><span class="equity-label">${escapeHtml(label)}</span><span class="equity-track">${bar}</span></div>`;
    }).join("");
    const hasValues = rows.some(([key]) => Number.isFinite(means[key]));
    const axis = hasValues
      ? `<div class="equity-row equity-axis-row" aria-hidden="true"><span></span><span class="equity-track"><span class="equity-axis-track"><span>0 min</span><span>${escapeHtml(formatNumber(max / 2, 2))} min</span><span>${escapeHtml(formatNumber(max, 2))} min</span></span><span class="equity-axis-spacer"></span></span></div>`
      : "";
    return `<div class="equity-group"><h4>${escapeHtml(title)}</h4>${items}${axis}</div>`;
  }).join("");
}

const kpaNames = {safety: "Segurança", efficiency: "Eficiência", capacity: "Capacidade", predictability: "Previsibilidade", equity: "Equidade"};
const cardPanels = Object.keys(kpaNames);
// Only explicitly listed Product III KPIs may cross the presentation boundary.
// The raw publication and internal audit fields remain unchanged.
const kpiSeries = {
  loss_of_separation: [["safety.lowc_events", "eventos"], ["safety.lowc_per_flight_hour", "eventos/h de voo"]],
  nmac: [["safety.nmac_events", "eventos"]],
  estimated_mac: [["safety.expected_mac", "eventos estimados"]],
  safety_level: [["safety.expected_mac_per_100k_flight_hours", "MAC/100.000 h de voo"]],
  tls: [], risk_ratio: [],
  ground_delay: [["efficiency.ground_delay.mean_ground_delay_min", "min por voo gerido (média)"],
    ["efficiency.ground_delay.delayed_share_pct", "% dos voos geridos com atraso"],
    ["efficiency.ground_delay.p95_ground_delay_min", "min no percentil 95 dos voos geridos"],
    ["efficiency.ground_delay.mean_hold_min", "min por voo retido pelo bloqueio (média)"],
    ["efficiency.ground_delay.held_flights", "voos retidos por réplica (média)"]],
  airborne_delay: [["efficiency.airborne_delay.mean_airborne_delay_s", "s por voo (média)"],
    ["efficiency.airborne_delay.delayed_share_pct", "% dos voos com atraso no ar"]],
  total_delay: [["efficiency.total_delay.mean_total_delay_min", "min por voo (média)"]],
  flight_time: [["efficiency.mean_flight_time_min", "min"]],
  distance: [["efficiency.mean_distance_nm", "NM"]],
  horizontal_efficiency: [
    ["efficiency.trajectory_conformity.mean_planned_horizontal_inefficiency_ratio", "% na rota planejada", 100],
    ["efficiency.trajectory_conformity.mean_executed_horizontal_inefficiency_ratio", "% na trajetória executada", 100]],
  trajectory_conformity: [["efficiency.trajectory_conformity.mean_trajectory_conformity_ratio", "% em relação à distância planejada", 100],
    ["efficiency.trajectory_conformity.mean_additional_distance_m", "m de diferença média em relação ao plano"]],
  throughput: [], practical_capacity: [],
  utilization: [["capacity.waypoint_utilization.mean", "utilização média dos waypoints"], ["capacity.waypoint_utilization.p95", "utilização no percentil 95"],
    ["capacity.waypoint_utilization.over_pct", "% das janelas de 5 min com 3 ou mais passagens (acima da capacidade)"]],
  flight_time_variability: [["predictability.flight_time_variability.median_sd_s", "s: mediana do desvio-padrão por par OD"],
    ["predictability.flight_time_variability.p90_sd_s", "s: percentil 90 do desvio-padrão por par OD"],
    ["predictability.flight_time_variability.share_over_60_pct", "% dos pares com desvio-padrão acima de 60 s"]],
  punctuality: [["predictability.punctuality.otp5_pct", "% dos voos com chegada até 5 min da nominal"],
    ["predictability.punctuality.otp1_pct", "% dos voos com chegada até 1 min da nominal"]],
  relative_degradation: [],
  group_mean_delay: [["equity.group_mean_delay_min.helicoptero", "min: helicópteros geridos"],
    ["equity.group_mean_delay_min.eVTOL", "min: eVTOL geridos"],
    ["equity.group_mean_delay_min.aerodromo", "min: voos com origem em aeródromo"],
    ["equity.group_mean_delay_min.vertiporto", "min: voos com origem em vertiporto"],
    ["equity.group_mean_delay_min.heliponto", "min: voos com origem em heliponto"]],
  delay_dispersion: [["equity.delay_dispersion.vehicle", "entre helicópteros e eVTOL"], ["equity.delay_dispersion.origin", "entre tipos de origem"]],
  delay_cv: [["equity.delay_cv.vehicle", "entre helicópteros e eVTOL"], ["equity.delay_cv.origin", "entre tipos de origem"]]
};
// Delay and equity cards: the report's metrics, from the schedules of the traffic management. A line without a value
// (a group with no managed flight, the hold of a managed configuration) is left out; an inapplicable card says why.
const delayStatus = {ground_delay: "efficiency.ground_delay", airborne_delay: "efficiency.airborne_delay", total_delay: "efficiency.total_delay",
  group_mean_delay: "equity", delay_dispersion: "equity", delay_cv: "equity",
  flight_time_variability: "predictability.flight_time_variability", punctuality: "predictability.punctuality",
  relative_degradation: "predictability.relative_degradation", utilization: "capacity.waypoint_utilization"};
function delayCard(metric, dashboard) {
  const status = delayStatus[metric.id].split(".").reduce((object, part) => object?.[part], dashboard);
  if (!status) return "";
  if (status.available === false) return `${statusHtml("Não se aplica")}<small>${escapeHtml(noRefs(status.reason))}</small>`;
  const ratio = metric.id === "delay_dispersion" || metric.id === "delay_cv";
  const lines = kpiSeries[metric.id].map(([path, unit, scale = 1]) => {
    const raw = numericValue(dashboard, path);
    if (raw == null) return "";
    // DD and CV_delay are ratios of delays in minutes: dimensionless; also read as a share of the mean delay.
    const groups = ["aerodromo", "heliponto", "vertiporto"].filter(key => status.group_mean_delay_min?.[key] != null)
      .map(key => ({aerodromo: "aeródromo", heliponto: "heliponto", vertiporto: "vertiporto"})[key]);
    const label = path.endsWith(".origin") && groups.length
      ? `entre voos com origem em ${groups.slice(0, -1).join(", ")}${groups.length > 1 ? " e " : ""}${groups.at(-1)}` : unit;
    return ratio ? `<p class="kv"><strong>${escapeHtml(formatNumber(raw, 2))}</strong><span>${escapeHtml(`${label} (${formatNumber(100 * raw, 0)}% do atraso médio)`)}</span></p>`
      : valueHtml(raw * scale, unit);
  }).join("");
  const extra = (status.lines || []).map(line => `<p class="kv-line">${escapeHtml(noRefs(line))}</p>`).join("");
  const corridors = String(status.note || "").includes("Nos corredores dedicados")
    ? " Nos corredores dedicados, só os eVTOL são geridos: não há comparação entre tipos de aeronave." : "";
  let note = metric.id === "delay_dispersion"
    ? "Diferença entre o maior e o menor atraso médio dos grupos, dividida pelo atraso médio dos voos geridos; zero indica grupos com o mesmo atraso." + corridors
    : metric.id === "delay_cv"
    ? "Desvio-padrão dos atrasos médios dos grupos, dividido pelo atraso médio dos voos geridos; zero indica grupos com o mesmo atraso." + corridors
    : noRefs(status.note);
  if (metric.id === "flight_time_variability") {
    note = note.replace(/\bestão no mapa\b/gi, "estão no ranking acima").replace(/\bno mapa\b/gi, "no ranking acima");
    if (!/eVTOL/i.test(note)) {
      note = (note ? note + " " : "") + "Resumo consolidado do cenário (eVTOL); use o seletor Aeronaves no ranking acima para alternar entre eVTOL e Helicópteros.";
    }
  }
  return lines + extra + kpiNoteHtml(note, "Como interpretar");
}
const resourceSeries = {
  throughput: "Pico (ops/h)", practical_capacity: "Referência P95 (ops/h)"
};
const stabilityLabels = {};
const stabilityScales = {};
function publicCatalog(panel) {
  return (window.__UAM_METRIC_CATALOG__?.metrics || []).filter(m => m.kpa === kpaNames[panel] && Object.hasOwn(kpiSeries, m.id));
}
function valueAt(object, path) {
  let value = object;
  for (const part of path.split(".")) {
    if (value?.available === false) return null;
    value = value?.[part];
  }
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function numericValue(dashboard, path) {
  // A zero-exposure rate is undefined, even if a legacy payload stores zero.
  if (path.includes("flight_hour") && path !== "safety.tls_target_per_flight_hour" && !(dashboard.efficiency?.total_flight_hours > 0)) return null;
  return valueAt(dashboard, path);
}
// Event and flight counts are shown as whole numbers (mean per replica rounded to the nearest integer); a nonzero mean
// below 0.5 is shown as "< 1" so that it is not read as zero.
function formatCount(value) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  return number > 0 && number < .5 ? "< 1" : formatNumber(Math.round(number), 0);
}

function displayValue(value, unit) {
  if (value == null) return "Indisponível";
  if (unit === "eventos" || unit === "eventos por réplica (média)") {
    const text = formatCount(value);
    return `${text} ${text === "1" || text === "< 1" ? unit.replace(/^eventos/, "evento") : unit}`;
  }
  if (/aeronave\(s\)|aeronaves?/.test(unit)) {
    const rounded = Math.round(value);
    const label = unit.replace(/aeronave\(s\)|aeronaves?/, pluralAircraft(rounded));
    return `${formatNumber(rounded, 0)} ${label}`.trim();
  }
  if (/voos\/5 min|instantes|réplicas/.test(unit)) return `${formatNumber(Math.round(value), 0)} ${unit}`.trim();
  // Preserve the scale of very small nonzero estimates and rates.
  const number = value !== 0 && Math.abs(value) < .01
    ? value.toExponential(2).replace(".", ",") : formatNumber(value, 2);
  return (unit.startsWith("%") ? `${number}${unit}` : `${number} ${unit}`).trim();
}
// LoWC of the selected configuration counted at the three horizontal criteria (assets/lowc_criterios.js, as in Appendix B.3).
function lowcCriteria(run) {
  const values = window.__UAM_LOWC_CRITERIA__?.[run?.metadata?.scenario_key];
  if (!values) return "";
  const [c03, c06, c10] = values.map(formatCount);
  const dimensions = runDimensions(run);
  const own = dimensions?.lowc_distance_nm ?? 1;
  const management = String(dimensions?.management || "");
  const note = management.startsWith("micro_")
    ? " No desconflito, o critério é também a separação usada no planejamento das trajetórias: cada critério é uma simulação própria."
    : management ? " Sem desconflito de trajetórias, o critério muda só a contagem dos eventos; o tráfego simulado é o mesmo nos três critérios." : "";
  const methodNote = `LoWC contado no critério de ${formatNumber(own, 1)} NM.${note}`;
  return `<p class="kpi-criteria-line">Nos três critérios (eventos/réplica): 0,3 NM: <strong>${escapeHtml(c03)}</strong> · 0,6 NM: <strong>${escapeHtml(c06)}</strong> · 1,0 NM: <strong>${escapeHtml(c10)}</strong></p>${kpiNoteHtml(methodNote, "Nota metodológica")}`;
}

// Risk ratio: estimated MAC rate of this configuration over that of its reference (the unmanaged configuration of the same
// architecture and stage, or C1 for C2), in the same operating condition.
function riskRatioCard(row, reference) {
  const rows = state.comparison?.days?.flatMap(day => day.rows || []) || [];
  if (!reference && row?.scenario_key === "C0")
    return `${statusHtml("Não se aplica")}<small>C0, somente com helicópteros, é a referência da inserção dos eVTOL.</small>`;
  if (!reference) return `${statusHtml("Indisponível")}<small>Referência não informada.</small>`;
  if (String(row?.variant_key || "").toLowerCase() === String(reference).toLowerCase()) {
    // C1 is the reference of the other configurations; its own ratio is to C0 at the same LoWC criterion (nominal site).
    const criterion = row?.scenario_dimensions?.lowc_distance_nm;
    const c0 = rows.find(item => item.scenario_key === "C0" && item.scenario_dimensions?.lowc_distance_nm === criterion);
    const base = c0?.expected_mac_per_100k_flight_hours, value = row?.expected_mac_per_100k_flight_hours;
    const toC0 = base > 0 && value != null
      ? `<p class="kv"><strong>${escapeHtml(displayValue(value / base, ""))}</strong><span>em relação a C0</span></p><small>Razão entre a taxa estimada de MAC desta configuração e a de C0 (somente helicópteros), no mesmo critério de LoWC.</small>`
      : "";
    return toC0 || `${statusHtml("Não se aplica")}<small>Esta configuração é a referência das comparações de risco.</small>`;
  }
  const ref = rows.find(item => String(item.variant_key || "").toLowerCase() === String(reference).toLowerCase());
  const dims = ref?.scenario_dimensions || {};
  const family = String(ref?.scenario_key || reference).toUpperCase().split(".")[0];
  const name = row?.disturbed ? ({C3: "C5", C4: "C6", C7: "C9", C8: "C10"}[family] || family) : family;
  const arch = dims.airspace === "dedicated_uam" ? "corredores dedicados" : "REH compartilhada";
  const stage = dims.vertiports ? `, ${dims.vertiports} vertiportos` : "";
  return `<p class="kv"><strong>${escapeHtml(displayValue(valueAt(row, "risk_ratio_vs_reference"), ""))}</strong><span>em relação a ${escapeHtml(name)}</span></p><small>${escapeHtml(name)}: ${arch}, sem gestão${stage}, na mesma condição operacional.</small>`;
}

function eventCount(value, replicas) {
  return displayValue(value, replicas > 1 ? "eventos por réplica (média)" : "eventos");
}

function applyKpiSelection(panel, selected) {
  document.getElementById(`panel-${panel}`).querySelectorAll("[data-kpi]").forEach(node => {
    node.hidden = Boolean(selected && node.dataset.kpi !== selected);
  });
}

function initKpiPickers() {
  for (const panel of cardPanels) {
    const picker = document.getElementById(`select-kpi-${panel}`);
    for (const metric of publicCatalog(panel)) picker.add(new Option(metric.name, metric.id));
    if (panel === "safety" && document.getElementById("evtol-airport-safety")) picker.add(new Option("eVTOL × tráfego aeroportuário (FR24)", "evtol_airport"));
    picker.addEventListener("change", () => applyKpiSelection(panel, picker.value));
  }
}

function comparisonRow() {
  return state.comparison?.days?.flatMap(day => day.rows || []).find(row => row.run_index === state.activeRunIndex);
}
function renderMetrics(dashboard) {
  const run = state.runs[state.activeRunIndex];
  renderEquityBars(dashboard);
  renderPredictabilityRanking(state.runs[state.activeRunIndex]);
  for (const panel of cardPanels) {
    document.getElementById(`kpis-${panel}`).innerHTML = publicCatalog(panel).map(metric => {
      let values = (kpiSeries[metric.id] || []).map(([path, unit, scale = 1]) => {
        const raw = numericValue(dashboard, path);
        const value = raw == null ? null : raw * scale;
        return unit === "eventos" ? valueHtml(value, run.replica_count > 1 ? "eventos por réplica (média)" : "eventos") : valueHtml(value, unit);
      }).join("");
      if (metric.id === "loss_of_separation") values += lowcCriteria(run);
      if (metric.id === "trajectory_conformity" && values) values += kpiNoteHtml("Negativa: trajetórias mais curtas que o plano, pela antecipação das curvas nos waypoints.", "Como interpretar");
      if (metric.id === "tls") {
        const target = numericValue(dashboard, "safety.tls_target_per_flight_hour");
        const rate = numericValue(dashboard, "safety.expected_mac_per_100k_flight_hours");
        values = `${valueHtml(target == null ? null : target * 100000, "MAC/100.000 h de voo")}<p class="kv-line">${rate == null || target == null ? "Comparação indisponível" : rate <= target * 100000 ? "Nível de segurança ≤ TLS" : "Nível de segurança > TLS"}</p><small>TLS provisório; comparação indicativa, sem demonstrar o cumprimento da meta.</small>`;
      }
      if (metric.id === "risk_ratio") {
        const row = comparisonRow();
        const reference = row?.reference_variant_key;
        values = riskRatioCard(row, reference);
      }
      if (resourceSeries[metric.id]) values = "<p class=\"kv-line\">Resultados por recurso no mapa e no ranking acima.</p>";
      if (metric.id === "flight_time_variability" && run.indicator_maps?.od_pairs?.features?.some(feature => feature.properties.iqr_s != null)) {
        values = "<p class=\"kv-line\">IQR e desvio-padrão por par OD no ranking.</p>";
      }
      if (Object.hasOwn(delayStatus, metric.id)) values = delayCard(metric, dashboard) || values;
      if (!values) values = `${statusHtml("Indisponível")}<small>Sem dados para este indicador.</small>`;
      const estimate = metric.id === "estimated_mac" ? "<small>Estimativa probabilística a partir dos NMAC.</small>" : "";
      return `<article class="metric" data-kpi="${metric.id}"><h3>${escapeHtml(metric.name)}</h3><div class="kpi-value">${values}</div>${estimate}</article>`;
    }).join("");
  }
}
// eVTOL x airport traffic (FR24): a separate analysis; helicopters stay in the cards above.
function evtolAirportCards(data) {
  if (!data?.available) {
    const reason = data?.reason === "scenario without eVTOL" ? "Não se aplica: cenário sem eVTOL." : "Indisponível: análise não calculada para este cenário.";
    return [["eVTOL × tráfego aeroportuário", [reason]]];
  }
  const airports = data.events_by_airport || {};
  // Zero only for an airport covered by the FR24 source (no event); otherwise unavailable. Viracopos is outside the region.
  const covered = new Set(data.source?.airports || []);
  const perAirport = ["SBSP", "SBGR"].map(code => covered.has(code)
    ? `${code}: ${formatCount(airports[code]?.lowc_events ?? 0)} LoWC · ${formatCount(airports[code]?.nmac_events ?? 0)} NMAC`
    : `${code}: indisponível`);
  return [
    ["Perda de separação (LoWC)", [eventCount(data.lowc_events, data.replica_count), displayValue(data.lowc_per_flight_hour, "eventos/h de voo eVTOL")]],
    ["NMAC", [eventCount(data.nmac_events, data.replica_count), displayValue(data.nmac_per_flight_hour, "eventos/h de voo eVTOL")]],
    ["Eventos por aeroporto", perAirport],
    ["MAC estimada", [displayValue(data.expected_mac_per_100k_flight_hours, "MAC/100.000 h de voo eVTOL")]],
    ["Menor separação horizontal no mesmo nível", [displayValue(data.min_horizontal_m_co_altitude, "m")]],
    ["Voos com LoWC", [`${formatCount(data.evtol_flights_with_lowc)} eVTOL · ${formatCount(data.airport_flights_with_lowc)} aeronaves FR24`]],
  ];
}
function evtolAirportNote(data) {
  const source = data?.source || {};
  const t = data?.thresholds || {};
  const day = source.peak_day_local ? `${source.peak_day_local.split("-").reverse().join("/")}, dia de maior movimento de Congonhas no mês` : "dia de maior movimento de Congonhas";
  const limits = t.lowc_horizontal_m == null ? "" : ` LoWC: H < ${formatNumber(t.lowc_horizontal_m)} m e V < ${formatNumber(t.lowc_vertical_m, 2)} m; NMAC: H < ${formatNumber(t.nmac_horizontal_m)} m e V < ${formatNumber(t.nmac_vertical_m)} m.`;
  const replicas = data?.available ? ` Média de ${data.replica_count || 1} réplicas.` : "";
  return `Análise separada: somente os eVTOL, em relação ao tráfego comercial dos aeroportos de Congonhas (SBSP) e Guarulhos (SBGR) registrado pelo Flightradar24 (FR24) em ${day}; os helicópteros ficam na análise acima. Taxas por hora de voo de eVTOL.${limits}${replicas}`;
}
// FR24 cards: the leading value and its unit in bold (lists and statuses as plain lines).
function airportLine(title, line) {
  const text = String(line);
  if (title === "Eventos por aeroporto" || title === "Voos com LoWC" || /^(Não se aplica|Indisponível)/.test(text))
    return `<p class="kv-line">${escapeHtml(text)}</p>`;
  const match = text.match(/^(< 1|[0-9.,e+\-]+)(?: (MAC\/100\.000 h de voo|eventos?\/h de voo|eventos?|m))?(.*)$/);
  if (!match) return `<p class="kv-line">${escapeHtml(text)}</p>`;
  const head = match[2] ? `${match[1]} ${match[2]}` : match[1], rest = match[3].trim();
  return `<p class="kv"><strong>${escapeHtml(head)}</strong>${rest ? `<span>${escapeHtml(rest)}</span>` : ""}</p>`;
}
function renderEvtolAirport(dashboard) {
  const container = document.getElementById("evtol-airport-safety");
  if (!container) return;
  const data = dashboard?.evtol_airport_safety;
  container.innerHTML = evtolAirportCards(data).map(([title, lines]) =>
    `<article class="metric" data-kpi="evtol_airport"><h3>${escapeHtml(title)}</h3><div class="kpi-value">${lines.map(line => airportLine(title, line)).join("")}</div></article>`).join("");
  setText("evtol-airport-note", evtolAirportNote(data));
}
function boxplotSvg(values, label) {
  const rows = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!rows.length) return "<p>Boxplot indisponível: sem valores por réplica.</p>";
  const quantile = p => {
    const index = p * (rows.length - 1);
    const lo = Math.floor(index);
    return rows[lo] + (rows[Math.ceil(index)] - rows[lo]) * (index - lo);
  };
  const [q1, median, q3] = [.25, .5, .75].map(quantile);
  const iqr = q3 - q1;
  const lower = rows.find(value => value >= q1 - 1.5 * iqr);
  const upper = rows.findLast(value => value <= q3 + 1.5 * iqr);
  const average = rows.reduce((sum, value) => sum + value, 0) / rows.length;
  const min = rows[0], max = rows.at(-1);
  const padding = (max - min) * .1 || Math.abs(min) * .1 || 1;
  const y = value => 174 - 156 * (value - min + padding) / (max - min + 2 * padding);
  const formatBoxplotValue = value => {
    if (value == null || !Number.isFinite(Number(value))) return "—";
    const abs = Math.abs(value);
    if (abs === 0) return "0";
    if (abs < 0.0001) return value.toExponential(2).replace(".", ",");
    if (abs < 0.01) return formatNumber(value, 4);
    return formatNumber(value, 2);
  };
  const number = value => formatBoxplotValue(value);
  const summary = `Mediana ${number(median)} · 1º quartil ${number(q1)} · 3º quartil ${number(q3)} · média ${number(average)} · mínimo ${number(min)} · máximo ${number(max)}`;
  const ticks = [...new Set([min, median, max])];
  return `<figure class="replica-boxplot">
    <svg viewBox="0 0 336 192" role="img" aria-label="${escapeHtml(label)}. ${summary}">
      ${ticks.map(value => `<text x="76" y="${y(value) + 4}" text-anchor="end">${number(value)}</text><path class="boxplot-guide" d="M86 ${y(value)} H320"/>`).join("")}
      <path class="boxplot-whisker" d="M174 ${y(upper)} V${y(lower)} M154 ${y(upper)} H194 M154 ${y(lower)} H194"/>
      <rect class="boxplot-box" x="138" y="${y(q3)}" width="72" height="${Math.max(1, y(q1) - y(q3))}"/>
      <path class="boxplot-median" d="M138 ${y(median)} H210"/>
      <path class="boxplot-mean" d="M138 ${y(average)} H210"/>
      ${rows.filter(value => value < lower || value > upper).map(value => `<circle class="boxplot-outlier" cx="174" cy="${y(value)}" r="3"><title>${number(value)}</title></circle>`).join("")}
    </svg>
    <figcaption>${summary}<br>${rows.length} de ${values.length} réplicas válidas. Caixa do 1º ao 3º quartil, média em linha tracejada e hastes até os valores observados mais extremos dentro de 1,5 vez o intervalo interquartil.</figcaption>
  </figure>`;
}

function renderCharts(dashboard) {
  const run = state.runs[state.activeRunIndex];
  for (const panel of cardPanels) {
    document.getElementById(`charts-${panel}`).innerHTML = publicCatalog(panel).flatMap(metric =>
      publicStabilityEntries(run, metric).filter(([, data]) => Array.isArray(data.values) && data.values.some(Number.isFinite))
        .map(([key, data]) => {
          const scale = stabilityScales[key] || 1;
          const values = (data.denominators ? data.values.map((value, i) =>
            value == null || !(data.denominators[i] > 0) ? null : value / data.denominators[i]) : data.values)
            .map(value => value == null ? null : value * scale);
          return `<article class="chart-card" data-kpi="${metric.id}"><h3>${escapeHtml(stabilityLabels[key])}</h3>${boxplotSvg(values, stabilityLabels[key])}</article>`;
        })
    ).join("");
  }
  const target = document.getElementById("charts-efficiency");
  const available = run.analysis_schema_version === 1 && run.aggregate_analysis?.schema_version === 1 && dashboard.chart_aggregation_version === 1;
  const charts = [["distance_histogram", "Distância de Voo"], ["trajectory_conformity", "Conformidade da Trajetória"]];
  target.innerHTML += charts.map(([key, title]) => {
    const src = available ? dashboard.charts?.[key] : null;
    // Source paths are generated by the pipeline and must remain local assets.
    const safe = typeof src === "string" && /^assets\/[\w./-]+\.png$/.test(src) && !src.includes("..");
    return `<article class="chart-card" data-kpi="${key === "distance_histogram" ? "distance" : key}"><h3>${title}</h3>${safe ? `<img src="${escapeHtml(src)}" alt="${title}: distribuição média por réplica" /><p>Média por réplica válida; faixa mínimo–máximo entre réplicas.</p>` : "<p>Gráfico indisponível neste cenário.</p>"}</article>`;
  }).join("");
}
function publicStabilityEntries(run, metric) {
  const panels = run.stability?.panels || {};
  const entries = Object.entries(Object.assign({}, ...Object.values(panels)));
  const paths = new Map(kpiSeries[metric.id] || []);
  const scales = new Map((kpiSeries[metric.id] || []).map(([path, , scale = 1]) => [path, scale]));
  // Legacy packages preserve executed HFE in percent, not as a ratio.
  if (metric.id === "horizontal_efficiency" && !entries.some(([key]) => key === "efficiency.trajectory_conformity.mean_executed_horizontal_inefficiency_ratio")) {
    paths.set("efficiency.mean_horizontal_inefficiency_pct", "% executada");
  }
  return entries.filter(([key]) => paths.has(key))
    .map(([key, data]) => {
      const label = paths.has(key) ? `${metric.name} (${paths.get(key)})` : `${metric.name} · ${key.split(" · ").slice(0, -1).join(" · ")}`;
      stabilityLabels[key] = label;
      stabilityScales[key] = scales.get(key) || 1;
      return [key, data];
    });
}
function activateKpa(kpa) {
  state.activeKpa = kpa === "maps" || kpa === "resources" || Object.hasOwn(kpaNames, kpa) ? kpa : "maps";
  document.querySelectorAll("[data-kpa-tab]").forEach(button => {
    const active = button.dataset.kpaTab === state.activeKpa;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll("[data-kpa-panel]").forEach(panel => { panel.hidden = panel.dataset.kpaPanel !== state.activeKpa; });
  document.querySelectorAll("[data-kpi-context]").forEach(node => { node.hidden = !Object.hasOwn(kpaNames, state.activeKpa); });
  updateMapsVisibility();
}
// Published operating conditions of the final Product 4 campaign: one site per condition; highlight the one on screen.
function markRunMenu(model) {
  const kind = (model?.runs || []).find(run => run.metadata)?.metadata?.disturbance || "nominal";
  for (const link of document.querySelectorAll("[data-run-link]")) {
    if (link.dataset.runLink === kind) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}
function renderDashboard(model) {
  const normalized = normalizeModel(model);
  markRunMenu(normalized);
  // Preserve the existing exclusion of retired scenario definitions.
  const retained = normalized.runs.filter(run => (run.metadata?.scenario_key && !/^C[12]$/.test(run.metadata.scenario_key)) || run.metadata?.experiment_family === "bimtra");
  const remap = new Map(retained.map((run, index) => [normalized.runs.indexOf(run), index]));
  state.runs = retained;
  state.runSummaries = [...retained];
  cachedRunIndices.clear();
  state.comparison = {...normalized.comparison, days: (normalized.comparison?.days || []).map(day => ({...day,
    rows: day.rows.filter(row => remap.has(row.run_index)).map(row => ({...row, run_index: remap.get(row.run_index)}))
  })).filter(day => day.rows.length)};
  if (!retained.length) {
    setText("scenario-load-status", "Nenhum cenário processado disponível.");
    document.getElementById("scenario-load-status").hidden = false;
    document.getElementById("dashboard-content").hidden = true;
    return;
  }
  renderComparison({...normalized, runs: retained, comparison: state.comparison});
}
function renderOverview(run) {
  const dashboard = run.dashboard;
  const replicas = run.replica_count || run.density?.replica_count || 1;
  // The aggregate stores the mean number of flight instances over all replicas.
  const flights = valueAt(dashboard, "summary.operation_count") ?? valueAt(dashboard, "efficiency.flight_instances");
  const total = flights == null ? null : Math.round(flights * replicas);
  setText("overview-flight-total", total == null ? "Indisponível" : formatNumber(total));
  setText("overview-flight-detail", replicas > 1
    ? `${formatNumber(replicas)} réplicas${flights == null ? "" : ` · média de ${formatCount(flights)} voos por réplica`}`
    : "1 réplica");
  setText("overview-scenario", `Cenário ${reportScenario(run)}`);

  const dimensions = runDimensions(run);
  const labels = ["Gestão do espaço aéreo", "Gestão do tráfego", "Condição operacional", "Demanda", "Critérios de separação"];
  const filters = scenarioFilters.map(({key, options}, index) => {
    const value = filterValue(dimensions, key);
    let label = options.find(([option]) => option === value)?.[1] || "Não informado";
    if (!value && key === "separation_seconds" && dimensions?.management?.startsWith("micro_")) label = "Não informado";
    if (key === "condition" && disturbanceLabels[dimensions?.disturbance]) label += ` · ${disturbanceLabels[dimensions.disturbance]}`;
    return [labels[index], label];
  });
  const days = state.comparison?.days || [];
  const group = days.find(day => day.day_key === state.activeDayKey);
  if (days.length > 1 && group) filters.unshift(["Grupo de cenários", group.day_label]);
  document.getElementById("overview-filters").innerHTML = dimensions
    ? filters.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")
    : "<div><dt>Configuração</dt><dd>Detalhes dos filtros indisponíveis para este cenário.</dd></div>";
}

function renderSelectedRun() {
  const run = state.runs[state.activeRunIndex];
  if (!run) return;
  const content = document.getElementById("dashboard-content");
  const status = document.getElementById("scenario-load-status");
  const retry = document.getElementById("scenario-load-retry");
  if (run.data_parts) {
    const index = state.activeRunIndex;
    content.hidden = true;
    render3DVisualization(null, null);
    status.hidden = false;
    retry.hidden = true;
    status.textContent = `Carregando cenário ${reportScenario(run)}…`;
    loadRunDetails(index).then(() => { if (state.activeRunIndex === index) renderSelectedRun(); }).catch(error => {
      console.error(error);
      if (state.activeRunIndex !== index) return;
      status.textContent = "Não foi possível carregar este cenário.";
      retry.hidden = false;
    });
    return;
  }
  content.hidden = false;
  status.hidden = true;
  retry.hidden = true;
  renderOverview(run);
  renderMaps(run);
  renderMetrics(run.dashboard);
  renderEvtolAirport(run.dashboard);
  renderCharts(run.dashboard);
  for (const panel of cardPanels) applyKpiSelection(panel, document.getElementById(`select-kpi-${panel}`).value);
  setText("replica-universe", `Média de ${run.replica_count || 1} réplicas · indicadores sem dados aparecem como indisponíveis.`);
}
document.addEventListener("DOMContentLoaded", () => {
  initMaps();
  initKpiPickers();
  document.getElementById("scenario-load-retry").addEventListener("click", renderSelectedRun);
  document.getElementById("run-select").addEventListener("change", event => {
    state.activeRunIndex = Number(event.target.value); populateScenarioFilters(); renderSelectedRun();
  });
  document.getElementById("day-select").addEventListener("change", event => {
    state.activeDayKey = event.target.value; populateRunSelect();
  });
  scenarioFilters.forEach((filter, index) => document.getElementById(filter.id).addEventListener("change", () => {
    populateScenarioFilters(index); renderSelectedRun();
  }));
  const tabs = [...document.querySelectorAll("[data-kpa-tab]")];
  tabs.forEach((button, index) => {
    button.addEventListener("click", () => activateKpa(button.dataset.kpaTab));
    button.addEventListener("keydown", event => {
      const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
      if (next == null) return;
      event.preventDefault(); tabs[next].focus(); activateKpa(tabs[next].dataset.kpaTab);
    });
  });
  activateKpa("maps");
  renderDashboard(window.__UAM_DASHBOARD_DATA__ || {runs: []});
});
