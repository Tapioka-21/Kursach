const MAX_NOMINAL = 4.5;
const OVERFLOW = 4.4;
const SAFE_LEVEL = 4.2;
const AUTO_TOLERANCE = 0.05;

let level = 2.4;
let target = 4.0;
let autopilot = false;
let draining = false;
let ws = null;

const el = id => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function log(message, type="") {
  const div = document.createElement("div");
  div.className = "log-line " + (type ? `log-${type}` : "");
  const t = new Date().toLocaleTimeString("ru-RU", {hour12:false});
  div.innerHTML = `<span class="log-time">[${t}]</span> ${message}`;
  el("log").prepend(div);
}

function updateUI() {
  const ml = Math.round(level * 1000);
  el("liters").textContent = level.toFixed(2);
  el("milliliters").textContent = ml;
  el("water").style.height = `${clamp(level / OVERFLOW * 100, 0, 100)}%`;
  el("barFill").style.width = `${clamp(level / OVERFLOW * 100, 0, 100)}%`;

  const badge = el("stateBadge");
  badge.className = "badge ";
  if (level >= OVERFLOW) {
    badge.textContent = "OVERFLOW";
    badge.classList.add("danger");
  } else if (level > MAX_NOMINAL) {
    badge.textContent = "OVER LIMIT";
    badge.classList.add("warn");
  } else {
    badge.textContent = "SAFE";
    badge.classList.add("safe");
  }
}

function sendCommand(type, value=null) {
  const payload = {type, value, ts: Date.now()};
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function setLevel(value, source="MANUAL") {
  const next = clamp(Number(value) || 0, 0, OVERFLOW);
  level = Math.round(next * 1000) / 1000;
  updateUI();
  sendCommand("set_level", level);
  log(`${source}: level → ${level.toFixed(2)} L`, level > MAX_NOMINAL ? "warn" : "ok");

  if (level >= OVERFLOW) triggerOverflow();
}

async function triggerOverflow() {
  if (draining) return;
  draining = true;
  el("alarm").classList.remove("hidden");
  log("SECURITY: overflow threshold 6.7 L reached", "danger");
  log("SECURITY: emergency drain engaged → 6.2 L", "danger");
  sendCommand("emergency_drain", SAFE_LEVEL);

  await new Promise(r => setTimeout(r, 1300));
  el("alarm").classList.add("hidden");

  const timer = setInterval(() => {
    level = Math.max(SAFE_LEVEL, +(level - 0.08).toFixed(3));
    updateUI();
    if (level <= SAFE_LEVEL) {
      clearInterval(timer);
      draining = false;
      log("SECURITY: safe level restored: 6.20 L", "ok");
      sendCommand("drain_complete", SAFE_LEVEL);
    }
  }, 90);
}

function runAutopilot() {
  if (!autopilot || draining) return;
  const diff = target - level;
  if (Math.abs(diff) <= AUTO_TOLERANCE) return;

  const step = Math.min(0.03, Math.abs(diff));
  level += diff > 0 ? step : -step;
  level = clamp(+level.toFixed(3), 0, OVERFLOW);
  updateUI();
  sendCommand(diff > 0 ? "pump_on" : "drain_on", level);
}

function connect() {
  const url = el("apiUrl").value.trim();
  if (!url) return log("API URL is empty", "warn");

  try {
    if (ws) ws.close();
    ws = new WebSocket(url);

    ws.onopen = () => {
      el("netDot").className = "dot online";
      el("netStatus").textContent = "ONLINE";
      el("apiState").textContent = "CONNECTED";
      el("modeLabel").textContent = "REMOTE";
      log("WebSocket connected", "ok");
      sendCommand("hello");
    };

    ws.onmessage = e => {
      try {
        const data = JSON.parse(e.data);
        if (typeof data.level === "number") {
          level = clamp(data.level, 0, OVERFLOW);
          updateUI();
        }
        if (typeof data.users === "number") el("usersCount").textContent = data.users;
      } catch {}
    };

    ws.onclose = () => {
      el("netDot").className = "dot offline";
      el("netStatus").textContent = "LOCAL SIMULATION";
      el("apiState").textContent = "DISCONNECTED";
      el("modeLabel").textContent = "SIMULATION";
      log("WebSocket disconnected", "warn");
    };

    ws.onerror = () => log("WebSocket connection error", "danger");
  } catch (err) {
    log("Invalid WebSocket URL", "danger");
  }
}

el("setBtn").onclick = () => setLevel(el("litersInput").value);
document.querySelectorAll("[data-delta]").forEach(btn => {
  btn.onclick = () => setLevel(level + Number(btn.dataset.delta), "ADJUST");
});

el("autoBtn").onclick = () => {
  const requested = Number(el("targetInput").value);
  if (!autopilot) {
    if (!Number.isFinite(requested) || requested < 0 || requested > MAX_NOMINAL) {
      return log("AUTOPILOT: enter target from 0 to 6.5 L", "warn");
    }
    target = requested;
    autopilot = true;
    el("autoBtn").textContent = "AUTO ON";
    log(`AUTOPILOT enabled: target ${target.toFixed(2)} L`, "ok");
    sendCommand("autopilot", {enabled:true,target});
  } else {
    autopilot = false;
    el("autoBtn").textContent = "AUTO OFF";
    log("AUTOPILOT disabled", "warn");
    sendCommand("autopilot", {enabled:false});
  }
};

el("emergencyBtn").onclick = () => {
  if (level <= SAFE_LEVEL) {
    log("EMERGENCY DRAIN: already at or below 6.2 L", "warn");
    return;
  }
  triggerOverflow();
};

el("connectBtn").onclick = connect;

setInterval(runAutopilot, 250);
setInterval(() => el("clock").textContent = new Date().toLocaleTimeString("ru-RU",{hour12:false}), 1000);

updateUI();
log("ZERO WATER control initialized", "ok");
log("Simulation mode active");
