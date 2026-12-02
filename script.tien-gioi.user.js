// ==UserScript==
// @name         Lazy Warriors Farm Auto - Tiên giới
// @namespace    local.at-sp.notification-monitor
// @version      1.0.0
// @description  Automates immortal realm tasks.
// @match        https://at-sp.ssvhue.work/*
// @updateURL    https://raw.githubusercontent.com/thanhnguyenduyy/lazy-warriors-farm-auto/refs/heads/main/script.tien-gioi.meta.js
// @downloadURL  https://raw.githubusercontent.com/thanhnguyenduyy/lazy-warriors-farm-auto/refs/heads/main/script.tien-gioi.user.js
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  if (window.top !== window.self) return;

  const WORLD_LABEL = "Tiên giới";
  const PANEL_ICON = "⭐";
  const SCRIPT_ID_PREFIX = "at-sp-immortal";

  const IMMORTAL_CHECK_INTERVAL_OPTIONS = [
    { label: "0.5 giây", milliseconds: 500 },
    { label: "1 giây", milliseconds: 1_000 },
    { label: "1 phút", milliseconds: 60_000 },
    { label: "20 phút", milliseconds: 20 * 60 * 1_000 },
  ];
  const IMMORTAL_CAVE_CROP_OPTIONS = [
    "Linh Thảo",
    "Linh Trúc",
    "Thanh Tâm Hoa",
    "Ngọc Lộ Thảo",
    "Xích Linh Quả",
  ];
  const NO_SELECTION_OPTION = "Không chọn";
  const IMMORTAL_ALCHEMY_OPTIONS = ["Tụ Khí Đan", NO_SELECTION_OPTION];
  const IMMORTAL_CAVE_CROP_STORAGE_KEY = "at-sp.immortal.cave-crop";
  const IMMORTAL_ALCHEMY_RECIPE_STORAGE_KEY =
    "at-sp.immortal.alchemy-recipe";
  const IMMORTAL_CHECK_INTERVAL_STORAGE_KEY =
    "at-sp.immortal.check-interval";
  const CONTROL_POSITION_STORAGE_KEY = "at-sp.control-position-immortal-v1";
  const FEATURE_TOGGLE_STORAGE_PREFIX = "at-sp.feature.";
  const AUTOMATION_FEATURE_GROUPS = [
    {
      name: "Tiên giới",
      icon: "☁️",
      features: [
        { key: "immortalTreasure", label: "Tầm bảo" },
        { key: "immortalLinhSon", label: "Đi Linh Sơn" },
        { key: "immortalCollectCultivation", label: "Thu tu vi" },
        { key: "immortalCave", label: "Linh điền" },
      ],
    },
  ];
  const CROP_ICONS = {
    "Linh Thảo": ["", "🌱"],
    "Linh Trúc": ["", "🎋"],
    "Thanh Tâm Hoa": ["", "🌼"],
    "Ngọc Lộ Thảo": ["", "🌿"],
    "Xích Linh Quả": ["", "🍎"],
  };
  const ACTION_CLICK_DELAY_MS = 500;
  let isImmortalRunning = false;
  let immortalRunGeneration = 0;
  let isImmortalManualRun = false;
  let immortalFurnaceIntervalId = null;
  let isImmortalFurnaceCheckActive = false;
  let selectedImmortalCaveCrop = readStoredOption(
    IMMORTAL_CAVE_CROP_STORAGE_KEY,
    IMMORTAL_CAVE_CROP_OPTIONS,
    "Linh Thảo",
  );
  let selectedImmortalAlchemyRecipe = readStoredOption(
    IMMORTAL_ALCHEMY_RECIPE_STORAGE_KEY,
    IMMORTAL_ALCHEMY_OPTIONS,
    "Tụ Khí Đan",
  );
  let selectedImmortalCheckInterval = readStoredOption(
    IMMORTAL_CHECK_INTERVAL_STORAGE_KEY,
    IMMORTAL_CHECK_INTERVAL_OPTIONS.map((option) => option.label),
    "1 giây",
  );
  let immortalCheckIntervalMs =
    IMMORTAL_CHECK_INTERVAL_OPTIONS.find(
      (option) => option.label === selectedImmortalCheckInterval,
    )?.milliseconds ?? 1_000;
  function readStoredOption(key, options, defaultValue) {
    try {
      const value = window.localStorage.getItem(key);
      return options.includes(value) ? value : defaultValue;
    } catch (error) {
      console.warn(`[AT-SP] Không đọc được tùy chọn đã lưu (${key}).`, error);
      return defaultValue;
    }
  }

  function storeOption(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (error) {
      console.warn(`[AT-SP] Không lưu được tùy chọn (${key}).`, error);
    }
  }

  function readStoredToggle(key, defaultValue = true) {
    try {
      const value = window.localStorage.getItem(
        `${FEATURE_TOGGLE_STORAGE_PREFIX}${key}`,
      );
      return value === null ? defaultValue : value === "true";
    } catch (error) {
      console.warn(`[AT-SP] Không đọc được trạng thái tự động (${key}).`, error);
      return defaultValue;
    }
  }

  const enabledFeatures = Object.fromEntries(
    AUTOMATION_FEATURE_GROUPS.flatMap((group) =>
      group.features.map((feature) => [
        feature.key,
        readStoredToggle(feature.key),
      ]),
    ),
  );

  function isFeatureEnabled(key) {
    return enabledFeatures[key] !== false;
  }

  function isVisible(element) {
    const view = element.ownerDocument.defaultView;
    if (!view) return false;
    const style = view.getComputedStyle(element);
    const bounds = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      bounds.width > 0 &&
      bounds.height > 0
    );
  }

  function getPageDocuments() {
    const documents = [document];
    const visited = new Set(documents);

    for (let index = 0; index < documents.length; index += 1) {
      for (const frame of documents[index].querySelectorAll("iframe, frame")) {
        const frameDocument = frame.contentDocument;
        if (frameDocument && !visited.has(frameDocument)) {
          visited.add(frameDocument);
          documents.push(frameDocument);
        }
      }
    }

    return documents;
  }

  function findVisible(selector) {
    for (const pageDocument of getPageDocuments()) {
      const element = Array.from(pageDocument.querySelectorAll(selector)).find(isVisible);
      if (element) return element;
    }
    return null;
  }

  function findVisibleMatching(selector, predicate) {
    for (const pageDocument of getPageDocuments()) {
      const element = Array.from(pageDocument.querySelectorAll(selector)).find(
        (candidate) => isVisible(candidate) && predicate(candidate),
      );
      if (element) return element;
    }
    return null;
  }

  function isImmortalActionButtonAvailable(button) {
    return !button.disabled && !button.classList.contains("ghost");
  }

  function isImmortalTabSelected(tab) {
    return (
      tab.classList.contains("on") ||
      tab.getAttribute("aria-selected") === "true"
    );
  }

  function shouldContinue(generation) {
    return (
      generation === immortalRunGeneration &&
      (isImmortalRunning || isImmortalManualRun)
    );
  }

  function waitFor(getElement, timeoutMs = 3_000, generation) {
    return new Promise((resolve) => {
      const deadline = Date.now() + timeoutMs;
      const poll = () => {
        if (!shouldContinue(generation)) {
          resolve(null);
          return;
        }
        const element = getElement();
        if (element || Date.now() >= deadline) {
          resolve(element);
          return;
        }
        window.setTimeout(poll, 100);
      };
      poll();
    });
  }

  function delay(milliseconds, generation) {
    return new Promise((resolve) => {
      window.setTimeout(
        () => resolve(shouldContinue(generation)),
        milliseconds,
      );
    });
  }

  function getVisibleDialog() {
    return findVisible("#dialog-form");
  }

  async function collectImmortalCultivation(generation) {
    if (!isFeatureEnabled("immortalCollectCultivation")) return;

    const characterTab = findVisibleMatching(
      "nav.xs-tabs[aria-label='Tiên giới'] button.xs-tab",
      (button) =>
        button.textContent.replace(/\s+/g, " ").trim() === "Nhân vật",
    );
    if (!characterTab) {
      console.warn("[AT-SP] Không tìm thấy tab Nhân vật để thu tu vi.");
      return;
    }

    if (!isImmortalTabSelected(characterTab)) {
      characterTab.click();
      const characterTabReady = await waitFor(
        () => isImmortalTabSelected(characterTab),
        3_000,
        generation,
      );
      if (!characterTabReady || !shouldContinue(generation)) return;
    }

    const equipmentTab = findVisibleMatching(
      "button.xs-seg-b[role='tab']",
      (button) => button.textContent.trim() === "Trang bị",
    );
    if (!equipmentTab) {
      console.warn("[AT-SP] Không tìm thấy tab Trang bị để thu tu vi.");
      return;
    }

    if (!isImmortalTabSelected(equipmentTab)) {
      equipmentTab.click();
      const equipmentTabReady = await waitFor(
        () => isImmortalTabSelected(equipmentTab),
        3_000,
        generation,
      );
      if (!equipmentTabReady || !shouldContinue(generation)) return;
    }

    const sittingPanel = await waitFor(
      () =>
        findVisibleMatching("section.xs-panel", (panel) => {
          const title = panel.querySelector(".xs-title")?.textContent.trim();
          return title === "Tĩnh tọa";
        }),
      3_000,
      generation,
    );
    if (!sittingPanel || !shouldContinue(generation)) {
      console.warn("[AT-SP] Không tìm thấy mục Tĩnh tọa để thu tu vi.");
      return;
    }

    const collectButton = Array.from(
      sittingPanel.querySelectorAll("button.xb:not(.ghost)"),
    ).find(
      (button) =>
        button.textContent.trim() === "Thu" &&
        isImmortalActionButtonAvailable(button) &&
        isVisible(button),
    );
    if (!collectButton) {
      console.info("[AT-SP] Tiên giới: không có tu vi khả dụng để thu.");
      return;
    }

    collectButton.click();
    console.info("[AT-SP] Tiên giới: đã thu tu vi tĩnh tọa.");
    await delay(ACTION_CLICK_DELAY_MS, generation);
  }

  async function collectImmortalCave(generation) {
    if (!isFeatureEnabled("immortalCave")) return;

    const caveTab = findVisibleMatching(
      "nav.xs-tabs[aria-label='Tiên giới'] button.xs-tab",
      (button) => button.textContent.replace(/\s+/g, " ").trim() === "Động phủ",
    );
    if (!caveTab) {
      console.warn("[AT-SP] Không tìm thấy tab Động phủ trong Tiên giới.");
      return;
    }

    if (!isImmortalTabSelected(caveTab)) {
      caveTab.click();
      const caveTabReady = await waitFor(
        () => isImmortalTabSelected(caveTab),
        3_000,
        generation,
      );
      if (!caveTabReady || !shouldContinue(generation)) return;
    }

    const fieldTab = findVisibleMatching(
      "button.xs-seg-b[role='tab']",
      (button) => button.textContent.trim() === "Linh điền",
    );
    if (!fieldTab) {
      console.warn("[AT-SP] Không tìm thấy tab Linh điền trong Động phủ.");
      return;
    }

    if (!isImmortalTabSelected(fieldTab)) {
      fieldTab.click();
      const fieldTabReady = await waitFor(
        () => isImmortalTabSelected(fieldTab),
        3_000,
        generation,
      );
      if (!fieldTabReady || !shouldContinue(generation)) return;
    }

    const collectAllButton = findVisibleMatching(
      ".xs-acts button",
      (button) =>
        /^Thu hết(?:\s*·\s*\d+)?$/.test(
          button.textContent.replace(/\s+/g, " ").trim(),
        ) &&
        isImmortalActionButtonAvailable(button),
    );
    if (collectAllButton) {
      collectAllButton.click();
      console.info("[AT-SP] Động phủ: đã bấm Thu hết trong Linh điền.");
      await delay(ACTION_CLICK_DELAY_MS, generation);
      if (!shouldContinue(generation)) return;
    }

    const sowAllButton = findVisibleMatching(
      ".xs-acts button",
      (button) =>
        button.textContent.trim() === "Gieo hết" &&
        isImmortalActionButtonAvailable(button),
    );
    if (sowAllButton) {
      sowAllButton.click();
      console.info("[AT-SP] Động phủ: đã mở danh sách gieo Linh điền.");
      const sowDialog = await waitFor(
        () =>
          findVisibleMatching(
            "#dialog-form",
            (form) =>
              form.querySelector("#dialog-title")?.textContent.trim() ===
              "Gieo hết ô trống",
          ),
        3_000,
        generation,
      );
      if (!sowDialog || !shouldContinue(generation)) {
        console.warn("[AT-SP] Động phủ: không mở được danh sách chọn cây gieo.");
        return;
      }

      const closeSowDialog = () => {
        if (!isVisible(sowDialog)) return;
        const closeButton = findVisibleMatching(
          "#dialog-form .dialog-actions button",
          (button) =>
            button.closest("#dialog-form") === sowDialog &&
            button.textContent.trim() === "Đóng" &&
            isImmortalActionButtonAvailable(button),
        );
        if (closeButton) {
          closeButton.click();
        } else {
          console.warn("[AT-SP] Động phủ: không tìm thấy nút Đóng danh sách gieo.");
        }
      };

      const cropRow = findVisibleMatching(
        "#dialog-body .xs-row",
        (row) =>
          row.querySelector(".xs-row-tx > b")?.textContent.trim() ===
          selectedImmortalCaveCrop,
      );
      const sowCropButton = cropRow
        ? findVisibleMatching(
            "#dialog-body .xs-row button.xb.sm:not(.ghost)",
            (button) =>
              button.closest("#dialog-body .xs-row") === cropRow &&
              button.textContent.trim() === "Gieo" &&
              isImmortalActionButtonAvailable(button),
          )
        : null;
      if (!sowCropButton) {
        console.warn(
          `[AT-SP] Động phủ: không tìm thấy nút Gieo khả dụng cho ${selectedImmortalCaveCrop}.`,
        );
        closeSowDialog();
        return;
      }

      sowCropButton.click();
      console.info(
        `[AT-SP] Động phủ: đã gieo ${selectedImmortalCaveCrop} trong Linh điền.`,
      );
      await delay(ACTION_CLICK_DELAY_MS, generation);
      closeSowDialog();
      if (!shouldContinue(generation)) return;
    }
  }

  async function claimImmortalTreasure(generation) {
    if (!isFeatureEnabled("immortalTreasure") && !isFeatureEnabled("immortalLinhSon")) {
      return;
    }

    const huntTab = findVisibleMatching(
      "nav.xs-tabs[aria-label='Tiên giới'] button.xs-tab",
      (button) => button.textContent.replace(/\s+/g, " ").trim() === "Săn",
    );
    if (!huntTab) {
      console.warn("[AT-SP] Không tìm thấy tab Săn để kiểm tra tầm bảo.");
      return;
    }

    const notificationForm = findVisibleMatching("#dialog-form", (form) => {
      return form.querySelector("#dialog-title")?.textContent.trim() === "Thông báo";
    });
    if (notificationForm) {
      const closeButton = findVisibleMatching(
        "#dialog-form .dialog-actions button",
        (button) =>
          button.textContent.trim() === "Đóng" &&
          isImmortalActionButtonAvailable(button),
      );
      if (!closeButton) {
        console.warn("[AT-SP] Không thể đóng thông báo trước khi mở tab Săn.");
        return;
      }
      closeButton.click();
      const dialogClosed = await waitFor(
        () => !findVisible("#dialog-form"),
        3_000,
        generation,
      );
      if (!dialogClosed || !shouldContinue(generation)) return;
    }

    if (
      !huntTab.classList.contains("on") &&
      huntTab.getAttribute("aria-selected") !== "true"
    ) {
      huntTab.click();
    }
    const huntTabActive = await waitFor(
      () =>
        huntTab.classList.contains("on") ||
        huntTab.getAttribute("aria-selected") === "true",
      3_000,
      generation,
    );
    if (!huntTabActive || !shouldContinue(generation)) {
      console.warn("[AT-SP] Không mở được tab Săn để kiểm tra tầm bảo.");
      return;
    }

    const treasureTab = findVisibleMatching(
      "button.xs-seg-b[role='tab']",
      (button) => button.textContent.trim() === "Tầm bảo",
    );
    if (!treasureTab) {
      console.warn("[AT-SP] Không tìm thấy tab Tầm bảo trong mục Săn.");
      return;
    }

    if (!isImmortalTabSelected(treasureTab)) {
      treasureTab.click();
      const treasureTabReady = await waitFor(
        () => isImmortalTabSelected(treasureTab),
        3_000,
        generation,
      );
      if (!treasureTabReady || !shouldContinue(generation)) return;
    }

    if (isFeatureEnabled("immortalTreasure")) {
      const claimButton = findVisibleMatching(
        "button.xb.gold.block:not(.ghost)",
        (button) =>
          isImmortalActionButtonAvailable(button) &&
          button.textContent.replace(/\s+/g, " ").trim() === "Nhận đồ",
      );
      if (claimButton) {
        claimButton.click();
        console.info("[AT-SP] Tiên giới: đã bấm Nhận đồ trong tab Săn.");
        await delay(ACTION_CLICK_DELAY_MS, generation);
        if (!shouldContinue(generation)) return;
      } else {
        console.info("[AT-SP] Tiên giới: tab Săn chưa có chuyến tầm bảo để nhận.");
      }
    }

    if (isFeatureEnabled("immortalLinhSon")) {
      const goButton = await waitFor(
        () => {
          const linhSonRow = findVisibleMatching(
            ".xs-row.xtb-place",
            (row) => row.querySelector("b")?.textContent.trim() === "Linh Sơn",
          );
          return linhSonRow
            ? findVisibleMatching(
                ".xs-row.xtb-place button",
                (button) =>
                  button.closest(".xs-row.xtb-place") === linhSonRow &&
                  isImmortalActionButtonAvailable(button) &&
                  button.textContent.trim() === "Đi",
              )
            : null;
        },
        3_000,
        generation,
      );
      if (!shouldContinue(generation)) return;
      if (!goButton) {
        console.info("[AT-SP] Tiên giới: Linh Sơn chưa sẵn sàng để khởi hành.");
        return;
      }
      goButton.click();
      console.info("[AT-SP] Tiên giới: đã khởi hành đến Linh Sơn.");
      await delay(ACTION_CLICK_DELAY_MS, generation);
    }
  }

  async function checkImmortalFurnaceNotifications(generation, manual = false) {
    const hasEnabledImmortalTask =
      isFeatureEnabled("immortalTreasure") ||
      isFeatureEnabled("immortalLinhSon") ||
      isFeatureEnabled("immortalCollectCultivation") ||
      isFeatureEnabled("immortalCave") ||
      selectedImmortalAlchemyRecipe !== NO_SELECTION_OPTION;
    if (
      (manual
        ? !isImmortalManualRun || generation !== immortalRunGeneration
        : !isImmortalRunning ||
          generation !== immortalRunGeneration ||
          !hasEnabledImmortalTask) ||
      (!manual && isImmortalManualRun) ||
      isImmortalFurnaceCheckActive ||
      getVisibleDialog()
    ) {
      return;
    }

    isImmortalFurnaceCheckActive = true;

    try {
      console.info(
        `[AT-SP] Tiên giới: bắt đầu lượt ${manual ? "Chạy ngay" : "tự động"}.`,
      );
      let immortalNav = findVisible("nav.xs-tabs[aria-label='Tiên giới']");
      if (immortalNav) {
        const returnButton = findVisibleMatching(
          "button[aria-label='Về Hạ giới']",
          isImmortalActionButtonAvailable,
        );
        if (!returnButton) {
          console.warn("[AT-SP] Không tìm thấy nút Về Hạ giới trước khi kiểm tra.");
          return;
        }
        returnButton.click();
        const homeTabAvailable = await waitFor(
          () =>
            findVisibleMatching(
              "button.tab[data-farm='home']",
              () => true,
            ),
          5_000,
          generation,
        );
        if (!homeTabAvailable || !shouldContinue(generation)) return;
      }

      const homeTab = findVisibleMatching(
        "button.tab[data-farm='home']",
        () => true,
      );
      if (!homeTab) {
        console.warn("[AT-SP] Không tìm thấy tab Vườn để vào Tiên giới.");
        return;
      }
      homeTab.click();

      const homeIsActive = await waitFor(
        () =>
          findVisibleMatching(
            "button.tab[data-farm='home']",
            (tab) =>
              tab.classList.contains("active") ||
              tab.getAttribute("aria-selected") === "true",
          ),
        3_000,
        generation,
      );
      if (!homeIsActive || !shouldContinue(generation)) return;

      const enterImmortalButton = await waitFor(
        () =>
          findVisibleMatching(
            "button.btn.fh-cta.fx-up",
            (button) =>
              isImmortalActionButtonAvailable(button) &&
              button.textContent.replace(/\s+/g, " ").includes("Lên Tiên giới"),
          ),
        5_000,
        generation,
      );
      if (!enterImmortalButton || !shouldContinue(generation)) {
        console.warn("[AT-SP] Không tìm thấy nút Lên Tiên giới trong Vườn.");
        return;
      }

      enterImmortalButton.click();
      immortalNav = await waitFor(
        () => findVisible("nav.xs-tabs[aria-label='Tiên giới']"),
        5_000,
        generation,
      );
      if (!immortalNav || !shouldContinue(generation)) {
        console.warn("[AT-SP] Không mở được Tiên giới để kiểm tra lò đan.");
        return;
      }

      if (!shouldContinue(generation)) return;
      await collectImmortalCultivation(generation);
      if (!shouldContinue(generation)) return;
      await collectImmortalCave(generation);
      if (!shouldContinue(generation)) return;
      await claimImmortalTreasure(generation);
      if (!shouldContinue(generation)) return;
      if (selectedImmortalAlchemyRecipe === NO_SELECTION_OPTION) return;

      const craftingTab = findVisibleMatching(
        "nav.xs-tabs[aria-label='Tiên giới'] button.xs-tab",
        (button) => button.textContent.replace(/\s+/g, " ").trim() === "Chế tạo",
      );
      if (!craftingTab) {
        console.warn("[AT-SP] Không tìm thấy tab Chế tạo trong Tiên giới.");
        return;
      }

      if (!isImmortalTabSelected(craftingTab)) {
        craftingTab.click();
        const craftingTabReady = await waitFor(
          () => isImmortalTabSelected(craftingTab),
          3_000,
          generation,
        );
        if (!craftingTabReady || !shouldContinue(generation)) return;
      }

      const alchemyTab = findVisibleMatching(
        "button.xs-seg-b[role='tab']",
        (button) => button.textContent.trim() === "Luyện đan",
      );
      if (!alchemyTab) {
        console.warn("[AT-SP] Không tìm thấy tab Luyện đan trong Chế tạo.");
        return;
      }

      if (!isImmortalTabSelected(alchemyTab)) {
        alchemyTab.click();
        const alchemyTabReady = await waitFor(
          () => isImmortalTabSelected(alchemyTab),
          3_000,
          generation,
        );
        if (!alchemyTabReady || !shouldContinue(generation)) return;
      }

      const openFurnaceButton = await waitFor(
        () =>
          findVisibleMatching(
            "button.xb.gold.block.pulse:not(.ghost)",
            (button) =>
              isImmortalActionButtonAvailable(button) &&
              button.textContent.replace(/\s+/g, " ").trim() === "Mở lò",
          ),
        5_000,
        generation,
      );
      if (!shouldContinue(generation)) return;
      if (!openFurnaceButton) {
        console.info("[AT-SP] Tiên giới: hiện không có nút Mở lò khả dụng.");
      } else {
        openFurnaceButton.click();
        console.info("[AT-SP] Tiên giới: đã bấm Mở lò trong Chế tạo · Luyện đan.");
        await delay(ACTION_CLICK_DELAY_MS, generation);
        if (!shouldContinue(generation)) return;
      }

      const brewButton = await waitFor(
        () => {
          const alchemyRow = findVisibleMatching(
            ".xs-row",
            (row) =>
              row.querySelector(".xs-row-tx > b")?.textContent.trim() ===
              selectedImmortalAlchemyRecipe,
          );
          if (!alchemyRow) return null;
          return findVisibleMatching(
            ".xs-row button.xb.sm:not(.ghost)",
            (button) =>
              button.closest(".xs-row") === alchemyRow &&
              isImmortalActionButtonAvailable(button) &&
              button.textContent.replace(/\s+/g, " ").trim() === "Luyện",
          );
        },
        5_000,
        generation,
      );
      if (!shouldContinue(generation)) return;
      if (!brewButton) {
        console.info(
          `[AT-SP] Tiên giới: ${selectedImmortalAlchemyRecipe} chưa đủ nguyên liệu hoặc không có nút Luyện khả dụng.`,
        );
        return;
      }
      brewButton.click();
      console.info(
        `[AT-SP] Tiên giới: đã bấm Luyện ${selectedImmortalAlchemyRecipe}.`,
      );
      await delay(ACTION_CLICK_DELAY_MS, generation);
    } finally {
      const returnButton = findVisibleMatching(
        "button[aria-label='Về Hạ giới']",
        isImmortalActionButtonAvailable,
      );
      returnButton?.click();
      if (returnButton) {
        await new Promise((resolve) =>
          window.setTimeout(resolve, ACTION_CLICK_DELAY_MS),
        );
      }
      isImmortalFurnaceCheckActive = false;
    }
  }

  const controlPanel = document.createElement("section");
  function setCompactSpacing(element, padding = "0") {
    element.style.setProperty("margin", "0", "important");
    element.style.setProperty("padding", padding, "important");
    element.style.setProperty("box-sizing", "border-box");
  }

  controlPanel.setAttribute(
    "aria-label",
    `Điều khiển tự động ${WORLD_LABEL}`,
  );
  Object.assign(controlPanel.style, {
    position: "fixed",
    left: "8px",
    right: "auto",
    bottom: "46px",
    zIndex: "2147483647",
    display: "grid",
    gap: "7px",
    boxSizing: "border-box",
    width: "min(260px, calc(100vw - 16px))",
    maxHeight: "calc(100vh - 16px)",
    overflowY: "auto",
    padding: "5px",
    border: "1px solid #dce8dd",
    borderRadius: "12px",
    color: "#203528",
    background: "linear-gradient(145deg, #ffffff, #f3f8f2)",
    font: "500 13px system-ui, sans-serif",
    boxShadow: "0 10px 32px #183b2540",
  });
  setCompactSpacing(controlPanel, "5px");

  const panelHeader = document.createElement("div");
  Object.assign(panelHeader.style, {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    minHeight: "28px",
    padding: "0",
    borderBottom: "1px solid #e4ece4",
    cursor: "grab",
    touchAction: "none",
    userSelect: "none",
  });
  const dragIcon = document.createElement("span");
  dragIcon.textContent = "⠿";
  dragIcon.setAttribute("aria-hidden", "true");
  Object.assign(dragIcon.style, {
    color: "#60816a",
    fontSize: "16px",
    lineHeight: "1",
  });
  const panelHeading = document.createElement("div");
  Object.assign(panelHeading.style, {
    display: "flex",
    alignItems: "center",
    flex: "1",
  });
  const panelTitle = document.createElement("strong");
  panelTitle.textContent = `Auto ${WORLD_LABEL}`;
  panelTitle.style.fontSize = "12px";
  panelHeading.append(panelTitle);

  const updateLink = document.createElement("a");
  updateLink.href =
    "https://raw.githubusercontent.com/thanhnguyenduyy/lazy-warriors-farm-auto/refs/heads/main/script.tien-gioi.user.js";
  updateLink.target = "_blank";
  updateLink.rel = "noopener noreferrer";
  updateLink.setAttribute("aria-label", "Cập nhật userscript");
  updateLink.title = "Cập nhật userscript";
  Object.assign(updateLink.style, {
    display: "grid",
    placeItems: "center",
    flex: "0 0 22px",
    width: "22px",
    height: "22px",
    color: "#60816a",
    textDecoration: "none",
    cursor: "pointer",
  });
  const updateIcon = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  );
  updateIcon.setAttribute("width", "16");
  updateIcon.setAttribute("height", "16");
  updateIcon.setAttribute("viewBox", "0 0 24 24");
  updateIcon.setAttribute("fill", "none");
  updateIcon.setAttribute("stroke", "currentColor");
  updateIcon.setAttribute("stroke-width", "2");
  updateIcon.setAttribute("stroke-linecap", "round");
  updateIcon.setAttribute("stroke-linejoin", "round");
  updateIcon.setAttribute("aria-hidden", "true");
  for (const pathData of [
    "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
    "m7 10 5 5 5-5",
    "M12 15V3",
  ]) {
    const path = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "path",
    );
    path.setAttribute("d", pathData);
    updateIcon.append(path);
  }
  updateLink.append(updateIcon);

  const expandButton = document.createElement("button");
  expandButton.type = "button";
  expandButton.textContent = PANEL_ICON;
  expandButton.setAttribute(
    "aria-label",
    `Mở bảng điều khiển ${WORLD_LABEL}`,
  );
  expandButton.setAttribute("aria-expanded", "false");
  expandButton.title = `Mở bảng điều khiển ${WORLD_LABEL}`;
  Object.assign(expandButton.style, {
    display: "grid",
    placeItems: "center",
    flex: "0 0 27px",
    width: "27px",
    height: "27px",
    padding: "0",
    border: "0",
    background: "transparent",
    color: "#e5a900",
    font: "20px/1 system-ui, sans-serif",
    cursor: "pointer",
    lineHeight: "1",
  });
  panelHeader.append(dragIcon, panelHeading, updateLink, expandButton);

  const panelContent = document.createElement("div");
  Object.assign(panelContent.style, {
    display: "none",
    gap: "4px",
    margin: "0",
    padding: "0",
  });
  setCompactSpacing(panelContent);

  function createCropSelect(
    labelText,
    ariaLabel,
    options,
    selectedValue,
    onChange,
    targetContainer,
  ) {
    const row = document.createElement("label");
    Object.assign(row.style, {
      display: "flex",
      alignItems: "center",
      gap: "3px",
      minWidth: "0",
      minHeight: "24px",
      margin: "0",
      padding: "0",
      color: "#425849",
      fontSize: "11px",
      cursor: "pointer",
    });
    setCompactSpacing(row);

    const labelSpan = document.createElement("span");
    labelSpan.textContent = labelText;
    Object.assign(labelSpan.style, {
      flex: "0 0 auto",
      fontSize: "10.5px",
      fontWeight: "600",
      whiteSpace: "nowrap",
    });
    row.append(labelSpan);

    const optionControl = document.createElement("span");
    Object.assign(optionControl.style, {
      display: "flex",
      alignItems: "center",
      gap: "2px",
      flex: "1 1 auto",
      minWidth: "0",
      margin: "0",
      padding: "0",
    });
    setCompactSpacing(optionControl);

    const cropIcon = document.createElement("img");
    cropIcon.alt = "";
    cropIcon.draggable = false;
    cropIcon.decoding = "async";
    Object.assign(cropIcon.style, {
      flex: "0 0 18px",
      width: "18px",
      height: "18px",
      margin: "0",
      padding: "0",
      objectFit: "contain",
      borderRadius: "4px",
    });
    setCompactSpacing(cropIcon);

    const cropFallback = document.createElement("span");
    cropFallback.setAttribute("aria-hidden", "true");
    Object.assign(cropFallback.style, {
      display: "none",
      flex: "0 0 18px",
      width: "18px",
      textAlign: "center",
      fontSize: "14px",
      lineHeight: "18px",
    });

    const select = document.createElement("select");
    select.setAttribute("aria-label", ariaLabel);
    Object.assign(select.style, {
      boxSizing: "border-box",
      width: "100%",
      minWidth: "0",
      height: "23px",
      margin: "0",
      padding: "1px 3px",
      border: "1px solid #d5e1d6",
      borderRadius: "6px",
      background: "#fff",
      color: "#263c2d",
      font: "10.5px system-ui, sans-serif",
    });
    setCompactSpacing(select, "1px 3px");

    for (const optionLabel of options) {
      const option = document.createElement("option");
      option.value = optionLabel;
      option.textContent = optionLabel;
      select.append(option);
    }
    select.value = selectedValue;
    function updateCropIcon(value) {
      const [asset, fallback] = CROP_ICONS[value] ?? ["", "🌱"];
      cropFallback.textContent = fallback;
      cropIcon.style.display = asset ? "block" : "none";
      cropFallback.style.display = asset ? "none" : "block";
      if (asset) cropIcon.src = `/img/farm/i-${asset}.webp`;
    }
    cropIcon.addEventListener("error", () => {
      cropIcon.style.display = "none";
      cropFallback.style.display = "block";
    });
    updateCropIcon(selectedValue);
    select.addEventListener("change", () => {
      updateCropIcon(select.value);
      onChange(select.value);
    });
    optionControl.append(cropIcon, cropFallback, select);
    row.append(optionControl);
    targetContainer.append(row);
    return select;
  }

  function createSimpleSelect(
    labelText,
    ariaLabel,
    options,
    selectedValue,
    onChange,
    targetContainer,
  ) {
    const row = document.createElement("label");
    Object.assign(row.style, {
      display: "grid",
      gridTemplateColumns: "minmax(0, 1fr)",
      gap: "2px",
      minWidth: "0",
      alignContent: "start",
      margin: "0",
      padding: "0",
      color: "#425849",
      fontSize: "11px",
      cursor: "pointer",
    });
    setCompactSpacing(row);

    const label = document.createElement("span");
    label.textContent = labelText;
    label.title = labelText;
    Object.assign(label.style, {
      minWidth: "0",
      overflow: "hidden",
      fontSize: "9px",
      fontWeight: "600",
      whiteSpace: "nowrap",
      textOverflow: "ellipsis",
    });
    row.append(label);

    const select = document.createElement("select");
    select.setAttribute("aria-label", ariaLabel);
    Object.assign(select.style, {
      boxSizing: "border-box",
      width: "100%",
      minWidth: "0",
      height: "22px",
      margin: "0",
      padding: "1px 3px",
      border: "1px solid #d5e1d6",
      borderRadius: "6px",
      background: "#fff",
      color: "#263c2d",
      font: "9.5px system-ui, sans-serif",
    });
    setCompactSpacing(select, "1px 3px");
    for (const optionLabel of options) {
      const option = document.createElement("option");
      option.value = optionLabel;
      option.textContent = optionLabel;
      select.append(option);
    }
    select.value = selectedValue;
    select.addEventListener("change", () => onChange(select.value));
    row.append(select);
    targetContainer.append(row);
    return select;
  }

  function createFeatureList() {
    const featureList = document.createElement("div");
    Object.assign(featureList.style, {
      display: "grid",
      gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
      gap: "3px 6px",
      margin: "0",
      padding: "0",
    });
    setCompactSpacing(featureList);
    return featureList;
  }

  function appendFeatureToggle(feature, featureList) {
    const featureLabel = document.createElement("label");
    Object.assign(featureLabel.style, {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "3px",
      minHeight: "21px",
      margin: "0",
      padding: "0",
      color: "#425849",
      fontSize: "11px",
      cursor: "pointer",
    });
    setCompactSpacing(featureLabel);
    featureLabel.append(document.createTextNode(feature.label));

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = isFeatureEnabled(feature.key);
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", `Tự động ${feature.label}`);
    const toggleTrack = document.createElement("span");
    Object.assign(toggle.style, {
      position: "absolute",
      inset: "0",
      width: "30px",
      height: "18px",
      margin: "0",
      opacity: "0",
      cursor: "pointer",
    });
    setCompactSpacing(toggle);
    Object.assign(toggleTrack.style, {
      position: "relative",
      display: "block",
      flex: "0 0 30px",
      width: "30px",
      height: "18px",
      borderRadius: "999px",
      background: toggle.checked ? "#25834d" : "#c5cec7",
      transition: "background 120ms ease",
    });
    const toggleKnob = document.createElement("span");
    Object.assign(toggleKnob.style, {
      position: "absolute",
      top: "2px",
      left: toggle.checked ? "14px" : "2px",
      width: "14px",
      height: "14px",
      borderRadius: "50%",
      background: "#fff",
      boxShadow: "0 1px 3px #0003",
      transition: "left 120ms ease",
      pointerEvents: "none",
    });
    toggleTrack.append(toggle, toggleKnob);
    toggle.addEventListener("change", () => {
      enabledFeatures[feature.key] = toggle.checked;
      toggleTrack.style.background = toggle.checked ? "#25834d" : "#c5cec7";
      toggleKnob.style.left = toggle.checked ? "14px" : "2px";
      storeOption(
        `${FEATURE_TOGGLE_STORAGE_PREFIX}${feature.key}`,
        String(toggle.checked),
      );
      console.info(
        `[AT-SP] Tự động ${feature.label}: ${toggle.checked ? "bật" : "tắt"}.`,
      );
      if (feature.onChange) feature.onChange(toggle.checked);
    });
    featureLabel.append(toggleTrack);
    featureList.append(featureLabel);
  }

  const immortalSettingsPanel = document.createElement("div");
  immortalSettingsPanel.setAttribute("role", "tabpanel");
  immortalSettingsPanel.id = `${SCRIPT_ID_PREFIX}-settings-immortal`;
  Object.assign(immortalSettingsPanel.style, {
    display: "grid",
    gap: "6px",
    margin: "0",
    padding: "5px",
    border: "1px solid #e3ebe2",
    borderRadius: "10px",
    background: "#fff",
  });
  setCompactSpacing(immortalSettingsPanel, "5px");

  const immortalSettingsHeading = document.createElement("strong");
  immortalSettingsHeading.textContent = "☁️ Tiên giới · Chung";
  Object.assign(immortalSettingsHeading.style, {
    margin: "0",
    paddingBottom: "3px",
    borderBottom: "1px solid #edf1ed",
    color: "#304837",
    fontSize: "11px",
  });
  setCompactSpacing(immortalSettingsHeading, "0 0 3px");
  const immortalControl = document.createElement("button");
  immortalControl.type = "button";
  immortalControl.setAttribute("aria-pressed", "false");
  Object.assign(immortalControl.style, {
    width: "100%",
    minHeight: "32px",
    margin: "0",
    padding: "6px 8px",
    border: "0",
    borderRadius: "10px",
    color: "#fff",
    background: "#157347",
    font: "700 13px system-ui, sans-serif",
    cursor: "pointer",
    boxShadow: "0 3px 8px #15734733",
  });
  setCompactSpacing(immortalControl, "6px 8px");

  const immortalFeatures = AUTOMATION_FEATURE_GROUPS.find(
    (group) => group.name === "Tiên giới",
  ).features;

  const immortalCaveControl = document.createElement("div");
  Object.assign(immortalCaveControl.style, {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: "3px",
    margin: "0",
    padding: "4px",
    border: "1px solid #e3ebe2",
    borderRadius: "8px",
    background: "#fff",
  });
  setCompactSpacing(immortalCaveControl, "4px");

  const immortalAlchemyControl = document.createElement("div");
  Object.assign(immortalAlchemyControl.style, {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: "3px",
    margin: "0",
    padding: "4px",
    border: "1px solid #e3ebe2",
    borderRadius: "8px",
    background: "#fff",
  });
  setCompactSpacing(immortalAlchemyControl, "4px");

  const immortalIntervalControl = document.createElement("label");
  Object.assign(immortalIntervalControl.style, {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "6px",
    minHeight: "26px",
    margin: "0",
    color: "#425849",
    font: "600 11px system-ui, sans-serif",
  });
  setCompactSpacing(immortalIntervalControl);
  immortalIntervalControl.append(
    document.createTextNode("Chu kỳ kiểm tra:"),
  );

  const immortalIntervalSelect = document.createElement("select");
  immortalIntervalSelect.setAttribute(
    "aria-label",
    "Chu kỳ kiểm tra Tiên giới",
  );
  Object.assign(immortalIntervalSelect.style, {
    minWidth: "100px",
    margin: "0",
    padding: "4px 6px",
    border: "1px solid #d5e1d6",
    borderRadius: "7px",
    background: "#fff",
    color: "#263c2d",
    font: "11px system-ui, sans-serif",
  });
  setCompactSpacing(immortalIntervalSelect, "4px 6px");
  for (const optionData of IMMORTAL_CHECK_INTERVAL_OPTIONS) {
    const option = document.createElement("option");
    option.value = optionData.label;
    option.textContent = optionData.label;
    immortalIntervalSelect.append(option);
  }
  immortalIntervalSelect.value = selectedImmortalCheckInterval;
  immortalIntervalSelect.addEventListener("change", () => {
    const selectedOption = IMMORTAL_CHECK_INTERVAL_OPTIONS.find(
      (option) => option.label === immortalIntervalSelect.value,
    );
    if (!selectedOption) return;
    selectedImmortalCheckInterval = selectedOption.label;
    immortalCheckIntervalMs = selectedOption.milliseconds;
    storeOption(
      IMMORTAL_CHECK_INTERVAL_STORAGE_KEY,
      selectedImmortalCheckInterval,
    );
    if (isImmortalRunning) {
      scheduleImmortalFurnaceChecks(immortalRunGeneration);
    }
    updateImmortalControl();
    console.info(
      `[AT-SP] Chu kỳ kiểm tra Tiên giới: ${selectedImmortalCheckInterval}.`,
    );
  });
  immortalIntervalControl.append(immortalIntervalSelect);

  const immortalAreaTabs = document.createElement("div");
  immortalAreaTabs.setAttribute("role", "tablist");
  immortalAreaTabs.setAttribute("aria-label", "Khu vực cài đặt Tiên giới");
  Object.assign(immortalAreaTabs.style, {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "3px",
    margin: "0",
    padding: "2px",
    borderRadius: "9px",
    background: "#eaf1ea",
  });
  setCompactSpacing(immortalAreaTabs, "2px");

  const immortalAreaPanels = document.createElement("div");
  Object.assign(immortalAreaPanels.style, {
    margin: "0",
    padding: "0",
  });
  setCompactSpacing(immortalAreaPanels);

  const immortalAreaGroups = [
    {
      key: "general",
      label: "Chung",
      icon: null,
      featureKeys: [],
      control: immortalIntervalControl,
    },
    {
      key: "character",
      label: "Nhân vật",
      icon: "nav-x-char.webp",
      featureKeys: ["immortalCollectCultivation"],
    },
    {
      key: "cave",
      label: "Động phủ",
      icon: "nav-x-cave.webp",
      featureKeys: ["immortalCave"],
    },
    {
      key: "crafting",
      label: "Chế tạo",
      icon: "nav-x-furnace.webp",
      featureKeys: [],
      control: immortalAlchemyControl,
    },
    {
      key: "hunt",
      label: "Săn",
      icon: "nav-x-hunt.webp",
      featureKeys: ["immortalTreasure", "immortalLinhSon"],
    },
    {
      key: "trial",
      label: "Thử thách",
      icon: "nav-x-trial.webp",
      featureKeys: [],
    },
    {
      key: "sect",
      label: "Tông Môn",
      icon: "nav-x-sect.webp",
      featureKeys: [],
    },
  ];
  const immortalAreaTabEntries = [];

  for (const [index, group] of immortalAreaGroups.entries()) {
    const selected = index === 0;
    const tab = document.createElement("button");
    tab.type = "button";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(selected));
    tab.setAttribute("aria-controls", `${SCRIPT_ID_PREFIX}-immortal-${group.key}`);
    Object.assign(tab.style, {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "3px",
      minWidth: "0",
      margin: "0",
      padding: "5px 2px",
      border: "0",
      borderRadius: "7px",
      color: selected ? "#fff" : "#53675a",
      background: selected ? "#25834d" : "transparent",
      font: "700 9px system-ui, sans-serif",
      whiteSpace: "nowrap",
      cursor: "pointer",
    });
    setCompactSpacing(tab, "5px 2px");

    let icon;
    if (group.icon) {
      icon = document.createElement("img");
      icon.src = `/img/farm/${group.icon}`;
      icon.alt = "";
      icon.draggable = false;
      icon.decoding = "async";
      Object.assign(icon.style, {
        flex: "0 0 14px",
        width: "14px",
        height: "14px",
        margin: "0",
        padding: "0",
        objectFit: "contain",
      });
      setCompactSpacing(icon);
    } else {
      icon = document.createElement("span");
      icon.textContent = "⚙️";
      icon.setAttribute("aria-hidden", "true");
    }

    const label = document.createElement("span");
    label.textContent = group.label;
    label.style.overflow = "hidden";
    label.style.textOverflow = "ellipsis";
    tab.append(icon, label);
    immortalAreaTabs.append(tab);

    const panel = document.createElement("div");
    panel.setAttribute("role", "tabpanel");
    panel.id = `${SCRIPT_ID_PREFIX}-immortal-${group.key}`;
    panel.hidden = !selected;
    Object.assign(panel.style, {
      display: selected ? "grid" : "none",
      gap: "5px",
      margin: "0",
      padding: "5px",
      border: "1px solid #e3ebe2",
      borderRadius: "10px",
      background: "#fff",
    });
    setCompactSpacing(panel, "5px");

    const groupFeatures = immortalFeatures.filter((feature) =>
      group.featureKeys.includes(feature.key),
    );
    if (groupFeatures.length > 0) {
      const featureList = createFeatureList();
      for (const feature of groupFeatures) {
        appendFeatureToggle(feature, featureList);
      }
      panel.append(featureList);
    }
    if (group.key === "cave") panel.append(immortalCaveControl);
    if (group.control) panel.append(group.control);
    if (
      groupFeatures.length === 0 &&
      !group.control &&
      group.key !== "cave"
    ) {
      const emptyNote = document.createElement("small");
      emptyNote.textContent = "Chưa có tùy chọn cho mục này.";
      emptyNote.style.color = "#66776b";
      emptyNote.style.fontSize = "10px";
      setCompactSpacing(emptyNote);
      panel.append(emptyNote);
    }

    immortalAreaPanels.append(panel);
    immortalAreaTabEntries.push({ tab, panel });
  }

  immortalAreaTabs.addEventListener("click", (event) => {
    const clickedTab = event.target.closest("button[role='tab']");
    const selectedEntry = immortalAreaTabEntries.find(
      (entry) => entry.tab === clickedTab,
    );
    if (!selectedEntry) return;

    for (const entry of immortalAreaTabEntries) {
      const active = entry === selectedEntry;
      entry.tab.setAttribute("aria-selected", String(active));
      entry.tab.style.color = active ? "#fff" : "#53675a";
      entry.tab.style.background = active ? "#25834d" : "transparent";
      entry.panel.hidden = !active;
      entry.panel.style.display = active ? "grid" : "none";
    }
  });

  const immortalRunNowLabel = document.createElement("label");
  Object.assign(immortalRunNowLabel.style, {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3px",
    minHeight: "21px",
    margin: "0",
    padding: "0",
    color: "#425849",
    fontSize: "11px",
    cursor: "pointer",
  });
  setCompactSpacing(immortalRunNowLabel);
  immortalRunNowLabel.append(document.createTextNode("Chạy ngay"));

  const immortalRunNowInput = document.createElement("input");
  immortalRunNowInput.type = "checkbox";
  immortalRunNowInput.checked = false;
  immortalRunNowInput.setAttribute("role", "switch");
  immortalRunNowInput.setAttribute(
    "aria-label",
    "Chạy ngay một lượt kiểm tra Tiên giới",
  );
  Object.assign(immortalRunNowInput.style, {
    position: "absolute",
    inset: "0",
    width: "30px",
    height: "18px",
    margin: "0",
    opacity: "0",
    cursor: "pointer",
  });
  setCompactSpacing(immortalRunNowInput);

  const immortalRunNowTrack = document.createElement("span");
  Object.assign(immortalRunNowTrack.style, {
    position: "relative",
    display: "block",
    flex: "0 0 30px",
    width: "30px",
    height: "18px",
    borderRadius: "999px",
    background: "#c5cec7",
    transition: "background 120ms ease",
  });
  const immortalRunNowKnob = document.createElement("span");
  Object.assign(immortalRunNowKnob.style, {
    position: "absolute",
    top: "2px",
    left: "2px",
    width: "14px",
    height: "14px",
    borderRadius: "50%",
    background: "#fff",
    boxShadow: "0 1px 3px #0003",
    transition: "left 120ms ease",
    pointerEvents: "none",
  });
  immortalRunNowTrack.append(immortalRunNowInput, immortalRunNowKnob);
  immortalRunNowLabel.append(immortalRunNowTrack);
  immortalRunNowInput.addEventListener("change", () => {
    if (!immortalRunNowInput.checked) return;
    immortalRunNowTrack.style.background = "#25834d";
    immortalRunNowKnob.style.left = "14px";
    void runImmortalFurnaceNow();
  });

  const immortalScheduleNote = document.createElement("small");
  immortalScheduleNote.textContent =
    "Gạt bật để chạy một lượt ngay; xong sẽ tự tắt. Các mục Tiên giới đang bật dùng chu kỳ ở tab Chung.";
  Object.assign(immortalScheduleNote.style, {
    color: "#66776b",
    fontSize: "10px",
    lineHeight: "1.3",
  });
  setCompactSpacing(immortalScheduleNote);
  immortalSettingsPanel.append(
    immortalSettingsHeading,
    immortalControl,
    immortalAreaTabs,
    immortalAreaPanels,
    immortalRunNowLabel,
    immortalScheduleNote,
  );

  const worldPanels = document.createElement("div");
  Object.assign(worldPanels.style, {
    margin: "0",
    padding: "0",
  });
  setCompactSpacing(worldPanels);
  worldPanels.append(immortalSettingsPanel);

  function readControlPosition() {
    try {
      const stored = window.localStorage.getItem(CONTROL_POSITION_STORAGE_KEY);
      if (!stored) return null;
      const position = JSON.parse(stored);
      if (
        !Number.isFinite(position?.left) ||
        !Number.isFinite(position?.top)
      ) {
        console.warn("[AT-SP] Tọa độ bảng điều khiển đã lưu không hợp lệ.");
        return null;
      }
      return position;
    } catch (error) {
      console.warn("[AT-SP] Không đọc được vị trí bảng điều khiển đã lưu.", error);
      return null;
    }
  }

  function saveControlPosition(left, top) {
    storeOption(CONTROL_POSITION_STORAGE_KEY, JSON.stringify({ left, top }));
  }

  function setImportantStyles(element, styles) {
    for (const [property, value] of Object.entries(styles)) {
      element.style.setProperty(property, value, "important");
    }
  }

  function applyPanelAppearance(expanded) {
    setImportantStyles(controlPanel, {
      position: "fixed",
      "z-index": "2147483647",
      display: "grid",
      "box-sizing": "border-box",
      width: expanded ? "min(270px, calc(100vw - 72px))" : "22px",
      height: expanded ? "auto" : "22px",
      "max-height": expanded ? "calc(100vh - 16px)" : "22px",
      gap: expanded ? "7px" : "0",
      padding: expanded ? "5px" : "0",
      border: expanded ? "1px solid #dce8dd" : "0",
      background: expanded
        ? "linear-gradient(145deg, #ffffff, #f3f8f2)"
        : "transparent",
      "box-shadow": expanded ? "0 10px 32px #183b2540" : "none",
      "border-radius": expanded ? "12px" : "0",
      "overflow-y": expanded ? "auto" : "visible",
    });
    setImportantStyles(panelHeader, {
      display: "flex",
      "box-sizing": "border-box",
      width: "100%",
      "min-height": expanded ? "28px" : "22px",
      height: expanded ? "28px" : "22px",
      gap: expanded ? "6px" : "0",
      "justify-content": expanded ? "initial" : "center",
      "border-bottom": expanded ? "1px solid #e4ece4" : "0",
    });
    setImportantStyles(panelContent, {
      display: expanded ? "grid" : "none",
    });
    setImportantStyles(dragIcon, {
      display: expanded ? "block" : "none",
    });
    setImportantStyles(panelHeading, {
      display: expanded ? "flex" : "none",
    });
    setImportantStyles(updateLink, {
      display: expanded ? "grid" : "none",
      "place-items": "center",
      flex: "0 0 22px",
      width: "22px",
      height: "22px",
      "min-width": "22px",
      "max-width": "22px",
      "box-sizing": "border-box",
      margin: "0",
      padding: "0",
      color: "#60816a",
      "text-decoration": "none",
      cursor: "pointer",
    });
    setImportantStyles(expandButton, {
      appearance: "none",
      "-webkit-appearance": "none",
      display: "grid",
      "place-items": "center",
      flex: expanded ? "0 0 27px" : "0 0 22px",
      width: expanded ? "27px" : "22px",
      height: expanded ? "27px" : "22px",
      "min-width": expanded ? "27px" : "22px",
      "max-width": expanded ? "27px" : "22px",
      "box-sizing": "border-box",
      margin: "0",
      padding: "0",
      border: "0",
      outline: "0",
      background: "transparent",
      "border-radius": "0",
      color: "#e5a900",
      "text-align": "center",
      "text-indent": "0",
      "text-transform": "none",
      "letter-spacing": "normal",
      "text-shadow": "none",
      "white-space": "nowrap",
      font: expanded
        ? "20px/1 system-ui, sans-serif"
        : "15px/1 system-ui, sans-serif",
      "line-height": "1",
      opacity: expanded ? "1" : "0.28",
      cursor: "pointer",
    });
  }

  function clampControlPosition(left, top) {
    const margin = 8;
    const bounds = controlPanel.getBoundingClientRect();
    return {
      left: Math.max(margin, Math.min(left, window.innerWidth - bounds.width - margin)),
      top: Math.max(margin, Math.min(top, window.innerHeight - bounds.height - margin)),
    };
  }

  const savedControlPosition = readControlPosition();
  if (savedControlPosition) {
    controlPanel.style.left = `${savedControlPosition.left}px`;
    controlPanel.style.top = `${savedControlPosition.top}px`;
    controlPanel.style.right = "auto";
    controlPanel.style.bottom = "auto";
  }

  let dragState = null;

  function startPanelDrag(event, element) {
    if (event.button !== 0 && event.pointerType !== "touch") return;
    const bounds = controlPanel.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      offsetX: event.clientX - bounds.left,
      offsetY: event.clientY - bounds.top,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    controlPanel.style.left = `${bounds.left}px`;
    controlPanel.style.top = `${bounds.top}px`;
    controlPanel.style.right = "auto";
    controlPanel.style.bottom = "auto";
    element.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  panelHeader.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button, a")) return;
    if (event.button !== 0 && event.pointerType !== "touch") return;
    const bounds = controlPanel.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      offsetX: event.clientX - bounds.left,
      offsetY: event.clientY - bounds.top,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    controlPanel.style.left = `${bounds.left}px`;
    controlPanel.style.top = `${bounds.top}px`;
    controlPanel.style.right = "auto";
    controlPanel.style.bottom = "auto";
    panelHeader.style.cursor = "grabbing";
    panelHeader.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  panelHeader.addEventListener("pointermove", (event) => {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    const dx = event.clientX - dragState.startX;
    const dy = event.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) > 5) dragState.moved = true;
    if (!dragState.moved) return;
    const position = clampControlPosition(
      event.clientX - dragState.offsetX,
      event.clientY - dragState.offsetY,
    );
    controlPanel.style.left = `${position.left}px`;
    controlPanel.style.top = `${position.top}px`;
  });
  function finishPanelDrag(event) {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    const wasMoved = dragState.moved;
    const bounds = controlPanel.getBoundingClientRect();
    const position = clampControlPosition(bounds.left, bounds.top);
    controlPanel.style.left = `${position.left}px`;
    controlPanel.style.top = `${position.top}px`;
    panelHeader.style.cursor = "grab";
    dragState = null;
    if (wasMoved) {
      saveControlPosition(position.left, position.top);
      event.stopImmediatePropagation();
    }
  }
  panelHeader.addEventListener("pointerup", finishPanelDrag);
  panelHeader.addEventListener("pointercancel", finishPanelDrag);
  window.addEventListener("resize", () => {
    if (!controlPanel.isConnected) return;
    const bounds = controlPanel.getBoundingClientRect();
    const position = clampControlPosition(bounds.left, bounds.top);
    controlPanel.style.left = `${position.left}px`;
    controlPanel.style.top = `${position.top}px`;
    controlPanel.style.right = "auto";
    controlPanel.style.bottom = "auto";
    saveControlPosition(position.left, position.top);
  });

  function setControlPanelExpanded(expanded) {
    expandButton.setAttribute("aria-expanded", String(expanded));
    expandButton.setAttribute(
      "aria-label",
      `${expanded ? "Thu gọn" : "Mở"} bảng điều khiển ${WORLD_LABEL}`,
    );
    expandButton.title = `${expanded ? "Thu gọn" : "Mở"} bảng điều khiển ${WORLD_LABEL}`;
    expandButton.textContent = PANEL_ICON;
    applyPanelAppearance(expanded);
  }
  expandButton.addEventListener("click", () => {
    setControlPanelExpanded(expandButton.getAttribute("aria-expanded") !== "true");
  });
  expandButton.addEventListener("mouseenter", () => {
    if (expandButton.getAttribute("aria-expanded") !== "true") {
      expandButton.style.setProperty("opacity", "0.85", "important");
    }
  });
  expandButton.addEventListener("mouseleave", () => {
    if (expandButton.getAttribute("aria-expanded") !== "true") {
      expandButton.style.setProperty("opacity", "0.28", "important");
    }
  });
  applyPanelAppearance(false);
  panelContent.append(worldPanels);
  controlPanel.append(panelHeader, panelContent);

  createCropSelect(
    "Gieo:",
    "Cây gieo mặc định trong Linh điền",
    IMMORTAL_CAVE_CROP_OPTIONS,
    selectedImmortalCaveCrop,
    (value) => {
      selectedImmortalCaveCrop = value;
      storeOption(IMMORTAL_CAVE_CROP_STORAGE_KEY, value);
      console.info(`[AT-SP] Cây gieo mặc định trong Linh điền: ${value}.`);
    },
    immortalCaveControl,
  );
  createSimpleSelect(
    "Luyện đan:",
    "Đan dược tự động trong Chế tạo",
    IMMORTAL_ALCHEMY_OPTIONS,
    selectedImmortalAlchemyRecipe,
    (value) => {
      selectedImmortalAlchemyRecipe = value;
      storeOption(IMMORTAL_ALCHEMY_RECIPE_STORAGE_KEY, value);
      console.info(`[AT-SP] Đan dược tự động trong Chế tạo: ${value}.`);
    },
    immortalAlchemyControl,
  );
  function updateImmortalControl() {
    immortalControl.textContent = isImmortalRunning
      ? "⏸ Dừng tự động Tiên giới"
      : "▶ Bật tự động Tiên giới";
    immortalControl.setAttribute("aria-pressed", String(isImmortalRunning));
    immortalControl.style.background = isImmortalRunning ? "#b42318" : "#157347";
    immortalControl.title = isImmortalRunning
      ? "Tiên giới đang kiểm tra theo các tùy chọn đã bật; bấm để dừng riêng Tiên giới."
      : `Bấm để bật lịch Tiên giới: các mục đang bật được kiểm tra mỗi ${selectedImmortalCheckInterval}.`;
  }

  async function runImmortalFurnaceNow() {
    if (
      immortalRunNowInput.disabled ||
      isImmortalManualRun
    ) {
      return;
    }

    const generation = immortalRunGeneration;
    isImmortalManualRun = true;
    immortalRunNowInput.disabled = true;
    immortalRunNowTrack.style.background = "#25834d";
    immortalRunNowKnob.style.left = "14px";

    try {
      if (
        !isFeatureEnabled("immortalTreasure") &&
        !isFeatureEnabled("immortalLinhSon") &&
        !isFeatureEnabled("immortalCollectCultivation") &&
        !isFeatureEnabled("immortalCave") &&
        selectedImmortalAlchemyRecipe === NO_SELECTION_OPTION
      ) {
        console.info("[AT-SP] Chạy ngay Tiên giới: bật ít nhất một tùy chọn Tiên giới trước.");
        return;
      }

      await checkImmortalFurnaceNotifications(generation, true);
    } catch (error) {
      console.error("[AT-SP] Lỗi khi chạy ngay Tiên giới.", error);
    } finally {
      isImmortalManualRun = false;
      immortalRunNowInput.checked = false;
      immortalRunNowInput.disabled = false;
      immortalRunNowTrack.style.background = "#c5cec7";
      immortalRunNowKnob.style.left = "2px";
    }
  }

  function scheduleImmortalFurnaceChecks(generation) {
    if (immortalFurnaceIntervalId !== null) {
      window.clearInterval(immortalFurnaceIntervalId);
      immortalFurnaceIntervalId = null;
    }
    if (!isImmortalRunning) return;
    immortalFurnaceIntervalId = window.setInterval(
      () => void checkImmortalFurnaceNotifications(generation),
      immortalCheckIntervalMs,
    );
  }

  immortalControl.addEventListener("click", () => {
    if (isImmortalRunning) {
      isImmortalRunning = false;
      immortalRunGeneration += 1;
      if (immortalFurnaceIntervalId !== null) {
        window.clearInterval(immortalFurnaceIntervalId);
        immortalFurnaceIntervalId = null;
      }
      updateImmortalControl();
      console.info("[AT-SP] Đã dừng tự động Tiên giới.");
      return;
    }

    isImmortalRunning = true;
    immortalRunGeneration += 1;
    scheduleImmortalFurnaceChecks(immortalRunGeneration);
    updateImmortalControl();
    console.info(
      `[AT-SP] Đã bật tự động Tiên giới; kiểm tra mỗi ${selectedImmortalCheckInterval}.`,
    );
  });

  updateImmortalControl();
  document.body.append(controlPanel);
  if (savedControlPosition) {
    const bounds = controlPanel.getBoundingClientRect();
    const position = clampControlPosition(bounds.left, bounds.top);
    controlPanel.style.left = `${position.left}px`;
    controlPanel.style.top = `${position.top}px`;
    saveControlPosition(position.left, position.top);
  }

})();
