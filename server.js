Ниже цельный `server.js`: существующие маршруты и имена (`ensureUser`, `energy_max`, `energy_updated_at`, `clickGain` и т.д.) сохранены. Колонки `max_energy` / `last_energy_at` не дублируются — в этой базе уже есть `energy_max` и `energy_updated_at`. Реген по умолчанию 1 энергия / 60 с (`ENERGY_REGEN_MS=2000` вернёт старые 2 с). Прогресс заданий берётся с сервера, не из `req.body.stats`.

```javascript
"use strict";

const express = require("express");
const crypto = require("crypto");
const Database = require("better-sqlite3");
const path = require("path");

const app = express();

const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = String(process.env.BOT_TOKEN || "").trim();
const BOT_USERNAME = (process.env.BOT_USERNAME || "").replace(/^@/, "");
const APP_SHORT_NAME = process.env.APP_SHORT_NAME || "";
const ADMIN_IDS = (process.env.ADMIN_IDS || "")
  .split(",")
  .map(v => v.trim())
  .filter(Boolean);

const parsedRegen = Number(process.env.ENERGY_REGEN_MS);
const ENERGY_REGEN_MS = Number.isFinite(parsedRegen) && parsedRegen >= 1
  ? Math.floor(parsedRegen)
  : 60_000;

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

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
  level INTEGER NOT NULL DEFAULT 1,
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
  if (!/^[a-z_][a-z0-9_]*$/i.test(table) || !/^[a-z_][a-z0-9_]*$/i.test(name)) {
    throw new Error("Некорректное имя таблицы или колонки");
  }

  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(column => column.name === name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${sqlType}`);
  }
}

const USER_COLUMN_MIGRATIONS = [
  ["referred_by", "TEXT"],
  ["pending_coins", "INTEGER NOT NULL DEFAULT 0"],
  ["coins", "INTEGER NOT NULL DEFAULT 0"],
  ["shards", "INTEGER NOT NULL DEFAULT 0"],
  ["stars", "INTEGER NOT NULL DEFAULT 0"],
  ["claimed_milestones", "TEXT NOT NULL DEFAULT '[]'"],
  ["energy", "INTEGER NOT NULL DEFAULT 100"],
  ["energy_max", "INTEGER NOT NULL DEFAULT 100"],
  ["energy_updated_at", "INTEGER NOT NULL DEFAULT 0"],
  ["clicks", "INTEGER NOT NULL DEFAULT 0"],
  ["total_clicks", "INTEGER NOT NULL DEFAULT 0"],
  ["earned", "INTEGER NOT NULL DEFAULT 0"],
  ["total_earned", "INTEGER NOT NULL DEFAULT 0"],
  ["total_upgrades", "INTEGER NOT NULL DEFAULT 0"],
  ["level", "INTEGER NOT NULL DEFAULT 1"],
  ["prestige", "INTEGER NOT NULL DEFAULT 0"],
  ["click_power", "INTEGER NOT NULL DEFAULT 1"],
  ["created_at", "INTEGER NOT NULL DEFAULT 0"]
];

for (const [name, sqlType] of USER_COLUMN_MIGRATIONS) {
  ensureColumn("users", name, sqlType);
}

function toInt(value, { min = 0, max = MAX_SAFE, fallback = 0 } = {}) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || !Number.isSafeInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function parseMilestones(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(v => toInt(v, { min: 0, fallback: -1 }))
      .filter(v => v >= 0);
  } catch {
    return [];
  }
}

function verifyTelegramInitData(initData) {
  if (!initData || typeof initData !== "string") {
    throw new Error("Нет данных Telegram");
  }

  if (initData.length > 4096) {
    throw new Error("Данные Telegram слишком длинные");
  }

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");

  if (!receivedHash || !/^[0-9a-f]{64}$/i.test(receivedHash)) {
    throw new Error("Отсутствует подпись Telegram");
  }

  const authDate = Number(params.get("auth_date"));
  const nowSec = Math.floor(Date.now() / 1000);

  if (!Number.isFinite(authDate) ||
      nowSec - authDate > 86400 ||
      authDate > nowSec + 60) {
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

  const id = String(user.id);
  if (!/^\d+$/.test(id)) {
    throw new Error("Некорректный Telegram ID");
  }

  return {
    id,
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

  const user = findUser.get(id);
  if (!user) {
    const error = new Error("Пользователь не найден");
    error.statusCode = 404;
    throw error;
  }

  return user;
}

function referralCount(userId) {
  return toInt(db.prepare(
    "SELECT COUNT(*) AS count FROM referrals WHERE inviter_id = ?"
  ).get(userId).count);
}

function isAdmin(userId) {
  return ADMIN_IDS.includes(String(userId));
}

function clickGain(user) {
  const power = Math.max(1, toInt(user.click_power, { min: 1, fallback: 1 }));
  const prestige = toInt(user.prestige);
  return Math.max(1, Math.floor(power * (1 + prestige * 0.1)));
}

function regenEnergyFields(user, now = Date.now()) {
  let energy = toInt(user.energy);
  const energyMax = Math.max(1, toInt(user.energy_max, { min: 1, fallback: 100 }));
  let updatedAt = toInt(user.energy_updated_at);

  if (!updatedAt) {
    return { energy: Math.min(energy, energyMax), energy_updated_at: now };
  }

  if (energy >= energyMax) {
    return { energy: energyMax, energy_updated_at: now };
  }

  const elapsed = Math.max(0, now - updatedAt);
  const gained = Math.floor(elapsed / ENERGY_REGEN_MS);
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

const applyEnergyRegenTx = db.transaction(userId => {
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
});

function applyEnergyRegen(userId) {
  return applyEnergyRegenTx(userId);
}

function publicState(user) {
  return {
    coins: toInt(user.coins),
    shards: toInt(user.shards),
    stars: toInt(user.stars),
    energy: toInt(user.energy),
    energyMax: Math.max(1, toInt(user.energy_max, { min: 1, fallback: 100 })),
    clicks: toInt(user.clicks),
    totalClicks: toInt(user.total_clicks),
    earned: toInt(user.earned),
    totalEarned: toInt(user.total_earned),
    totalUpgrades: toInt(user.total_upgrades),
    level: Math.max(1, toInt(user.level, { min: 1, fallback: 1 })),
    prestige: toInt(user.prestige),
    clickPower: Math.max(1, toInt(user.click_power, { min: 1, fallback: 1 })),
    pendingCoins: toInt(user.pending_coins)
  };
}

const persistEnergyStmt = db.prepare(`
  UPDATE users
  SET energy = ?, energy_updated_at = ?
  WHERE id = ?
`);

const clickUpdateStmt = db.prepare(`
  UPDATE users
  SET energy = ?,
      energy_updated_at = ?,
      coins = coins + ?,
      clicks = clicks + 1,
      total_clicks = total_clicks + 1,
      earned = earned + ?,
      total_earned = total_earned + ?
  WHERE id = ? AND energy >= 1
`);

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
    persistEnergyStmt.run(user.energy, user.energy_updated_at, user.id);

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

  const info = clickUpdateStmt.run(
    newEnergy,
    energyUpdatedAt,
    gain,
    gain,
    gain,
    user.id
  );

  if (info.changes !== 1) {
    const error = new Error("Недостаточно энергии");
    error.statusCode = 400;
    error.payload = {
      error: "Недостаточно энергии",
      state: publicState(findUser.get(user.id))
    };
    throw error;
  }

  return {
    gain,
    state: publicState(findUser.get(user.id))
  };
});

app.post("/api/game/state", auth, (req, res) => {
  try {
    const user = ensureUser(req.telegramUser);
    const fresh = applyEnergyRegen(user.id);

    if (!fresh) {
      return res.status(404).json({ error: "Пользователь не найден" });
    }

    res.json({
      ok: true,
      state: publicState(fresh)
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }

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

    const claim = db.transaction(() => {
      const fresh = findUser.get(user.id);
      if (!fresh) {
        const error = new Error("Пользователь не найден");
        error.statusCode = 404;
        throw error;
      }

      const count = referralCount(fresh.id);
      const pending = toInt(fresh.pending_coins);

      let coins = pending;
      let shards = 0;
      let stars = 0;
      const claimed = parseMilestones(fresh.claimed_milestones);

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
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }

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

const TASK_CURRENCIES = new Set(["coins", "shards", "stars"]);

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

    const progressValues = {
      easy_clicks: toInt(user.total_clicks),
      easy_earned: toInt(user.total_earned),
      easy_upgrade: toInt(user.total_upgrades),
      medium_clicks: toInt(user.total_clicks),
      medium_level: toInt(user.level, { min: 0, fallback: 1 }),
      medium_referrals: referralCount(user.id),
      hard_clicks: toInt(user.total_clicks),
      hard_level: toInt(user.level, { min: 0, fallback: 1 }),
      hard_prestige: toInt(user.prestige)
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

    if (!task || !TASK_CURRENCIES.has(task.currency)) {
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

  try {
    const grant = db.transaction(() => {
      const target = findUser.get(targetId);

      if (!target) {
        const error = new Error("Игрок ещё не зарегистрирован в игре");
        error.statusCode = 404;
        throw error;
      }

      db.prepare(`UPDATE users SET ${currency} = ${currency} + ? WHERE id = ?`)
        .run(amount, targetId);

      return {
        ok: true,
        message: `Выдано ${amount} ${currency} игроку ${targetId}`
      };
    });

    res.json(grant());
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }

    console.error(error);
    res.status(500).json({ error: "Не удалось выдать награду" });
  }
});

app.get("/health", (req, res) => {
  res.json({ ok: true, name: "JEELY BOT 3.0" });
});

app.listen(PORT, () => {
  console.log(`JEELY BOT server listening on port ${PORT}`);
});
```
