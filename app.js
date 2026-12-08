const TANK_CAPACITY = 4.5;
const MAX_WORKING_LEVEL = 4.2;
const CRITICAL_LEVEL = 4.4;
const DRAIN_TARGET_LEVEL = 4.0;
const MIN_DRAIN_LEVEL = 0.5;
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
  const fillPercent = clamp(level / TANK_CAPACITY * 100, 0, 100);
  el("water").style.height = `${fillPercent}%`;
  el("barFill").style.width = `${fillPercent}%`;

  const badge = el("stateBadge");
  badge.className = "badge ";
  if (level >= CRITICAL_LEVEL) {
    badge.textContent = "CRITICAL";
    badge.classList.add("danger");
  } else if (level > MAX_WORKING_LEVEL) {
    badge.textContent = "ABOVE WORKING";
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
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    log("Enter a valid water volume", "warn");
    return;
  }
  level = Math.round(clamp(parsed, 0, TANK_CAPACITY) * 1000) / 1000;
  updateUI();
  sendCommand("set_level", level);
  log(`${source}: level → ${level.toFixed(2)} L`, level > MAX_WORKING_LEVEL ? "warn" : "ok");

  if (level >= CRITICAL_LEVEL) startEmergencyDrain(true);
}

async function startEmergencyDrain(critical = false) {
  if (draining) return;
  if (level <= DRAIN_TARGET_LEVEL) {
    log(`EMERGENCY DRAIN: already at or below ${DRAIN_TARGET_LEVEL.toFixed(2)} L`, "warn");
    return;
  }

  if (autopilot) {
    autopilot = false;
    el("autoBtn").textContent = "AUTO OFF";
    sendCommand("autopilot", {enabled:false});
  }
  draining = true;
  if (critical) {
    el("alarm").classList.remove("hidden");
    log(`SECURITY: critical threshold ${CRITICAL_LEVEL.toFixed(2)} L reached`, "danger");
    log(`SECURITY: emergency drain engaged → ${DRAIN_TARGET_LEVEL.toFixed(2)} L`, "danger");
  } else {
    log(`OPERATOR: emergency drain started → ${DRAIN_TARGET_LEVEL.toFixed(2)} L`, "warn");
  }
  sendCommand("emergency_drain", DRAIN_TARGET_LEVEL);

  if (critical) {
    await new Promise(r => setTimeout(r, 1300));
    el("alarm").classList.add("hidden");
  }

  const timer = setInterval(() => {
    level = Math.max(DRAIN_TARGET_LEVEL, +(level - 0.08).toFixed(3));
    updateUI();
    if (level <= DRAIN_TARGET_LEVEL) {
      clearInterval(timer);
      draining = false;
      log(`SECURITY: drain target reached: ${DRAIN_TARGET_LEVEL.toFixed(2)} L`, "ok");
      sendCommand("drain_complete", DRAIN_TARGET_LEVEL);
    }
  }, 90);
}

function runAutopilot() {
  if (!autopilot || draining) return;
  const diff = target - level;
  if (Math.abs(diff) <= AUTO_TOLERANCE) return;
  if (diff < 0 && level <= MIN_DRAIN_LEVEL) return;

  const step = Math.min(0.03, Math.abs(diff));
  level += diff > 0 ? step : -step;
  level = clamp(+level.toFixed(3), diff > 0 ? 0 : MIN_DRAIN_LEVEL, TANK_CAPACITY);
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
          level = clamp(data.level, 0, TANK_CAPACITY);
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
    if (!Number.isFinite(requested) || requested < MIN_DRAIN_LEVEL || requested > MAX_WORKING_LEVEL) {
      return log(`AUTOPILOT: enter target from ${MIN_DRAIN_LEVEL.toFixed(1)} to ${MAX_WORKING_LEVEL.toFixed(1)} L`, "warn");
    }
    target = requested;
    autopilot = true;
    el("autoBtn").textContent = "AUTO ON";
    log(`AUTOPILOT enabled: target ${target.toFixed(2)} L (±${(AUTO_TOLERANCE * 1000).toFixed(0)} ml)`, "ok");
    sendCommand("autopilot", {enabled:true,target});
  } else {
    autopilot = false;
    el("autoBtn").textContent = "AUTO OFF";
    log("AUTOPILOT disabled", "warn");
    sendCommand("autopilot", {enabled:false});
  }
};

el("emergencyBtn").onclick = () => startEmergencyDrain(false);
el("connectBtn").onclick = connect;

setInterval(runAutopilot, 250);
setInterval(() => el("clock").textContent = new Date().toLocaleTimeString("ru-RU",{hour12:false}), 1000);

updateUI();
log("ZERO WATER control initialized for 4.5 L tank", "ok");
log("Simulation mode active");
