(() => {
  const hostSelect = document.getElementById("instrument");
  const startDate = document.getElementById("start-date");
  const startTime = document.getElementById("start-time");
  const endDate = document.getElementById("end-date");
  const endTime = document.getElementById("end-time");
  const btnSearch = document.getElementById("btn-search");
  const btnDownload = document.getElementById("btn-download");
  const btnDownloadCsv = document.getElementById("btn-download-csv");
  const hint = document.getElementById("search-hint");
  const countEl = document.getElementById("search-count");
  const errorEl = document.getElementById("search-error");
  const statusLine = document.getElementById("status-line");

  const TIME_24H = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const EXPORT_NEED_MATCH =
    "请先检索且匹配数大于 0，或直接点击导出（将按当前时间范围检查）";

  let lastQuery = null;
  let lastCount = 0;

  function setStatus(text) {
    statusLine.textContent = text;
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function splitLocal(d) {
    return {
      date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    };
  }

  function normalizeTimeInput(el) {
    let v = (el.value || "").trim().replace(/\./g, ":").replace(/\s+/g, "");
    if (/^\d{3,4}$/.test(v)) {
      v = v.padStart(4, "0");
      v = `${v.slice(0, 2)}:${v.slice(2)}`;
    }
    el.value = v;
    return v;
  }

  function combineDateTime(dateEl, timeEl, label) {
    const date = (dateEl.value || "").trim();
    const time = normalizeTimeInput(timeEl);
    if (!date || !time) {
      throw new Error(`请填写${label}的日期与时间（24小时制 HH:MM）`);
    }
    if (!TIME_24H.test(time)) {
      throw new Error(`${label}时间须为 24 小时制 HH:MM（例如 09:30 或 18:05）`);
    }
    return `${date}T${time}`;
  }

  function initDefaults() {
    const end = new Date();
    const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
    const s = splitLocal(start);
    const e = splitLocal(end);
    startDate.value = s.date;
    startTime.value = s.time;
    endDate.value = e.date;
    endTime.value = e.time;
  }

  function queryParams() {
    const start = combineDateTime(startDate, startTime, "起始");
    const end = combineDateTime(endDate, endTime, "结束");
    const params = new URLSearchParams({ start, end });
    const host = hostSelect.value;
    if (host) params.set("host", host);
    return params;
  }

  function formLooksValid() {
    try {
      queryParams();
      return true;
    } catch {
      return false;
    }
  }

  function setExportEnabled(enabled) {
    btnDownload.disabled = !enabled;
    btnDownloadCsv.disabled = !enabled;
    const title = enabled ? "" : EXPORT_NEED_MATCH;
    btnDownload.title = title;
    btnDownloadCsv.title = title;
    btnDownload.setAttribute("aria-disabled", enabled ? "false" : "true");
    btnDownloadCsv.setAttribute("aria-disabled", enabled ? "false" : "true");
  }

  function syncExportAvailability() {
    // Allow ZIP/CSV whenever the current range is valid. Export clicks
    // preflight /api/search so empty ranges still get a clear error.
    setExportEnabled(formLooksValid());
  }

  function showError(msg) {
    errorEl.classList.remove("hidden");
    errorEl.textContent = msg;
    countEl.classList.add("hidden");
    hint.classList.add("hidden");
  }

  function showCount(data) {
    errorEl.classList.add("hidden");
    hint.classList.add("hidden");
    countEl.classList.remove("hidden");
    const scope = data.host ? `仪器 ${data.host}` : "全部仪器";
    const n = Number(data.count) || 0;
    lastCount = n;
    countEl.textContent =
      n > 0
        ? `${scope}：匹配 ${n} 个文件（可下载 ZIP / 导出 CSV）`
        : `${scope}：匹配 0 个文件（请调整时间范围后再试）`;
    syncExportAvailability();
  }

  async function runSearch() {
    let params;
    try {
      params = queryParams();
    } catch (err) {
      showError(err.message || String(err));
      setExportEnabled(false);
      lastQuery = null;
      lastCount = 0;
      setStatus("检索条件不完整");
      return;
    }

    setStatus("正在检索…");
    btnSearch.disabled = true;
    try {
      const resp = await fetch(`/api/search?${params.toString()}`);
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const detail = body.detail || `检索失败: HTTP ${resp.status}`;
        showError(detail);
        lastQuery = null;
        lastCount = 0;
        syncExportAvailability();
        setStatus(`检索失败: HTTP ${resp.status}`);
        return;
      }
      lastQuery = params;
      showCount(body);
      setStatus(
        body.count > 0
          ? `检索完成：${body.count} 个文件，可导出`
          : `检索完成：0 个文件`
      );
    } catch (err) {
      showError(String(err));
      lastQuery = null;
      lastCount = 0;
      syncExportAvailability();
      setStatus("检索失败");
    } finally {
      btnSearch.disabled = false;
    }
  }

  async function preflightOrReuse(params) {
    if (lastQuery && lastQuery.toString() === params.toString() && lastCount > 0) {
      return lastCount;
    }
    const resp = await fetch(`/api/search?${params.toString()}`);
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(body.detail || `检索失败: HTTP ${resp.status}`);
    }
    lastQuery = params;
    showCount(body);
    return Number(body.count) || 0;
  }

  async function runExport(kind) {
    let params;
    try {
      params = queryParams();
    } catch (err) {
      showError(err.message || String(err));
      setStatus("导出条件不完整");
      return;
    }

    setStatus(kind === "csv" ? "正在检查并导出 CSV…" : "正在检查并打包 ZIP…");
    btnDownload.disabled = true;
    btnDownloadCsv.disabled = true;
    btnSearch.disabled = true;
    try {
      const count = await preflightOrReuse(params);
      if (count <= 0) {
        showError("没有符合条件的文件，无法导出。请调整时间范围后先检索。");
        setStatus("没有可导出的文件");
        syncExportAvailability();
        return;
      }
      const path =
        kind === "csv" ? "/api/search/download.csv" : "/api/search/download";
      setStatus(kind === "csv" ? "正在导出 CSV…" : "正在打包下载…");
      window.location.href = `${path}?${params.toString()}`;
    } catch (err) {
      showError(err.message || String(err));
      setStatus("导出失败");
      syncExportAvailability();
    } finally {
      btnSearch.disabled = false;
      // Keep exports enabled if the form is still valid; browser navigation
      // usually unloads this page for a successful download.
      syncExportAvailability();
    }
  }

  function onFormChanged() {
    lastQuery = null;
    lastCount = 0;
    syncExportAvailability();
  }

  btnSearch.addEventListener("click", () => runSearch());
  btnDownload.addEventListener("click", () => runExport("zip"));
  btnDownloadCsv.addEventListener("click", () => runExport("csv"));
  [startDate, startTime, endDate, endTime, hostSelect].forEach((el) => {
    el.addEventListener("change", onFormChanged);
    el.addEventListener("input", onFormChanged);
  });
  [startTime, endTime].forEach((el) => {
    el.addEventListener("blur", () => normalizeTimeInput(el));
  });

  initDefaults();
  syncExportAvailability();
})();
