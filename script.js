"use strict";

(() => {
  const STORAGE_KEY = "little-ledger.transactions.v1";
  const IMAGE_DB_NAME = "little-ledger.images.v1";
  const IMAGE_STORE_NAME = "bill-images";
  const MAX_IMAGES_PER_BILL = 10;
  const MAX_IMAGE_SIZE = 15 * 1024 * 1024;
  const categories = {
    expense: ["餐饮", "交通", "购物", "学习", "居家", "娱乐", "医疗", "其他"],
    income: ["工资", "奖金", "兼职", "理财", "红包", "其他"],
  };
  const categoryIcons = {
    餐饮: "🍜",
    交通: "🚇",
    购物: "🛍️",
    学习: "📚",
    居家: "🏠",
    娱乐: "🎧",
    医疗: "💊",
    工资: "💼",
    奖金: "🎉",
    兼职: "🧑‍💻",
    理财: "📈",
    红包: "🧧",
    其他: "✦",
  };

  const form = document.querySelector("#bill-form");
  const billDialog = document.querySelector("#bill-dialog");
  const imageDialog = document.querySelector("#image-dialog");
  const idInput = document.querySelector("#bill-id");
  const amountInput = document.querySelector("#amount");
  const categorySelect = document.querySelector("#category");
  const accountSelect = document.querySelector("#account");
  const descriptionInput = document.querySelector("#description");
  const dateInput = document.querySelector("#bill-date");
  const cameraInput = document.querySelector("#camera-input");
  const albumInput = document.querySelector("#album-input");
  const imagePreviewList = document.querySelector("#image-preview-list");
  const imageCount = document.querySelector("#image-count");
  const imageMessage = document.querySelector("#image-message");
  const typeFilter = document.querySelector("#type-filter");
  const monthFilter = document.querySelector("#month-filter");
  const statsPeriod = document.querySelector("#stats-period");
  const statsWeekDate = document.querySelector("#stats-week-date");
  const statsYear = document.querySelector("#stats-year");
  const statsStartDate = document.querySelector("#stats-start-date");
  const statsEndDate = document.querySelector("#stats-end-date");
  const categoryColors = {
    餐饮: "#D8895B",
    交通: "#D6B443",
    购物: "#55A9A1",
    学习: "#5F8FC5",
    居家: "#8C78B8",
    娱乐: "#CF7892",
    医疗: "#70A16E",
    工资: "#C57A50",
    奖金: "#D4A83F",
    兼职: "#4D9A92",
    理财: "#547FB5",
    红包: "#AE77A4",
    其他: "#8794A5",
  };
  const fallbackCategoryColors = [
    "#B77752",
    "#C5A43F",
    "#478E83",
    "#4D79A7",
    "#77669E",
    "#B9637C",
    "#648C57",
    "#8B654F",
    "#78899A",
    "#A87B37",
    "#527B71",
    "#765C83",
  ];
  const listElement = document.querySelector("#transaction-list");
  const emptyState = document.querySelector("#empty-state");
  const messageElement = document.querySelector("#form-message");
  const submitButton = document.querySelector("#submit-button");
  const ledgerView = document.querySelector("#ledger-view");
  const statsView = document.querySelector("#stats-view");
  const toast = document.querySelector("#toast");
  let toastTimer;
  let imageDatabasePromise;
  let transactions = loadTransactions();
  let draftImages = [];
  let draftImagesReady = true;
  let listRenderToken = 0;
  let listPhotoUrls = [];
  let viewerPhotos = [];
  let viewerIndex = 0;

  function localDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function monthString(date = new Date()) {
    return localDateString(date).slice(0, 7);
  }

  function createId() {
    return globalThis.crypto?.randomUUID?.() ||
      `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function isValidTransaction(item) {
    return (
      item &&
      typeof item.id === "string" &&
      (item.type === "income" || item.type === "expense") &&
      Number.isFinite(item.amount) &&
      item.amount > 0 &&
      typeof item.category === "string" &&
      typeof item.description === "string" &&
      typeof item.date === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(item.date)
    );
  }

  function loadTransactions() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) throw new Error("账单数据格式无效");
      return parsed.filter(isValidTransaction);
    } catch (error) {
      console.error("读取本地账单失败：", error);
      showToast("读取账单失败，请检查浏览器存储设置");
      return [];
    }
  }

  function persistTransactions() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
      return true;
    } catch (error) {
      console.error("保存本地账单失败：", error);
      showToast("保存失败：浏览器存储不可用或空间不足");
      return false;
    }
  }

  function openImageDatabase() {
    if (imageDatabasePromise) return imageDatabasePromise;
    imageDatabasePromise = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("此浏览器不支持 IndexedDB"));
        return;
      }

      const request = window.indexedDB.open(IMAGE_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(IMAGE_STORE_NAME)) {
          const store = database.createObjectStore(IMAGE_STORE_NAME, {
            keyPath: "imageId",
          });
          store.createIndex("billId", "billId", { unique: false });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => {
        imageDatabasePromise = null;
        reject(request.error || new Error("无法打开图片数据库"));
      };
      request.onblocked = () => {
        imageDatabasePromise = null;
        reject(new Error("图片数据库正在被其他页面占用，请关闭重复打开的账本页面"));
      };
    });
    return imageDatabasePromise;
  }

  function runImageTransaction(mode, operation) {
    return openImageDatabase().then((database) => new Promise((resolve, reject) => {
      const transaction = database.transaction(IMAGE_STORE_NAME, mode);
      const store = transaction.objectStore(IMAGE_STORE_NAME);
      let result;
      let requestError;

      try {
        result = operation(store);
      } catch (error) {
        reject(error);
        return;
      }

      if (result && typeof result === "object" && "onsuccess" in result) {
        result.onsuccess = () => {
          result = result.result;
        };
        result.onerror = () => {
          requestError = result.error;
        };
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(
        requestError || transaction.error || new Error("图片数据库操作失败"),
      );
      transaction.onabort = () => reject(
        requestError || transaction.error || new Error("图片数据库操作已取消"),
      );
    }));
  }

  function saveImageRecords(records) {
    if (records.length === 0) return Promise.resolve();
    return runImageTransaction("readwrite", (store) => {
      records.forEach((record) => store.put(record));
      return undefined;
    });
  }

  function getImagesForBill(billId) {
    return runImageTransaction("readonly", (store) =>
      store.index("billId").getAll(IDBKeyRange.only(billId)),
    ).then((records) => records.sort((a, b) => a.createdAt - b.createdAt));
  }

  function deleteImageRecords(imageIds) {
    if (imageIds.length === 0) return Promise.resolve();
    return runImageTransaction("readwrite", (store) => {
      imageIds.forEach((imageId) => store.delete(imageId));
      return undefined;
    });
  }

  function formatCurrency(amount) {
    return new Intl.NumberFormat("zh-CN", {
      style: "currency",
      currency: "CNY",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  }

  function formatWeekday(date) {
    const [year, month, day] = date.split("-").map(Number);
    return new Intl.DateTimeFormat("zh-CN", { weekday: "long" }).format(
      new Date(year, month - 1, day),
    );
  }

  function formatDayHeading(date) {
    const [, month, day] = date.split("-");
    return `${Number(month)}月${Number(day)}日`;
  }

  function formatRangeDate(date) {
    const [year, month, day] = date.split("-").map(Number);
    return `${year}年${month}月${day}日`;
  }

  function dateString(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function selectedType() {
    return form.querySelector('input[name="type"]:checked').value;
  }

  function updateCategories(selectedValue = "") {
    const type = selectedType();
    categorySelect.replaceChildren();
    categories[type].forEach((category) => {
      const option = document.createElement("option");
      option.value = category;
      option.textContent = category;
      categorySelect.append(option);
    });
    if (categories[type].includes(selectedValue)) {
      categorySelect.value = selectedValue;
    }
  }

  function updateTypeStyle() {
    form.querySelectorAll(".type-option").forEach((option) => {
      option.classList.toggle(
        "selected",
        option.dataset.type === selectedType(),
      );
    });
  }

  function updateSummary() {
    const month = monthFilter.value;
    const monthTransactions = transactions.filter((item) =>
      item.date.startsWith(month),
    );
    const income = monthTransactions
      .filter((item) => item.type === "income")
      .reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;
    const expense = monthTransactions
      .filter((item) => item.type === "expense")
      .reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;
    const monthBalance = income - expense;
    const range = getStatsDateRange();
    const rangeTransactions = range
      ? transactions.filter((item) => item.date >= range.start && item.date <= range.end)
      : [];
    const rangeIncome = sumTransactionType(rangeTransactions, "income");
    const rangeExpense = sumTransactionType(rangeTransactions, "expense");

    document.querySelector("#total-income").textContent = formatCurrency(income);
    document.querySelector("#total-expense").textContent = formatCurrency(expense);
    document.querySelector("#current-balance").textContent =
      formatCurrency(monthBalance);
    document.querySelector("#stats-month").textContent = range?.label || "请选择有效日期范围";
    document.querySelector("#stats-income").textContent = formatCurrency(rangeIncome);
    document.querySelector("#stats-expense").textContent = formatCurrency(rangeExpense);
    document.querySelector("#stats-month-balance").textContent =
      formatCurrency(rangeIncome - rangeExpense);
    renderComparisonChart(rangeIncome, rangeExpense);
    renderCategoryReport(rangeTransactions);
  }

  function sumTransactionType(items, type) {
    return items
      .filter((item) => item.type === type)
      .reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;
  }

  function getStatsDateRange() {
    const period = statsPeriod.value;
    if (period === "month") {
      const [year, month] = monthFilter.value.split("-").map(Number);
      if (!year || !month) return null;
      const lastDay = new Date(year, month, 0).getDate();
      const start = `${monthFilter.value}-01`;
      const end = `${monthFilter.value}-${String(lastDay).padStart(2, "0")}`;
      return {
        start,
        end,
        label: `${year}年${month}月`,
      };
    }

    if (period === "week") {
      if (!statsWeekDate.value) return null;
      const [year, month, day] = statsWeekDate.value.split("-").map(Number);
      const anchor = new Date(year, month - 1, day);
      const mondayOffset = (anchor.getDay() + 6) % 7;
      const startDate = new Date(year, month - 1, day - mondayOffset);
      const endDate = new Date(year, month - 1, day - mondayOffset + 6);
      const start = dateString(startDate);
      const end = dateString(endDate);
      return {
        start,
        end,
        label: `${formatRangeDate(start)} – ${formatRangeDate(end)}`,
      };
    }

    if (period === "year") {
      const year = Number(statsYear.value);
      if (!Number.isInteger(year) || year < 1 || year > 9999) return null;
      return {
        start: `${String(year).padStart(4, "0")}-01-01`,
        end: `${String(year).padStart(4, "0")}-12-31`,
        label: `${year}年`,
      };
    }

    if (period === "custom") {
      const start = statsStartDate.value;
      const end = statsEndDate.value;
      if (!start || !end || start > end) return null;
      return {
        start,
        end,
        label: `${formatRangeDate(start)} – ${formatRangeDate(end)}`,
      };
    }

    return null;
  }

  function updateStatsRangeControls() {
    const period = statsPeriod.value;
    document.querySelector("#week-range-control").classList.toggle(
      "hidden",
      period !== "week",
    );
    document.querySelector("#year-range-control").classList.toggle(
      "hidden",
      period !== "year",
    );
    document.querySelector("#custom-range-control").classList.toggle(
      "hidden",
      period !== "custom",
    );
  }

  function renderComparisonChart(income, expense) {
    const chart = document.querySelector("#comparison-chart");
    const periodLabel = document.querySelector("#chart-period");
    const range = getStatsDateRange();
    chart.replaceChildren();
    periodLabel.textContent = range?.label || "请选择有效日期范围";
    const maximum = Math.max(income, expense);
    const values = [
      { label: "总收入", amount: income, tone: "income" },
      { label: "总支出", amount: expense, tone: "expense" },
    ];

    values.forEach((item) => {
      const row = document.createElement("div");
      row.className = `comparison-row ${item.tone}`;
      const heading = document.createElement("div");
      heading.className = "comparison-row-heading";
      const name = document.createElement("span");
      name.textContent = item.label;
      const amount = document.createElement("strong");
      amount.textContent = formatCurrency(item.amount);
      heading.append(name, amount);

      const track = document.createElement("div");
      track.className = "comparison-track";
      track.setAttribute("role", "img");
      track.setAttribute(
        "aria-label",
        `${item.label} ${formatCurrency(item.amount)}`,
      );
      const bar = document.createElement("span");
      bar.className = "comparison-bar";
      bar.style.width = maximum > 0 ? `${(item.amount / maximum) * 100}%` : "0%";
      track.append(bar);
      row.append(heading, track);
      chart.append(row);
    });
  }

  function colorForCategory(category) {
    if (categoryColors[category]) return categoryColors[category];
    let hash = 0;
    for (let position = 0; position < category.length; position += 1) {
      hash = (hash * 31 + category.charCodeAt(position)) >>> 0;
    }
    return fallbackCategoryColors[hash % fallbackCategoryColors.length];
  }

  function renderCategoryReport(rangeTransactions) {
    const selectedCategoryType =
      document.querySelector("#category-income").getAttribute("aria-pressed") === "true"
        ? "income"
        : "expense";
    const totals = new Map();
    rangeTransactions
      .filter((item) => item.type === selectedCategoryType)
      .forEach((item) => {
        totals.set(
          item.category,
          (totals.get(item.category) || 0) + Math.round(item.amount * 100),
        );
    });
    const sortedTotals = [...totals.entries()]
      .map(([category, cents]) => [category, cents / 100])
      .sort((a, b) => b[1] - a[1]);
    const total = sortedTotals.reduce((sum, [, amount]) => sum + amount, 0);
    const report = document.querySelector("#category-report");
    const pie = document.querySelector("#category-pie");
    const pieEmpty = document.querySelector("#pie-empty");
    report.replaceChildren();
    pie.replaceChildren();
    pie.setAttribute(
      "aria-label",
      `${selectedCategoryType === "income" ? "收入" : "支出"}分类占比图`,
    );
    pieEmpty.classList.toggle("hidden", sortedTotals.length > 0);
    document.querySelector("#category-expense").classList.toggle(
      "active",
      selectedCategoryType === "expense",
    );
    document.querySelector("#category-income").classList.toggle(
      "active",
      selectedCategoryType === "income",
    );
    document.querySelector("#category-expense").setAttribute(
      "aria-pressed",
      String(selectedCategoryType === "expense"),
    );
    document.querySelector("#category-income").setAttribute(
      "aria-pressed",
      String(selectedCategoryType === "income"),
    );

    const slices = sortedTotals.map(([category, amount], index) => ({
      category,
      amount,
      color: colorForCategory(category),
      proportion: total ? amount / total : 0,
    }));

    if (slices.length === 1) {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", "100");
      circle.setAttribute("cy", "100");
      circle.setAttribute("r", "82");
      circle.setAttribute("fill", slices[0].color);
      pie.append(circle);
    } else if (slices.length > 1) {
      let startAngle = -Math.PI / 2;
      slices.forEach((slice) => {
        const endAngle = startAngle + slice.proportion * Math.PI * 2;
        const startX = 100 + 82 * Math.cos(startAngle);
        const startY = 100 + 82 * Math.sin(startAngle);
        const endX = 100 + 82 * Math.cos(endAngle);
        const endY = 100 + 82 * Math.sin(endAngle);
        const largeArc = slice.proportion > 0.5 ? 1 : 0;
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute(
          "d",
          `M 100 100 L ${startX} ${startY} A 82 82 0 ${largeArc} 1 ${endX} ${endY} Z`,
        );
        path.setAttribute("fill", slice.color);
        path.setAttribute("stroke", "#ffffff");
        path.setAttribute("stroke-width", "1.5");
        path.setAttribute("aria-label", `${slice.category} ${formatCurrency(slice.amount)}`);
        pie.append(path);
        startAngle = endAngle;
      });
    }

    slices.forEach((slice) => {
      const row = document.createElement("div");
      row.className = "category-report-row";
      const categoryLabel = document.createElement("span");
      categoryLabel.className = "category-report-name";
      const swatch = document.createElement("span");
      swatch.className = "category-report-swatch";
      swatch.style.backgroundColor = slice.color;
      const label = document.createElement("span");
      label.textContent = slice.category;
      categoryLabel.append(swatch, label);
      const amount = document.createElement("span");
      amount.className = "category-report-amount";
      amount.textContent = formatCurrency(slice.amount);
      const percentage = document.createElement("span");
      percentage.className = "category-report-percentage";
      percentage.textContent = `${(slice.proportion * 100).toFixed(1)}%`;
      row.append(categoryLabel, amount, percentage);
      report.append(row);
    });
  }

  function createActionButton(label, symbol, handler) {
    const button = document.createElement("button");
    button.className = "row-action";
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.textContent = symbol;
    button.addEventListener("click", handler);
    return button;
  }

  function releaseListPhotoUrls() {
    listPhotoUrls.forEach((url) => URL.revokeObjectURL(url));
    listPhotoUrls = [];
  }

  async function renderBillPhotos(transaction, container, token) {
    try {
      const records = await getImagesForBill(transaction.id);
      if (token !== listRenderToken || !container.isConnected || records.length === 0) {
        return;
      }
      records.slice(0, 3).forEach((record, index) => {
        const url = URL.createObjectURL(record.blob);
        listPhotoUrls.push(url);
        const button = document.createElement("button");
        button.className = "row-photo-button";
        button.type = "button";
        button.setAttribute("aria-label", `查看图片 ${index + 1}，共 ${records.length} 张`);
        const image = document.createElement("img");
        image.src = url;
        image.alt = `账单图片 ${index + 1}`;
        button.append(image);
        button.addEventListener("click", () => openImageViewer(transaction, index));
        container.append(button);
      });
      if (records.length > 3) {
        const count = document.createElement("span");
        count.className = "photo-count";
        count.textContent = `+${records.length - 3} 张`;
        container.append(count);
      }
    } catch (error) {
      console.error("读取账单图片失败：", error);
      if (!imageDialog.open && !billDialog.open) showToast("读取账单图片失败");
    }
  }

  function renderTransactions() {
    const token = ++listRenderToken;
    releaseListPhotoUrls();
    const month = monthFilter.value;
    const filter = typeFilter.value;
    const visibleTransactions = transactions
      .filter((item) => item.date.startsWith(month))
      .filter((item) => filter === "all" || item.type === filter)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

    document.querySelector("#list-period").textContent =
      `${month.replace("-", " 年 ")} 月 · ${visibleTransactions.length} 笔记录`;
    listElement.replaceChildren();
    emptyState.classList.toggle("hidden", visibleTransactions.length > 0);
    listElement.classList.toggle("hidden", visibleTransactions.length === 0);

    const groups = new Map();
    visibleTransactions.forEach((item) => {
      if (!groups.has(item.date)) groups.set(item.date, []);
      groups.get(item.date).push(item);
    });

    groups.forEach((dayTransactions, day) => {
      const group = document.createElement("section");
      group.className = "date-group";
      const heading = document.createElement("h3");
      heading.className = "date-heading";
      heading.textContent = formatDayHeading(day);
      const weekday = document.createElement("span");
      weekday.className = "weekday";
      weekday.textContent = formatWeekday(day);
      heading.append(weekday);
      group.append(heading);

      dayTransactions.forEach((item) => {
      const row = document.createElement("article");
      row.className = "transaction-row";

      const icon = document.createElement("span");
      icon.className = "category-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = categoryIcons[item.category] || "✦";

      const copy = document.createElement("div");
      copy.className = "row-copy";
      const title = document.createElement("p");
      title.className = "row-title";
      title.textContent = item.category;
      const meta = document.createElement("div");
      meta.className = "row-meta";
      const kind = document.createElement("span");
      kind.className = "row-category";
      kind.textContent = item.type === "income" ? "收入" : "支出";
      meta.append(kind);
      copy.append(title, meta);
      const remark = document.createElement("p");
      remark.className = "row-remark";
      remark.textContent = item.description || "";
      copy.append(remark);
      const photos = document.createElement("div");
      photos.className = "row-photos";
      copy.append(photos);

      const amount = document.createElement("p");
      amount.className = `row-amount ${item.type}`;
      amount.textContent = `${item.type === "income" ? "+" : "−"}${formatCurrency(item.amount)}`;
      const account = document.createElement("p");
      account.className = "row-account";
      account.textContent = item.account || "";
      const value = document.createElement("div");
      value.className = "row-value";
      value.append(amount, account);

      const actions = document.createElement("div");
      actions.className = "row-actions";
      actions.append(
        createActionButton("编辑账单", "✎", () => beginEdit(item.id)),
        createActionButton("删除账单", "×", () => deleteTransaction(item.id)),
      );
      row.append(icon, copy, value, actions);
      group.append(row);
      renderBillPhotos(item, photos, token);
      });
      listElement.append(group);
    });
  }

  function render() {
    updateSummary();
    renderTransactions();
  }

  function shiftMonth(offset) {
    const [year, month] = monthFilter.value.split("-").map(Number);
    const shifted = new Date(year, month - 1 + offset, 1);
    monthFilter.value = `${shifted.getFullYear()}-${String(
      shifted.getMonth() + 1,
    ).padStart(2, "0")}`;
    render();
  }

  function setActiveView(view) {
    const showingLedger = view === "ledger";
    ledgerView.classList.toggle("hidden", !showingLedger);
    statsView.classList.toggle("hidden", showingLedger);
    document.querySelector("#nav-ledger").classList.toggle("active", showingLedger);
    document.querySelector("#nav-stats").classList.toggle("active", !showingLedger);
    if (showingLedger) {
      document.querySelector("#nav-ledger").setAttribute("aria-current", "page");
      document.querySelector("#nav-stats").removeAttribute("aria-current");
    } else {
      document.querySelector("#nav-stats").setAttribute("aria-current", "page");
      document.querySelector("#nav-ledger").removeAttribute("aria-current");
    }
  }

  function releaseDraftImages() {
    draftImages.forEach((image) => {
      if (image.url) URL.revokeObjectURL(image.url);
    });
    draftImages = [];
  }

  function updateImageCount() {
    imageCount.textContent = `${draftImages.length} / ${MAX_IMAGES_PER_BILL}`;
    const atLimit = draftImages.length >= MAX_IMAGES_PER_BILL;
    cameraInput.disabled = atLimit;
    albumInput.disabled = atLimit;
  }

  function renderDraftImages() {
    imagePreviewList.replaceChildren();
    draftImages.forEach((image, index) => {
      const item = document.createElement("div");
      item.className = "image-preview-item";
      const preview = document.createElement("img");
      preview.src = image.url;
      preview.alt = `待保存的账单图片 ${index + 1}`;
      const remove = document.createElement("button");
      remove.className = "image-remove";
      remove.type = "button";
      remove.setAttribute("aria-label", `移除第 ${index + 1} 张图片`);
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        const [removed] = draftImages.splice(index, 1);
        if (removed.url) URL.revokeObjectURL(removed.url);
        renderDraftImages();
      });
      item.append(preview, remove);
      imagePreviewList.append(item);
    });
    updateImageCount();
  }

  function resetForm() {
    releaseDraftImages();
    draftImagesReady = true;
    form.reset();
    idInput.value = "";
    dateInput.value = localDateString();
    accountSelect.value = "";
    cameraInput.value = "";
    albumInput.value = "";
    updateCategories();
    updateTypeStyle();
    renderDraftImages();
    document.querySelector("#form-title").textContent = "记一笔";
    document.querySelector("#dialog-eyebrow").textContent = "NEW TRANSACTION";
    submitButton.textContent = "保存账单";
    submitButton.disabled = false;
    messageElement.textContent = "";
    imageMessage.textContent = "图片会单独保存在浏览器中，不占用账单文字数据空间。";
    imageMessage.classList.remove("error");
  }

  function openNewBillForm() {
    resetForm();
    billDialog.showModal();
  }

  async function beginEdit(id) {
    const transaction = transactions.find((item) => item.id === id);
    if (!transaction) {
      showToast("找不到这笔账单，请刷新后重试");
      return;
    }

    resetForm();
    idInput.value = transaction.id;
    form.querySelector(`input[name="type"][value="${transaction.type}"]`).checked =
      true;
    updateTypeStyle();
    updateCategories(transaction.category);
    amountInput.value = transaction.amount.toFixed(2);
    descriptionInput.value = transaction.description;
    dateInput.value = transaction.date;
    accountSelect.value = transaction.account || "";
    document.querySelector("#form-title").textContent = "编辑账单";
    document.querySelector("#dialog-eyebrow").textContent = "EDIT TRANSACTION";
    submitButton.textContent = "保存修改";
    messageElement.textContent = "修改账单内容或图片后保存。";
    imageMessage.textContent = "正在读取已保存的图片…";
    billDialog.showModal();
    draftImagesReady = false;
    submitButton.disabled = true;

    try {
      const records = await getImagesForBill(id);
      if (idInput.value !== id || !billDialog.open) return;
      billDialog.dataset.existingImageIds = JSON.stringify(
        records.map((record) => record.imageId),
      );
      draftImages = records.map((record) => ({
        kind: "existing",
        imageId: record.imageId,
        blob: record.blob,
        name: record.name,
        url: URL.createObjectURL(record.blob),
      }));
      draftImagesReady = true;
      submitButton.disabled = false;
      imageMessage.textContent = records.length
        ? "已载入此账单的图片；保存时保留未移除的图片。"
        : "可为这笔账单添加图片凭证。";
      renderDraftImages();
    } catch (error) {
      console.error("读取待编辑账单图片失败：", error);
      imageMessage.textContent = "图片读取失败。为避免丢失已有图片，当前无法保存编辑。";
      imageMessage.classList.add("error");
      showToast("无法读取此账单图片，请检查浏览器 IndexedDB 存储");
    }
  }

  function describeError(error) {
    if (error?.name === "QuotaExceededError") return "浏览器图片存储空间不足";
    return error?.message || "图片存储失败";
  }

  function showImageMessage(message, isError = false) {
    imageMessage.textContent = message;
    imageMessage.classList.toggle("error", isError);
  }

  function addSelectedFiles(fileList) {
    const files = Array.from(fileList || []);
    let added = 0;
    const errors = [];

    files.forEach((file) => {
      const isImage = file.type.startsWith("image/") ||
        /\.(jpe?g|png|gif|webp|heic|heif|avif)$/i.test(file.name);
      if (!isImage) {
        errors.push(`${file.name} 不是图片`);
      } else if (file.size > MAX_IMAGE_SIZE) {
        errors.push(`${file.name} 超过 15 MB`);
      } else if (draftImages.length >= MAX_IMAGES_PER_BILL) {
        errors.push(`每笔账单最多添加 ${MAX_IMAGES_PER_BILL} 张图片`);
      } else {
        try {
          draftImages.push({
            kind: "new",
            file,
            name: file.name,
            url: URL.createObjectURL(file),
          });
          added += 1;
        } catch (error) {
          console.error("创建图片预览失败：", error);
          errors.push(`${file.name} 无法预览`);
        }
      }
    });

    renderDraftImages();
    if (errors.length) {
      showImageMessage(errors.join("；"), true);
    } else if (added) {
      showImageMessage(`已添加 ${added} 张图片，保存账单后会一并保存。`);
    }
  }

  async function saveBill(event) {
    event.preventDefault();
    if (!form.reportValidity()) return;
    if (!draftImagesReady) {
      showToast("请先等待账单图片读取完成");
      return;
    }

    const amount = Number(amountInput.value);
    if (!Number.isFinite(amount) || amount <= 0) {
      messageElement.textContent = "请输入大于 0 的有效金额。";
      amountInput.focus();
      return;
    }

    const isEditing = Boolean(idInput.value);
    const id = idInput.value || createId();
    const bill = {
      id,
      type: selectedType(),
      amount: Math.round(amount * 100) / 100,
      category: categorySelect.value,
      account: accountSelect.value,
      description: descriptionInput.value.trim(),
      date: dateInput.value,
    };
    const previous = transactions;
    const newImages = draftImages
      .filter((image) => image.kind === "new")
      .map((image) => ({
        imageId: createId(),
        billId: id,
        blob: image.file,
        name: image.name,
        type: image.file.type,
        createdAt: Date.now(),
      }));
    const retainedImageIds = new Set(
      draftImages
        .filter((image) => image.kind === "existing")
        .map((image) => image.imageId),
    );
    const removedImageIds = draftImages
      .filter((image) => image.kind === "removed")
      .map((image) => image.imageId);
    const existingRemovedIds = isEditing
      ? billDialog.dataset.existingImageIds
        ? JSON.parse(billDialog.dataset.existingImageIds)
            .filter((imageId) => !retainedImageIds.has(imageId))
        : []
      : [];
    const imagesToDelete = [...new Set([...removedImageIds, ...existingRemovedIds])];

    submitButton.disabled = true;
    submitButton.textContent = "正在保存…";
    try {
      await saveImageRecords(newImages);
      transactions = isEditing
        ? transactions.map((item) => (item.id === id ? bill : item))
        : [...transactions, bill];
      if (!persistTransactions()) {
        transactions = previous;
        await deleteImageRecords(newImages.map((image) => image.imageId));
        submitButton.disabled = false;
        submitButton.textContent = isEditing ? "保存修改" : "保存账单";
        return;
      }

      try {
        await deleteImageRecords(imagesToDelete);
      } catch (error) {
        console.error("清理已移除的账单图片失败：", error);
        showToast("账单已保存，但部分旧图片未能清理");
      }

      render();
      billDialog.close();
      showToast(isEditing ? "账单已更新" : "账单已添加");
    } catch (error) {
      console.error("保存账单图片失败：", error);
      if (newImages.length) {
        try {
          await deleteImageRecords(newImages.map((image) => image.imageId));
        } catch (cleanupError) {
          console.error("清理未提交的账单图片失败：", cleanupError);
        }
      }
      submitButton.disabled = false;
      submitButton.textContent = isEditing ? "保存修改" : "保存账单";
      showImageMessage(`保存失败：${describeError(error)}。请检查浏览器存储空间后重试。`, true);
    }
  }

  function deleteTransaction(id) {
    const transaction = transactions.find((item) => item.id === id);
    if (!transaction) {
      showToast("找不到这笔账单，请刷新后重试");
      return;
    }
    if (!window.confirm(`确定删除“${transaction.description || transaction.category}”这笔账单吗？`)) {
      return;
    }
    const previous = transactions;
    transactions = transactions.filter((item) => item.id !== id);
    if (!persistTransactions()) {
      transactions = previous;
      return;
    }
    render();
    getImagesForBill(id)
      .then((images) => deleteImageRecords(images.map((image) => image.imageId)))
      .catch((error) => {
        console.error("删除账单图片失败：", error);
        showToast("账单已删除，但关联图片未能清理");
      });
    showToast("账单已删除");
  }

  async function openImageViewer(transaction, startIndex) {
    try {
      const records = await getImagesForBill(transaction.id);
      if (records.length === 0) {
        showToast("这笔账单没有可查看的图片");
        return;
      }
      viewerPhotos.forEach((photo) => URL.revokeObjectURL(photo.url));
      viewerPhotos = records.map((record) => ({
        url: URL.createObjectURL(record.blob),
        name: record.name,
      }));
      viewerIndex = Math.min(startIndex, viewerPhotos.length - 1);
      document.querySelector("#viewer-caption").textContent =
        `${transaction.description || transaction.category} · ${viewerIndex + 1} / ${viewerPhotos.length}`;
      imageDialog.showModal();
      renderViewerImage();
    } catch (error) {
      console.error("打开账单图片失败：", error);
      showToast(`无法打开图片：${describeError(error)}`);
    }
  }

  function renderViewerImage() {
    const photo = viewerPhotos[viewerIndex];
    if (!photo) return;
    const image = document.querySelector("#viewer-image");
    image.src = photo.url;
    image.alt = photo.name || `账单图片 ${viewerIndex + 1}`;
    document.querySelector("#viewer-caption").textContent =
      `${viewerIndex + 1} / ${viewerPhotos.length}${photo.name ? ` · ${photo.name}` : ""}`;
    document.querySelector("#previous-image").disabled = viewerIndex === 0;
    document.querySelector("#next-image").disabled =
      viewerIndex >= viewerPhotos.length - 1;
  }

  function closeImageViewer() {
    if (imageDialog.open) imageDialog.close();
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.classList.remove("visible");
    }, 2800);
  }

  form.addEventListener("change", (event) => {
    if (event.target.name === "type") {
      updateTypeStyle();
      updateCategories();
    }
  });

  form.addEventListener("submit", saveBill);
  document.querySelector("#open-form").addEventListener("click", openNewBillForm);
  document.querySelector("#close-form").addEventListener("click", () => billDialog.close());
  document.querySelector("#cancel-form").addEventListener("click", () => billDialog.close());
  billDialog.addEventListener("close", () => {
    delete billDialog.dataset.existingImageIds;
    resetForm();
  });
  billDialog.addEventListener("cancel", () => {
    delete billDialog.dataset.existingImageIds;
    resetForm();
  });

  cameraInput.addEventListener("change", () => {
    addSelectedFiles(cameraInput.files);
    cameraInput.value = "";
  });
  albumInput.addEventListener("change", () => {
    addSelectedFiles(albumInput.files);
    albumInput.value = "";
  });

  typeFilter.addEventListener("change", renderTransactions);
  monthFilter.addEventListener("change", render);
  statsPeriod.addEventListener("change", () => {
    updateStatsRangeControls();
    updateSummary();
  });
  statsWeekDate.addEventListener("change", updateSummary);
  statsYear.addEventListener("change", updateSummary);
  statsStartDate.addEventListener("change", updateSummary);
  statsEndDate.addEventListener("change", updateSummary);
  document.querySelector("#category-expense").addEventListener("click", () => {
    document.querySelector("#category-expense").setAttribute("aria-pressed", "true");
    document.querySelector("#category-income").setAttribute("aria-pressed", "false");
    updateSummary();
  });
  document.querySelector("#category-income").addEventListener("click", () => {
    document.querySelector("#category-expense").setAttribute("aria-pressed", "false");
    document.querySelector("#category-income").setAttribute("aria-pressed", "true");
    updateSummary();
  });
  document.querySelector("#previous-month").addEventListener("click", () => shiftMonth(-1));
  document.querySelector("#next-month").addEventListener("click", () => shiftMonth(1));
  document.querySelector("#nav-ledger").addEventListener("click", () => setActiveView("ledger"));
  document.querySelector("#nav-stats").addEventListener("click", () => setActiveView("stats"));

  document.querySelector("#close-viewer").addEventListener("click", closeImageViewer);
  document.querySelector("#previous-image").addEventListener("click", () => {
    if (viewerIndex > 0) {
      viewerIndex -= 1;
      renderViewerImage();
    }
  });
  document.querySelector("#next-image").addEventListener("click", () => {
    if (viewerIndex < viewerPhotos.length - 1) {
      viewerIndex += 1;
      renderViewerImage();
    }
  });
  imageDialog.addEventListener("close", () => {
    document.querySelector("#viewer-image").removeAttribute("src");
    viewerPhotos.forEach((photo) => URL.revokeObjectURL(photo.url));
    viewerPhotos = [];
  });

  monthFilter.value = monthString();
  const [selectedYear, selectedMonth] = monthFilter.value.split("-").map(Number);
  const selectedMonthEnd = new Date(selectedYear, selectedMonth, 0).getDate();
  statsWeekDate.value = localDateString();
  statsYear.value = String(selectedYear);
  statsStartDate.value = `${monthFilter.value}-01`;
  statsEndDate.value = `${monthFilter.value}-${String(selectedMonthEnd).padStart(2, "0")}`;
  dateInput.value = localDateString();
  updateCategories();
  updateTypeStyle();
  updateStatsRangeControls();
  renderDraftImages();
  render();
})();
