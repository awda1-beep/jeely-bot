"use strict";

const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();
// Администратор JEELY
const ADMIN_ID = "6534556386";

function isAdmin() {
  const userId = String(tg?.initDataUnsafe?.user?.id || "");
  return userId === ADMIN_ID;
}
const $ = id => document.getElementById(id);
const SAVE_KEY = "jeelySave";

const DEFAULT = {
  coins: 0,
  totalClicks: 0,
  totalEarned: 0,
  totalUpgrades: 0,
  shards: 0,
  stars: 0,
  earned: 0,
  clicks: 0,
  power: 1,
  auto: 0,
  energy: 1000,
  maxEnergy: 1000,
  clickCost: 50,
  autoCost: 250,
  energyCost: 500,
  prestige: 0,
  pets: [],
  activePet: null,
  skins: ["default"],
  skin: "default",
  dailyDate: "",
  lastSave: Date.now()
};

function loadState() {
  try {
    const old = JSON.parse(localStorage.getItem(SAVE_KEY) || "{}");
    return {
      ...DEFAULT,
      ...old,
      pets: Array.isArray(old.pets) ? old.pets : [],
      skins: Array.isArray(old.skins) ? old.skins : ["default"]
    };
  } catch {
    return { ...DEFAULT };
  }
}

let game = loadState();
let toastTimer;
let activeBoostUntil = 0;
let currentCategory = "skins";
let adminAuthorized = false;
let referralLink = "";
let tapBusy = false;
let lastServerGain = 0;

game.coins = Math.max(0, Number(game.coins) || 0);
game.shards = Math.max(0, Number(game.shards) || 0);
game.stars = Math.max(0, Number(game.stars) || 0);
game.energy = Math.max(0, Number(game.energy) || 0);
game.maxEnergy = Math.max(1000, Number(game.maxEnergy) || 1000);
game.energy = Math.min(game.energy, game.maxEnergy);

const PETS = [
  { id: "slime", name: "Желейка", icon: "🟢", bonus: 0.05 },
  { id: "fox", name: "Кристальный лис", icon: "🦊", bonus: 0.10 },
  { id: "dragon", name: "Неоновый дракон", icon: "🐉", bonus: 0.20 },
  { id: "cosmo", name: "Космо-зверь", icon: "👾", bonus: 0.35 },
  { id: "phoenix", name: "Фиолетовый феникс", icon: "🔥", bonus: 0.50 },
  { id: "starpet", name: "STAR Guardian", icon: "🌟", bonus: 0.75 }
];

const SKINS = [
  { id: "default", name: "Обычный", icon: "💜", description: "Классический кристалл" },
  { id: "fire", name: "Огненный", icon: "🔥", description: "+15% к клику", price: 5000, currency: "coins" },
  { id: "ice", name: "Ледяной", icon: "🧊", description: "+20% к восстановлению энергии", price: 3, currency: "shards" },
  { id: "toxic", name: "Токсичный", icon: "☢️", description: "+10% к автодобыче", price: 8000, currency: "coins" },
  { id: "cosmic", name: "Космический", icon: "🌌", description: "+15% к клику и автодобыче", price: 8, currency: "shards" },
  { id: "golden", name: "Золотой", icon: "👑", description: "+25% ко всей добыче", price: 20, currency: "shards" },
  { id: "star", name: "STAR Guardian", icon: "⭐", description: "+30% к клику и автодобыче", price: 3, currency: "stars", legendary: true }
];

const SHOP = {
  skins: SKINS.filter(s => s.id !== "default"),
  boosters: [
    { id: "double", name: "Удвоение дохода", icon: "⚡", description: "x2 к добыче на 10 минут", price: 2000, currency: "coins" },
    { id: "restore", name: "Восстановление", icon: "🔋", description: "Полностью восстановить энергию", price: 1500, currency: "coins" },
    { id: "shardboost", name: "Shard Boost", icon: "💎", description: "Получить 1 Shard", price: 2, currency: "shards" }
  ],
  eggs: [
    { id: "egg", name: "Обычное яйцо", icon: "🥚", description: "Случайный питомец", price: 2500, currency: "coins" },
    { id: "epicegg", name: "Эпическое яйцо", icon: "💜", description: "Повышенный шанс редкого питомца", price: 5, currency: "shards" },
    { id: "staregg", name: "STAR яйцо", icon: "🌟", description: "Шанс получить легендарного питомца", price: 1, currency: "stars", legendary: true }
  ],
  cases: [
    { id: "basiccase", name: "Базовый кейс", icon: "📦", description: "Coins и предметы", price: 5000, currency: "coins" },
    { id: "legendarycase", name: "Легендарный кейс", icon: "🎁", description: "Редкие награды", price: 10, currency: "shards" },
    { id: "starcase", name: "STAR кейс", icon: "🌌", description: "Шанс на легендарную награду", price: 2, currency: "stars", legendary: true }
  ],
  vip: [
    { id: "vip", name: "VIP на 24 часа", icon: "👑", description: "Особый статус", price: 15, currency: "shards" },
    { id: "starvip", name: "STAR VIP", icon: "🌟", description: "Легендарный статус", price: 5, currency: "stars", legendary: true }
  ]
};

function save() {
  game.lastSave = Date.now();
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(game));
  } catch (error) {
    console.error("Ошибка сохранения", error);
    toast("Не удалось сохранить прогресс");
  }
}

function fmt(n) {
  return Math.floor(Number(n) || 0).toLocaleString("ru-RU");
}

function toast(message) {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function level() {
  return Math.floor(Math.sqrt(game.earned / 100)) + 1;
}

function activePet() {
  return PETS.find(p => p.id === game.activePet);
}

function petMultiplier() {
  return 1 + (activePet()?.bonus || 0);
}

function skinBonus(type) {
  switch (game.skin) {
    case "fire": return type === "click" ? 0.15 : 0;
    case "ice": return type === "energy" ? 0.20 : 0;
    case "toxic": return type === "auto" ? 0.10 : 0;
    case "cosmic":
    case "star": return type === "click" || type === "auto" ? (game.skin === "star" ? 0.30 : 0.15) : 0;
    case "golden": return 0.25;
    default: return 0;
  }
}

function multiplier(type) {
  return petMultiplier() * (1 + game.prestige * 0.1) * (1 + skinBonus(type));
}

function addCoins(amount) {
  const value = Math.max(0, Math.floor(amount));
  game.coins += value;
  game.earned += value;
  game.totalEarned += value;
}

function spend(currency, amount) {
  if (!["coins", "shards", "stars"].includes(currency)) return false;
  if (game[currency] < amount) {
    toast("Недостаточно валюты!");
    return false;
  }
  game[currency] -= amount;
  return true;
}

function showPage(id, button) {
  if (id === "admin" && !isAdmin()) {
    toast("⛔ Доступ запрещён!");
    return;
  }
  document.querySelectorAll(".page").forEach(p => {
    p.classList.toggle("active", p.id === id);
  });
  document.querySelectorAll(".nav-item").forEach(b => b.classList.remove("active"));

  if (button) {
    button.classList.add("active");
  } else {
    document.querySelector(`.nav-item[onclick*="'${id}'"]`)?.classList.add("active");
  }

  if (id === "referrals") loadReferrals();
  if (id === "tasks") loadTasks();
}

let taskProgressSyncAt = 0;
let taskProgressSyncBusy = false;

async function syncTaskProgress() {
  if (taskProgressSyncBusy) return;
  if (Date.now() - taskProgressSyncAt < 15000) return;

  taskProgressSyncBusy = true;
  taskProgressSyncAt = Date.now();

  try {
    await api("/api/tasks/progress", {
      stats: {
        totalClicks: game.totalClicks,
        totalEarned: game.totalEarned,
        totalUpgrades: game.totalUpgrades,
        level: level(),
        prestige: game.prestige
      }
    });

    const tasksPage = $("tasks");
    if (tasksPage?.classList.contains("active")) {
      await loadTasks();
    }
  } catch (error) {
    console.error("Ошибка синхронизации заданий:", error);
    taskProgressSyncAt = 0;
  } finally {
    taskProgressSyncBusy = false;
  }
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function applyServerState(state) {
  if (!state || typeof state !== "object") return;

  if (state.coins != null) game.coins = Math.max(0, num(state.coins));
  if (state.shards != null) game.shards = Math.max(0, num(state.shards));
  if (state.stars != null) game.stars = Math.max(0, num(state.stars));
  if (state.energy != null) game.energy = Math.max(0, num(state.energy));
  if (state.maxEnergy != null) game.maxEnergy = Math.max(1, num(state.maxEnergy, game.maxEnergy));
  if (state.totalClicks != null) game.totalClicks = Math.max(0, num(state.totalClicks));
  if (state.totalEarned != null) game.totalEarned = Math.max(0, num(state.totalEarned));
  if (state.totalUpgrades != null) game.totalUpgrades = Math.max(0, num(state.totalUpgrades));
  if (state.prestige != null) game.prestige = Math.max(0, num(state.prestige));
  if (state.clicks != null) game.clicks = Math.max(0, num(state.clicks));
  if (state.earned != null) game.earned = Math.max(0, num(state.earned));

  game.energy = Math.min(game.energy, game.maxEnergy);
}

async function loadServerState() {
  try {
    const data = await api("/api/game/state");
    applyServerState(data.state || data);
    if (data.gain != null) lastServerGain = Math.max(0, num(data.gain));
    render();
    save();
  } catch (error) {
    console.error("Не удалось загрузить серверное состояние:", error);
  }
}

function render() {
  $("coins").textContent = fmt(game.coins);
  $("shards").textContent = fmt(game.shards);
  $("stars").textContent = fmt(game.stars);

  $("level").textContent = "Уровень " + level();
  $("prestige").textContent = "Престиж: " + game.prestige;

  $("energyText").textContent = `${Math.floor(game.energy)} / ${game.maxEnergy}`;
  $("energyBar").style.width = `${100 * game.energy / game.maxEnergy}%`;

  let clickGain = lastServerGain || Math.floor(game.power * multiplier("click"));
  if (!lastServerGain && Date.now() < activeBoostUntil) clickGain *= 2;
  $("gainLabel").textContent = `+${fmt(clickGain)} 🪙 за клик`;

  $("powerInfo").textContent = "Уровень " + game.power;
  $("autoInfo").textContent = game.auto + " в секунду";
  $("energyUpgradeInfo").textContent = fmt(game.maxEnergy) + " энергии";

  $("powerCost").textContent = fmt(game.clickCost) + " 🪙";
  $("autoCost").textContent = fmt(game.autoCost) + " 🪙";
  $("energyCost").textContent = fmt(game.energyCost) + " 🪙";

  $("totalClicks").textContent = fmt(game.clicks);
  $("totalEarned").textContent = fmt(game.earned);
  $("petCount").textContent = game.pets.length;
  $("skinCount").textContent = game.skins.length;

  const skin = SKINS.find(s => s.id === game.skin) || SKINS[0];
  $("activeSkin").textContent = `${skin.icon} ${skin.name}`;
  document.querySelector(".crystal-icon").textContent = skin.icon;

  const user = tg?.initDataUnsafe?.user;
  $("playerName").textContent = user?.first_name || "Игрок JEELY";
  $("telegramId").textContent = user ? `Telegram ID: ${user.id}` : "Telegram не подключён";

  $("dailyButton").disabled = game.dailyDate === today();
  $("dailyButton").textContent = game.dailyDate === today() ? "Получено" : "Забрать";

  renderShop();
  renderPets();
  syncTaskProgress();
}

function showFloatingGain(gain) {
  const crystal = document.getElementById("mainCrystal");
  if (!crystal) return;

  const popup = document.createElement("div");
  popup.className = "floating-gain";
  popup.textContent = `+${gain} 🪙`;

  popup.style.left = `${35 + Math.random() * 30}%`;
  popup.style.top = "35%";

  crystal.appendChild(popup);

  setTimeout(() => popup.remove(), 900);
}

function localTapCrystal() {
  if (game.energy < 1) {
    toast("⚡ Энергия закончилась!");
    return;
  }

  game.energy -= 1;
  game.clicks++;
  game.totalClicks++;

  let gain = game.power * multiplier("click");
  if (Date.now() < activeBoostUntil) gain *= 2;

  if (Math.random() < 0.05) {
    gain *= 3;
    toast("💥 Критический клик!");
  }

  gain = Math.max(1, Math.floor(gain));
  lastServerGain = 0;
  addCoins(gain);
  showFloatingGain(gain);
  render();
  save();
}

async function tapCrystal() {
  if (tapBusy) return;

  if (!tg?.initData) {
    localTapCrystal();
    return;
  }

  tapBusy = true;

  try {
    const data = await api("/api/game/click");
    applyServerState(data.state || data);

    const gain = Math.max(1, Math.floor(num(data.gain, 1)));
    lastServerGain = gain;
    showFloatingGain(gain);

    if (data.critical) toast("💥 Критический клик!");

    render();
    save();
  } catch (error) {
    const message = String(error.message || "Ошибка сервера");
    if (/энерг/i.test(message) || /energy/i.test(message)) {
      toast(message.includes("⚡") ? message : "⚡ Энергия закончилась!");
    } else {
      console.error("Серверный клик недоступен, локальный режим:", error);
      localTapCrystal();
    }
  } finally {
    tapBusy = false;
  }
}

function buyUpgrade(type) {
  if (type === "power") {
    if (!spend("coins", game.clickCost)) return;
    game.power++;
    game.clickCost = Math.ceil(game.clickCost * 1.65);
  } else if (type === "auto") {
    if (!spend("coins", game.autoCost)) return;
    game.auto++;
    game.autoCost = Math.ceil(game.autoCost * 1.8);
  } else if (type === "energy") {
    if (!spend("coins", game.energyCost)) return;
    game.maxEnergy += 100;
    game.energy = game.maxEnergy;
    game.energyCost = Math.ceil(game.energyCost * 1.9);
  } else {
    return;
  }
  game.totalUpgrades++;

  toast("⚡ Улучшение куплено!");
  render();
  save();
}

function claimDaily() {
  if (game.dailyDate === today()) {
    toast("Награда уже получена!");
    return;
  }

  game.dailyDate = today();
  const reward = 500 + Math.floor(Math.random() * 501);
  addCoins(reward);

  render();
  save();
  toast(`🎁 Получено ${fmt(reward)} 🪙!`);
}

function shopCategory(category, button) {
  currentCategory = category;
  document.querySelectorAll(".shop-tab").forEach(b => b.classList.remove("active"));
  button?.classList.add("active");
  renderShop();
}

function renderShop() {
  const root = $("shopItems");
  if (!root) return;
  root.replaceChildren();

  const symbols = { coins: "🪙", shards: "💎", stars: "⭐" };

  (SHOP[currentCategory] || []).forEach(item => {
    const owned = currentCategory === "skins" && game.skins.includes(item.id);

    const card = document.createElement("article");
    card.className = "shop-item";
    if (item.legendary) card.classList.add("legendary");

    const icon = document.createElement("div");
    icon.className = "item-icon";
    icon.textContent = item.icon;

    const name = document.createElement("strong");
    name.textContent = item.name;

    const description = document.createElement("small");
    description.textContent = item.description;

    const price = document.createElement("div");
    price.className = "price";
    price.textContent = `${fmt(item.price)} ${symbols[item.currency]}`;

    const button = document.createElement("button");
    button.className = "primary-button";
    button.textContent = owned ? (game.skin === item.id ? "Надет" : "Куплено") : "Купить";
    button.disabled = owned;

    button.addEventListener("click", () => buyItem(item));

    card.append(icon, name, description, price, button);
    root.appendChild(card);
  });
}

function buyItem(item) {
  if (currentCategory === "skins" && game.skins.includes(item.id)) {
    toast("Этот скин уже есть!");
    return;
  }

  if (!spend(item.currency, item.price)) return;

  if (currentCategory === "skins") {
    game.skins.push(item.id);
    game.skin = item.id;
    toast("🎨 Скин куплен и надет!");
  } else if (item.id === "double") {
    activeBoostUntil = Date.now() + 10 * 60 * 1000;
    toast("⚡ Доход x2 на 10 минут!");
  } else if (item.id === "restore") {
    game.energy = game.maxEnergy;
    toast("🔋 Энергия восстановлена!");
  } else if (item.id === "shardboost") {
    game.shards += 1;
    toast("💎 Получен 1 Shard!");
  } else if (item.id.endsWith("egg")) {
    hatchEgg(item.id);
  } else if (item.id.endsWith("case")) {
    openCase(item.id);
  } else if (item.id === "vip" || item.id === "starvip") {
    toast("👑 Покупка записана. VIP-статус требует серверной активации.");
  }

  render();
  save();
}

function hatchEgg(id) {
  let candidates = PETS.filter(p => !game.pets.includes(p.id));

  if (id === "staregg") {
    candidates = candidates.filter(p => p.id === "starpet");
  } else if (id === "epicegg") {
    candidates = candidates.filter(p => ["dragon", "cosmo", "phoenix"].includes(p.id));
  } else {
    candidates = candidates.filter(p => p.id !== "starpet");
  }

  if (!candidates.length) {
    game.coins += 1000;
    toast("Все питомцы этой редкости собраны. Возврат 1000 🪙.");
    return;
  }

  let pet;
  if (id === "staregg") {
    pet = Math.random() < 0.03 ? candidates[0] : null;
  } else if (id === "epicegg") {
    pet = candidates[Math.floor(Math.random() * candidates.length)];
  } else {
    pet = candidates[Math.floor(Math.random() * candidates.length)];
  }

  if (!pet) {
    toast("Яйцо пустое! Питомец решил поспать.");
    return;
  }

  game.pets.push(pet.id);
  if (!game.activePet) game.activePet = pet.id;
  toast(`🐾 Получен питомец: ${pet.name}!`);
}

function openCase(id) {
  const roll = Math.random();

  if (id === "starcase") {
    if (roll < 0.005) {
      game.stars += 1;
      toast("🌟 ЛЕГЕНДАРНО! Выпала STAR!");
    } else if (roll < 0.15) {
      game.shards += 2;
      toast("💎 Выпало 2 Shards!");
    } else {
      addCoins(5000);
      toast("📦 Выпало 5000 🪙!");
    }
  } else if (id === "legendarycase") {
    if (roll < 0.005) {
      game.stars += 1;
      toast("🌟 Легендарная находка: STAR!");
    } else if (roll < 0.35) {
      game.shards += 2;
      toast("💎 Выпало 2 Shards!");
    } else {
      addCoins(5000);
      toast("🎁 Выпало 5000 🪙!");
    }
  } else {
    addCoins(1000 + Math.floor(Math.random() * 4001));
    toast("📦 Базовый кейс открыт!");
  }
}

function renderPets() {
  const root = $("petList");
  root.replaceChildren();

  if (!game.pets.length) {
    const empty = document.createElement("div");
    empty.className = "info-card";
    empty.textContent = "Питомцев пока нет. Загляни за яйцом в магазин!";
    root.appendChild(empty);
    return;
  }

  game.pets.forEach(id => {
    const pet = PETS.find(p => p.id === id);
    if (!pet) return;

    const card = document.createElement("div");
    card.className = "item-card";

    const icon = document.createElement("div");
    icon.className = "item-icon";
    icon.textContent = pet.icon;

    const description = document.createElement("div");
    description.className = "item-description";

    const name = document.createElement("strong");
    name.textContent = pet.name;

    const bonus = document.createElement("small");
    bonus.textContent = `+${Math.round(pet.bonus * 100)}% к добыче`;

    description.append(name, bonus);

    const button = document.createElement("button");
    button.className = "secondary-button";
    button.textContent = game.activePet === id ? "Активен" : "Выбрать";
    button.disabled = game.activePet === id;
    button.addEventListener("click", () => {
      game.activePet = id;
      render();
      save();
      toast("🐾 Питомец выбран!");
    });

    card.append(icon, description, button);
    root.appendChild(card);
  });
}

function doPrestige() {
  if (game.earned < 100000) {
    toast("Для престижа нужно заработать 100 000 🪙!");
    return;
  }

  if (!confirm("Престиж сбросит Coins и улучшения. Питомцы, скины и Shards останутся. Продолжить?")) return;

  game.prestige++;
  game.coins = 0;
  game.earned = 0;
  game.clicks = 0;
  game.power = 1;
  game.auto = 0;
  game.clickCost = 50;
  game.autoCost = 250;
  game.energyCost = 500;
  game.maxEnergy = 1000;
  game.energy = 1000;

  render();
  save();
  toast("♻️ Престиж получен! Постоянный бонус вырос.");
}

/* Telegram-authenticated server requests */
async function api(path, payload = {}) {
  if (!tg?.initData) throw new Error("Открой игру внутри Telegram");

  const response = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": tg.initData
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Ошибка сервера");
  return data;
}

async function loadTasks() {
  const taskGroups = {
    easy: $("easyTasks"),
    medium: $("mediumTasks"),
    hard: $("hardTasks")
  };

  const tasks = [
    { id: "easy_clicks", group: "easy", title: "Сделать 100 кликов", target: 100, reward: "500 🪙", amount: 500, currency: "coins", progress: () => game.totalClicks },
    { id: "easy_earned", group: "easy", title: "Заработать 1 000 Coins", target: 1000, reward: "1 000 🪙", amount: 1000, currency: "coins", progress: () => game.totalEarned },
    { id: "easy_upgrade", group: "easy", title: "Купить 1 улучшение", target: 1, reward: "1 500 🪙", amount: 1500, currency: "coins", progress: () => game.totalUpgrades },
    { id: "medium_clicks", group: "medium", title: "Сделать 5 000 кликов", target: 5000, reward: "3 💎", amount: 3, currency: "shards", progress: () => game.totalClicks },
    { id: "medium_level", group: "medium", title: "Достичь 10 уровня", target: 10, reward: "5 💎", amount: 5, currency: "shards", progress: () => level() },
    { id: "medium_referrals", group: "medium", title: "Пригласить 5 друзей", target: 5, reward: "7 💎", amount: 7, currency: "shards", progress: () => Number($("refCount")?.textContent || 0) },
    { id: "hard_clicks", group: "hard", title: "Сделать 100 000 кликов", target: 100000, reward: "1 ⭐", amount: 1, currency: "stars", progress: () => game.totalClicks },
    { id: "hard_level", group: "hard", title: "Достичь 50 уровня", target: 50, reward: "2 ⭐", amount: 2, currency: "stars", progress: () => level() },
    { id: "hard_prestige", group: "hard", title: "Получить 10 престижей", target: 10, reward: "3 ⭐", amount: 3, currency: "stars", progress: () => game.prestige }
  ];

  let savedTasks = {};

  try {
    const data = await api("/api/tasks");
    (data.tasks || []).forEach(task => {
      savedTasks[task.task_id] = task;
    });
  } catch (error) {
    console.error("Не удалось загрузить задания:", error);
  }

  Object.values(taskGroups).forEach(group => group.replaceChildren());

  tasks.forEach(task => {
    const current = Math.min(task.target, Math.max(0, Number(task.progress()) || 0));
    const percent = Math.floor(current / task.target * 100);
    const claimed = Number(savedTasks[task.id]?.claimed || 0) === 1;

    const card = document.createElement("div");
    card.className = "item-card";

    const description = document.createElement("div");
    description.className = "item-description";

    const title = document.createElement("strong");
    title.textContent = task.title;

    const progressText = document.createElement("small");
    progressText.textContent = `${current.toLocaleString("ru-RU")} / ${task.target.toLocaleString("ru-RU")} (${percent}%)`;

    const bar = document.createElement("div");
    bar.className = "progress-track";

    const fill = document.createElement("div");
    fill.className = "progress-fill";
    fill.style.width = percent + "%";

    bar.appendChild(fill);

    const reward = document.createElement("small");
    reward.textContent = "Награда: " + task.reward;

    description.append(title, progressText, bar, reward);

    if (claimed) {
      const status = document.createElement("small");
      status.textContent = "✅ Награда получена";
      description.appendChild(status);
    } else if (current >= task.target) {
      const button = document.createElement("button");
      button.textContent = "🎁 Забрать награду";
      button.onclick = () => claimTask(task.id);
      description.appendChild(button);
    }

    card.appendChild(description);
    taskGroups[task.group].appendChild(card);
  });
}

async function claimTask(taskId) {
  try {
    const data = await api("/api/tasks/claim", { taskId });

    const currency = data.currency;
    if (!["coins", "shards", "stars"].includes(currency)) {
      throw new Error("Неизвестная валюта награды");
    }

    game[currency] += Number(data.reward || 0);

    render();
    save();

    await loadTasks();
    toast("🎁 Награда получена!");
  } catch (error) {
    toast(error.message);
  }
}

async function loadReferrals() {
  try {
    const data = await api("/api/referrals");

    $("refCount").textContent = data.count;
    $("refPending").textContent = data.pendingCoins;
    $("refLink").textContent = data.link || "Ссылка не настроена";

    referralLink = data.link || "";

    const root = $("milestones");
    root.replaceChildren();

    [
      { count: 5, reward: "2 💎 Shards" },
      { count: 10, reward: "5 000 🪙 Coins" },
      { count: 25, reward: "1 ⭐ STAR" }
    ].forEach(m => {
      const row = document.createElement("div");
      row.className = "item-card";
      const text = document.createElement("div");
      text.className = "item-description";
      const title = document.createElement("strong");
      title.textContent = `${m.count} друзей`;
      const desc = document.createElement("small");
      desc.textContent = `Награда: ${m.reward}`;
      text.append(title, desc);
      row.appendChild(text);
      root.appendChild(row);
    });
  } catch (error) {
    $("refLink").textContent = error.message;
  }
}

async function copyReferral() {
  if (!referralLink) return toast("Ссылка пока не загружена");
  try {
    await navigator.clipboard.writeText(referralLink);
    toast("🔗 Ссылка скопирована!");
  } catch {
    toast("Не удалось скопировать ссылку");
  }
}

async function claimReferralRewards() {
  try {
    const data = await api("/api/referrals/claim");
    game.coins += Number(data.coins || 0);
    game.shards += Number(data.shards || 0);
    game.stars += Number(data.stars || 0);
    render();
    save();
    await loadReferrals();
    toast("🎁 Реферальные награды получены!");
  } catch (error) {
    toast(error.message);
  }
}

async function adminLogin() {
  if (!isAdmin()) {
    toast("⛔ У тебя нет доступа!");
    return;
  }
  if (!tg?.initData) {
    toast("Админ-панель работает через Telegram");
    return;
  }

  try {
    await api("/api/admin/check");
    adminAuthorized = true;
    $("adminLogin").classList.add("hidden");
    $("adminTools").classList.remove("hidden");
    toast("👑 Доступ подтверждён сервером!");
  } catch (error) {
    toast(error.message);
  }
}

function adminSelectCurrency(currency) {
  const currencies = {
    coins: "🪙 Coins",
    shards: "💎 Shards",
    stars: "⭐ STAR"
  };

  if (!currencies[currency]) return;

  $("adminCurrency").value = currency;
  $("adminSelectedCurrency").textContent =
    "Выбрано: " + currencies[currency];

  toast("Выбрана валюта: " + currencies[currency]);
}

async function adminGrant() {
  if (!isAdmin() || !adminAuthorized) {
    return toast("⛔ Нет доступа!");
  }

  const target = $("adminTarget").value.trim();
  const amount = Math.floor(Number($("adminAmount").value));
  const currency = $("adminCurrency").value;

  if (!/^\d+$/.test(target) || !Number.isSafeInteger(amount) || amount < 1) {
    return toast("Проверь Telegram ID и сумму");
  }

  try {
    const data = await api("/api/admin/grant", {
      targetId: target,
      amount,
      currency
    });

    if (String(tg?.initDataUnsafe?.user?.id) === target) {
      game[currency] += amount;
      render();
      save();
    }

    $("adminAmount").value = "";
    toast(data.message || "Валюта выдана сервером");
  } catch (error) {
    toast(error.message);
  }
}

function adminLogout() {
  adminAuthorized = false;
  $("adminTools").classList.add("hidden");
  $("adminLogin").classList.remove("hidden");
  toast("Выход из админки");
}

function tick() {
  const regen = 1 + skinBonus("energy");
  game.energy = Math.min(game.maxEnergy, game.energy + regen);

  if (game.auto > 0) {
    let income = game.auto * multiplier("auto");
    if (Date.now() < activeBoostUntil) income *= 2;
    addCoins(income);
  }

  render();
}

function init() {
  const adminTab = $("adminTab");

  if (adminTab) {
    adminTab.classList.toggle("hidden", !isAdmin());
  }
  const elapsed = Math.max(0, Math.floor((Date.now() - (game.lastSave || Date.now())) / 1000));
  game.energy = Math.min(game.maxEnergy, game.energy + elapsed);

  render();

  if (tg?.initDataUnsafe?.start_param) {
    // Реферальный код передаётся серверу при первом запросе /api/referrals.
  }

  loadServerState();
  loadReferrals();
  loadTasks();
  setInterval(tick, 1000);
  setInterval(save, 5000);
  console.log("JEELY BOT 3.0 PURPLE EDITION ready");
}

init();
