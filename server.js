"use strict";

const express = require("express");
const crypto = require("crypto");
const Database = require("better-sqlite3");
const path = require("path");

const app = express();

const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = process.env.BOT_TOKEN;
const BOT_USERNAME = (process.env.BOT_USERNAME || "").replace(/^@/, "");
const APP_SHORT_NAME = process.env.APP_SHORT_NAME || "";
const ADMIN_IDS = (process.env.ADMIN_IDS || "")
  .split(",")
  .map(v => v.trim())
  .filter(Boolean);

const ENERGY_REGEN_MS = 2000;

if (!BOT_TOKEN) {
  throw new Error("Не задан BOT_TOKEN");
}

if (!BOT_USERNAME || !APP_SHORT_NAME) {
  console.warn("BOT_USERNAME или APP_SHORT_NAME не настроены. Реферальные ссылки будут недоступны.");
}

app.use(express.json({ limit: "30kb" }));
app.use(express.static(path.join(__dirname, "public")));

const db = new Database(path.join(__dirname, "jeely.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  referral_code TEXT UNIQUE NOT NULL,
  referred_by TEXT,
  pending_coins INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  shards INTEGER NOT NULL DEFAULT 0,
  stars INTEGER NOT NULL DEFAULT 0,
  claimed_milestones TEXT NOT NULL DEFAULT '[]',
  energy INTEGER NOT NULL DEFAULT 100,
  energy_max INTEGER NOT NULL DEFAULT 100,
  energy_updated_at INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  total_clicks INTEGER NOT NULL DEFAULT 0,
  earned INTEGER NOT NULL DEFAULT 0,
  total_earned INTEGER NOT NULL DEFAULT 0,
  total_upgrades INTEGER NOT NULL DEFAULT 0,
  prestige INTEGER NOT NULL DEFAULT 0,
  click_power INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inviter_id TEXT NOT NULL,
  invited_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS player_tasks (
  user_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  claimed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, task_id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);
`);

function ensureColumn(table, name, sqlType) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(column => column.name === name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${sqlType}`);
  }
}

ensureColumn("users", "energy", "INTEGER NOT NULL DEFAULT 100");
ensureColumn("users", "energy_max", "INTEGER NOT NULL DEFAULT 100");
ensureColumn("users", "energy_updated_at", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "clicks", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "total_clicks", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "earned", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "total_earned", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "total_upgrades", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "prestige", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "click_power", "INTEGER NOT NULL DEFAULT 1");

function verifyTelegramInitData(initData) {
  if (!initData || typeof initData !== "string") {
    throw new Error("Нет данных Telegram");
  }

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");

  if (!receivedHash) {
    throw new Error("Отсутствует подпись Telegram");
  }

  const authDate = Number(params.get("auth_date"));

  if (!Number.isFinite(authDate) ||
      Math.floor(Date.now() / 1000) - authDate > 86400 ||
      authDate > Math.floor(Date.now() / 1000) + 60) {
    throw new Error("Данные Telegram устарели или некорректны");
  }

  const entries = [];

  for (const [key, value] of params.entries()) {
    if (key !== "hash") entries.push([key, value]);
  }

  entries.sort((a, b) => a[0].localeCompare(b[0]));

  const dataCheckString = entries
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = crypto
    .createHmac("sha256", "WebAppData")
    .update(BOT_TOKEN)
    .digest();

  const calculatedHash = crypto
    .createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  const a = Buffer.from(calculatedHash, "hex");
  const b = Buffer.from(receivedHash, "hex");

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error("Подпись Telegram не прошла проверку");
  }

  const userText = params.get("user");
  if (!userText) throw new Error("Telegram не передал пользователя");

  let user;
  try {
    user = JSON.parse(userText);
  } catch {
    throw new Error("Некорректные данные пользователя Telegram");
  }

  if (!user || !user.id) {
    throw new Error("Не найден Telegram ID");
  }

  return {
    id: String(user.id),
    startParam: params.get("start_param") || ""
  };
}

function auth(req, res, next) {
  try {
    const initData = req.get("X-Telegram-Init-Data");
    req.telegramUser = verifyTelegramInitData(initData);
    next();
  } catch (error) {
    res.status(401).json({ error: error.message });
  }
}

function referralLink(code) {
  if (!BOT_USERNAME || !APP_SHORT_NAME) return "";

  return `https://t.me/${BOT_USERNAME}/${APP_SHORT_NAME}?startapp=${encodeURIComponent(code)}`;
}

const findUser = db.prepare("SELECT * FROM users WHERE id = ?");
const createUser = db.prepare(`
  INSERT OR IGNORE INTO users (id, referral_code, created_at)
  VALUES (?, ?, ?)
`);

const registerReferral = db.transaction((invitedId, inviterId) => {
  if (!inviterId || invitedId === inviterId) return false;

  const inviter = findUser.get(inviterId);
  const invited = findUser.get(invitedId);

  if (!inviter || !invited) return false;
  if (invited.referred_by) return false;

  const result = db.prepare(`
    INSERT OR IGNORE INTO referrals (inviter_id, invited_id, created_at)
    VALUES (?, ?, ?)
  `).run(inviterId, invitedId, Date.now());

  if (result.changes !== 1) return false;

  db.prepare(`
    UPDATE users
    SET referred_by = ?, pending_coins = pending_coins + 1000
    WHERE id = ?
  `).run(inviterId, invitedId);

  db.prepare(`
    UPDATE users
    SET pending_coins = pending_coins + 1000
    WHERE id = ?
  `).run(inviterId);

  return true;
});

function ensureUser(telegramUser) {
  const id = telegramUser.id;
  const code = "j" + id;

  createUser.run(id, code, Date.now());

  const startParam = telegramUser.startParam;

  if (startParam) {
    const inviter = db.prepare(
      "SELECT id FROM users WHERE referral_code = ?"
    ).get(startParam);

    if (inviter) {
      registerReferral(id, inviter.id);
    }
  }

  return findUser.get(id);
}

function referralCount(userId) {
  return db.prepare(
    "SELECT COUNT(*) AS count FROM referrals WHERE inviter_id = ?"
  ).get(userId).count;
}

function isAdmin(userId) {
  return ADMIN_IDS.includes(String(userId));
}

function clickGain(user) {
  const power = Math.max(1, Math.floor(Number(user.click_power) || 1));
  const prestige = Math.max(0, Math.floor(Number(user.prestige) || 0));
  return Math.max(1, Math.floor(power * (1 + prestige * 0.1)));
}

function regenEnergyFields(user, now = Date.now()) {
  let energy = Math.max(0, Math.floor(Number(user.energy) || 0));
  const energyMax = Math.max(1, Math.floor(Number(user.energy_max) || 100));
  let updatedAt = Math.max(0, Math.floor(Number(user.energy_updated_at) || 0));

  if (!updatedAt) {
    return { energy: Math.min(energy, energyMax), energy_updated_at: now };
  }

  if (energy >= energyMax) {
    return { energy: energyMax, energy_updated_at: now };
  }

  const gained = Math.floor((now - updatedAt) / ENERGY_REGEN_MS);
  if (gained <= 0) {
    return { energy, energy_updated_at: updatedAt };
  }

  energy = Math.min(energyMax, energy + gained);

  return {
    energy,
    energy_updated_at: energy >= energyMax
      ? now
      : updatedAt + gained * ENERGY_REGEN_MS
  };
}

function applyEnergyRegen(userId) {
  const user = findUser.get(userId);
  if (!user) return null;

  const now = Date.now();
  const next = regenEnergyFields(user, now);

  if (next.energy !== user.energy || next.energy_updated_at !== user.energy_updated_at) {
    db.prepare(`
      UPDATE users
      SET energy = ?, energy_updated_at = ?
      WHERE id = ?
    `).run(next.energy, next.energy_updated_at, userId);
  }

  return findUser.get(userId);
}

function publicState(user) {
  return {
    coins: user.coins,
    shards: user.shards,
    stars: user.stars,
    energy: user.energy,
    energyMax: user.energy_max,
    clicks: user.clicks,
    totalClicks: user.total_clicks,
    earned: user.earned,
    totalEarned: user.total_earned,
    totalUpgrades: user.total_upgrades,
    prestige: user.prestige,
    clickPower: user.click_power,
    pendingCoins: user.pending_coins
  };
}

const clickTransaction = db.transaction(userId => {
  const now = Date.now();
  const user = findUser.get(userId);

  if (!user) {
    const error = new Error("Пользователь не найден");
    error.statusCode = 404;
    throw error;
  }

  const regen = regenEnergyFields(user, now);
  user.energy = regen.energy;
  user.energy_updated_at = regen.energy_updated_at;

  if (user.energy < 1) {
    db.prepare(`
      UPDATE users
      SET energy = ?, energy_updated_at = ?
      WHERE id = ?
    `).run(user.energy, user.energy_updated_at, user.id);

    const error = new Error("Недостаточно энергии");
    error.statusCode = 400;
    error.payload = {
      error: "Недостаточно энергии",
      state: publicState(findUser.get(user.id))
    };
    throw error;
  }

  const gain = clickGain(user);
  const newEnergy = user.energy - 1;
  const energyUpdatedAt = user.energy >= user.energy_max ? now : user.energy_updated_at;

  db.prepare(`
    UPDATE users
    SET energy = ?,
        energy_updated_at = ?,
        coins = coins + ?,
        clicks = clicks + 1,
        total_clicks = total_clicks + 1,
        earned = earned + ?,
        total_earned = total_earned + ?
    WHERE id = ? AND energy >= 1
  `).run(newEnergy, energyUpdatedAt, gain, gain, gain, user.id);

  return {
    gain,
    state: publicState(findUser.get(user.id))
  };
});

app.post("/api/game/state", auth, (req, res) => {
  try {
    const user = ensureUser(req.telegramUser);
    const fresh = applyEnergyRegen(user.id);

    res.json({
      ok: true,
      state: publicState(fresh)
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось загрузить состояние игры" });
  }
});

app.post("/api/game/click", auth, (req, res) => {
  try {
    ensureUser(req.telegramUser);
    const result = clickTransaction(req.telegramUser.id);

    res.json({
      ok: true,
      ...result
    });
  } catch (error) {
    if (error.payload) {
      return res.status(error.statusCode || 400).json(error.payload);
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }

    console.error(error);
    res.status(500).json({ error: "Не удалось обработать клик" });
  }
});

app.post("/api/referrals", auth, (req, res) => {
  try {
    const user = ensureUser(req.telegramUser);
    const count = referralCount(user.id);

    res.json({
      count,
      pendingCoins: user.pending_coins,
      link: referralLink(user.referral_code)
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось загрузить рефералов" });
  }
});

app.post("/api/referrals/claim", auth, (req, res) => {
  try {
    const user = ensureUser(req.telegramUser);
    const count = referralCount(user.id);

    const claim = db.transaction(() => {
      const fresh = findUser.get(user.id);
      const pending = fresh.pending_coins;

      let coins = pending;
      let shards = 0;
      let stars = 0;

      let claimed;
      try {
        claimed = JSON.parse(fresh.claimed_milestones);
      } catch {
        claimed = [];
      }

      if (count >= 5 && !claimed.includes(5)) {
        shards += 2;
        claimed.push(5);
      }

      if (count >= 10 && !claimed.includes(10)) {
        coins += 5000;
        claimed.push(10);
      }

      if (count >= 25 && !claimed.includes(25)) {
        stars += 1;
        claimed.push(25);
      }

      db.prepare(`
        UPDATE users
        SET pending_coins = 0,
            coins = coins + ?,
            shards = shards + ?,
            stars = stars + ?,
            claimed_milestones = ?
        WHERE id = ?
      `).run(coins, shards, stars, JSON.stringify(claimed), user.id);

      return { coins, shards, stars };
    });

    res.json(claim());
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось получить награду" });
  }
});

const TASKS = {
  easy_clicks: { target: 100, reward: 500, currency: "coins" },
  easy_earned: { target: 1000, reward: 1000, currency: "coins" },
  easy_upgrade: { target: 1, reward: 1500, currency: "coins" },

  medium_clicks: { target: 5000, reward: 3, currency: "shards" },
  medium_level: { target: 10, reward: 5, currency: "shards" },
  medium_referrals: { target: 5, reward: 7, currency: "shards" },

  hard_clicks: { target: 100000, reward: 1, currency: "stars" },
  hard_level: { target: 50, reward: 2, currency: "stars" },
  hard_prestige: { target: 10, reward: 3, currency: "stars" }
};

app.post("/api/tasks", auth, (req, res) => {
  try {
    const user = ensureUser(req.telegramUser);

    const rows = db.prepare(`
      SELECT task_id, progress, completed, claimed
      FROM player_tasks
      WHERE user_id = ?
    `).all(user.id);

    res.json({ tasks: rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось загрузить задания" });
  }
});

app.post("/api/tasks/progress", auth, (req, res) => {
  try {
    const user = ensureUser(req.telegramUser);
    const stats = req.body.stats || {};

    const safeNumber = value =>
      Math.max(0, Math.floor(Number(value) || 0));

    const progressValues = {
      easy_clicks: safeNumber(stats.totalClicks),
      easy_earned: safeNumber(stats.totalEarned),
      easy_upgrade: safeNumber(stats.totalUpgrades),
      medium_clicks: safeNumber(stats.totalClicks),
      medium_level: safeNumber(stats.level),
      medium_referrals: Math.max(0, referralCount(user.id)),
      hard_clicks: safeNumber(stats.totalClicks),
      hard_level: safeNumber(stats.level),
      hard_prestige: safeNumber(stats.prestige)
    };

    const updateTask = db.prepare(`
      INSERT INTO player_tasks
        (user_id, task_id, progress, completed, claimed, updated_at)
      VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT(user_id, task_id) DO UPDATE SET
        progress = MAX(progress, excluded.progress),
        completed = MAX(completed, excluded.completed),
        updated_at = excluded.updated_at
    `);

    const now = Date.now();

    const saveProgress = db.transaction(() => {
      for (const [taskId, value] of Object.entries(progressValues)) {
        const target = TASKS[taskId].target;
        const progress = Math.min(value, target);

        updateTask.run(
          user.id,
          taskId,
          progress,
          progress >= target ? 1 : 0,
          now
        );
      }
    });

    saveProgress();

    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Не удалось сохранить прогресс" });
  }
});

app.post("/api/tasks/claim", auth, (req, res) => {
  try {
    const user = ensureUser(req.telegramUser);
    const taskId = String(req.body.taskId || "");
    const task = TASKS[taskId];

    if (!task) {
      return res.status(400).json({ error: "Неизвестное задание" });
    }

    const result = db.transaction(() => {
      const row = db.prepare(`
        SELECT completed, claimed
        FROM player_tasks
        WHERE user_id = ? AND task_id = ?
      `).get(user.id, taskId);

      if (!row || !row.completed || row.claimed) {
        throw new Error("Задание ещё не выполнено или награда уже получена");
      }

      db.prepare(`
        UPDATE player_tasks
        SET claimed = 1, updated_at = ?
        WHERE user_id = ? AND task_id = ?
      `).run(Date.now(), user.id, taskId);

      db.prepare(`
        UPDATE users
        SET ${task.currency} = ${task.currency} + ?
        WHERE id = ?
      `).run(task.reward, user.id);

      return { reward: task.reward, currency: task.currency };
    })();

    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/admin/check", auth, (req, res) => {
  if (!isAdmin(req.telegramUser.id)) {
    return res.status(403).json({ error: "Нет доступа администратора" });
  }

  res.json({ ok: true });
});

app.post("/api/admin/grant", auth, (req, res) => {
  if (!isAdmin(req.telegramUser.id)) {
    return res.status(403).json({ error: "Нет доступа администратора" });
  }

  const targetId = String(req.body.targetId || "");
  const amount = Number(req.body.amount);
  const currency = req.body.currency;

  if (!/^\d+$/.test(targetId)) {
    return res.status(400).json({ error: "Некорректный Telegram ID" });
  }

  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) {
    return res.status(400).json({ error: "Некорректное количество" });
  }

  if (!["coins", "shards", "stars"].includes(currency)) {
    return res.status(400).json({ error: "Неизвестная валюта" });
  }

  const target = findUser.get(targetId);

  if (!target) {
    return res.status(404).json({ error: "Игрок ещё не зарегистрирован в игре" });
  }

  db.prepare(`UPDATE users SET ${currency} = ${currency} + ? WHERE id = ?`)
    .run(amount, targetId);

  res.json({
    ok: true,
    message: `Выдано ${amount} ${currency} игроку ${targetId}`
  });
});

app.get("/health", (req, res) => {
  res.json({ ok: true, name: "JEELY BOT 3.0" });
});

app.listen(PORT, () => {
  console.log(`JEELY BOT server listening on port ${PORT}`);
});
