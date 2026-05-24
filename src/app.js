import { ArduinoBridge } from "./arduino-bridge.js";
import { FaceStore } from "./db.js";
import { FaceRecognitionEngine } from "./vision/face-recognition.js";
import { handConnections, HandGestureEngine } from "./vision/hand-gesture.js";

const MODEL_URL = "https://justadudewhohacks.github.io/face-api.js/models";
const FACE_INTERVAL_MS = 320;
const HAND_INTERVAL_MS = 80;
const SERIAL_INTERVAL_MS = 300;
const expressions = ["neutral", "happy", "surprised", "sad", "angry", "fearful", "disgusted"];

const state = {
  running: false,
  stream: null,
  faceBusy: false,
  handBusy: false,
  lastFaceAt: 0,
  lastHandAt: 0,
  lastSerialAt: 0,
  faceFrames: [],
  people: [],
  faces: [],
  hands: [],
  timeline: [],
  eventCooldowns: new Map(),
  lastSerialHash: "",
  bursting: false,
  mirror: true,
};

const dom = {};
const store = new FaceStore();
const faceEngine = new FaceRecognitionEngine({ modelUrl: MODEL_URL });
const handEngine = new HandGestureEngine({
  mirrored: true,
  onResults: ({ hands }) => {
    state.hands = hands;
    captureHandEvents(hands);
    renderHands();
    renderSignals();
  },
});
const arduino = new ArduinoBridge();

document.addEventListener("DOMContentLoaded", () => {
  cacheDom();
  bindEvents();
  renderExpressionBars();
  hydrate();
});

function cacheDom() {
  const ids = [
    "modelStatus",
    "cameraStatus",
    "serialStatus",
    "serialMode",
    "startCamera",
    "stopCamera",
    "captureFace",
    "burstCapture",
    "snapshotFrame",
    "mirrorPreview",
    "threshold",
    "thresholdValue",
    "faceConfidence",
    "faceConfidenceValue",
    "cameraStage",
    "video",
    "overlay",
    "emptyState",
    "payloadPreview",
    "payloadMode",
    "copyPayload",
    "personName",
    "personSearch",
    "captureQuality",
    "faceCount",
    "peopleList",
    "exportFaces",
    "importFaces",
    "importFile",
    "clearFaces",
    "fpsMeter",
    "faceMetrics",
    "topExpression",
    "expressionBars",
    "handCount",
    "handMetrics",
    "signalCode",
    "signalGrid",
    "sendChangesOnly",
    "timelineCount",
    "eventTimeline",
    "baudRate",
    "autoStream",
    "connectSerial",
    "disconnectSerial",
    "sendTest",
    "logOutput",
  ];

  for (const id of ids) {
    dom[id] = document.getElementById(id);
  }
}

function bindEvents() {
  dom.startCamera.addEventListener("click", startCamera);
  dom.stopCamera.addEventListener("click", stopCamera);
  dom.captureFace.addEventListener("click", enrollCurrentFace);
  dom.burstCapture.addEventListener("click", burstEnrollFace);
  dom.snapshotFrame.addEventListener("click", saveSnapshot);
  dom.threshold.addEventListener("input", () => {
    dom.thresholdValue.value = Number(dom.threshold.value).toFixed(2);
    faceEngine.setThreshold(dom.threshold.value);
    log(`Recognition threshold set to ${Number(dom.threshold.value).toFixed(2)}.`);
  });
  dom.faceConfidence.addEventListener("input", () => {
    dom.faceConfidenceValue.value = Number(dom.faceConfidence.value).toFixed(2);
    faceEngine.setMinConfidence(dom.faceConfidence.value);
  });
  dom.mirrorPreview.addEventListener("change", () => {
    state.mirror = dom.mirrorPreview.checked;
    dom.cameraStage.classList.toggle("mirror-video", state.mirror);
    handEngine.setMirrored(state.mirror);
  });
  dom.peopleList.addEventListener("click", handlePeopleListClick);
  dom.personSearch.addEventListener("input", renderPeople);
  dom.exportFaces.addEventListener("click", exportFaces);
  dom.importFaces.addEventListener("click", () => dom.importFile.click());
  dom.importFile.addEventListener("change", importFaces);
  dom.clearFaces.addEventListener("click", clearFaces);
  dom.connectSerial.addEventListener("click", connectSerial);
  dom.disconnectSerial.addEventListener("click", disconnectSerial);
  dom.sendTest.addEventListener("click", sendSerialPing);
  dom.autoStream.addEventListener("change", () => {
    dom.serialMode.textContent = dom.autoStream.checked ? "streaming" : "manual";
  });
  dom.copyPayload.addEventListener("click", copyPayload);
  dom.payloadMode.addEventListener("change", renderPayload);

  arduino.addEventListener("connected", () => {
    setStatus(dom.serialStatus, "Serial connected", "good", "usb");
    dom.connectSerial.disabled = true;
    dom.disconnectSerial.disabled = false;
  });
  arduino.addEventListener("disconnected", () => {
    setStatus(dom.serialStatus, "Serial off", "", "usb");
    dom.connectSerial.disabled = false;
    dom.disconnectSerial.disabled = true;
  });
}

async function hydrate() {
  if (window.lucide) {
    window.lucide.createIcons();
  }

  setStatus(dom.modelStatus, "Models loading", "warn", "loader-circle");

  try {
    await store.open();
    state.people = await store.allPeople();
    faceEngine.rebuildMatcher(state.people);
    renderPeople();
    renderSignals();
    renderTimeline();

    await Promise.all([waitForGlobal("faceapi"), waitForGlobal("Hands")]);
    await Promise.all([faceEngine.load(), handEngine.load()]);

    setStatus(dom.modelStatus, "Models ready", "good", "brain");
    dom.startCamera.disabled = false;
    log("Models ready. Start the camera when you are ready.");
  } catch (error) {
    setStatus(dom.modelStatus, "Model error", "bad", "triangle-alert");
    log(error.message);
  }

  if (!arduino.available) {
    setStatus(dom.serialStatus, "Serial needs localhost", "warn", "usb");
  }
}

async function startCamera() {
  if (state.running) {
    return;
  }

  try {
    setStatus(dom.cameraStatus, "Camera starting", "warn", "video");
    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: "user",
      },
    });

    dom.video.srcObject = state.stream;
    await dom.video.play();
    resizeOverlay();
    state.running = true;
    dom.emptyState.classList.add("hidden");
    dom.startCamera.disabled = true;
    dom.stopCamera.disabled = false;
    dom.captureFace.disabled = false;
    dom.burstCapture.disabled = false;
    dom.snapshotFrame.disabled = false;
    setStatus(dom.cameraStatus, "Camera live", "good", "video");
    log("Camera is live.");
    requestAnimationFrame(loop);
  } catch (error) {
    setStatus(dom.cameraStatus, "Camera blocked", "bad", "video-off");
    log(error.message || "Camera permission was blocked.");
  }
}

function stopCamera() {
  state.running = false;
  state.stream?.getTracks().forEach((track) => track.stop());
  state.stream = null;
  state.faces = [];
  state.hands = [];
  drawOverlay();
  renderFaces();
  renderHands();
  renderQuality();
  renderSignals();
  dom.video.srcObject = null;
  dom.emptyState.classList.remove("hidden");
  dom.startCamera.disabled = false;
  dom.stopCamera.disabled = true;
  dom.captureFace.disabled = true;
  dom.burstCapture.disabled = true;
  dom.snapshotFrame.disabled = true;
  setStatus(dom.cameraStatus, "Camera off", "", "video");
  log("Camera stopped.");
}

function loop(now) {
  if (!state.running) {
    return;
  }

  if (dom.video.videoWidth && dom.overlay.width !== dom.video.videoWidth) {
    resizeOverlay();
  }

  if (!state.faceBusy && now - state.lastFaceAt >= FACE_INTERVAL_MS) {
    state.lastFaceAt = now;
    runFaceFrame(now);
  }

  if (!state.handBusy && now - state.lastHandAt >= HAND_INTERVAL_MS) {
    state.lastHandAt = now;
    runHandFrame();
  }

  if (dom.autoStream.checked && now - state.lastSerialAt >= SERIAL_INTERVAL_MS) {
    state.lastSerialAt = now;
    sendVisionPayload();
  }

  drawOverlay();
  renderPayload();
  requestAnimationFrame(loop);
}

async function runFaceFrame(now) {
  state.faceBusy = true;

  try {
    const detections = await faceEngine.detect(dom.video);
    state.faces = faceEngine.recognize(detections);
    state.faceFrames.push(now);
    state.faceFrames = state.faceFrames.filter((frameAt) => now - frameAt < 1000);
    dom.fpsMeter.textContent = `${state.faceFrames.length} fps`;
    captureFaceEvents(state.faces);
    renderFaces();
    renderExpressions();
    renderQuality();
    renderSignals();
  } catch (error) {
    log(error.message);
  } finally {
    state.faceBusy = false;
  }
}

async function runHandFrame() {
  state.handBusy = true;

  try {
    await handEngine.send(dom.video);
  } catch (error) {
    log(error.message);
  } finally {
    state.handBusy = false;
  }
}

function resizeOverlay() {
  dom.overlay.width = dom.video.videoWidth || 1280;
  dom.overlay.height = dom.video.videoHeight || 720;
}

function drawOverlay() {
  const canvas = dom.overlay;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  drawFaces(ctx, canvas);
  drawHands(ctx, canvas);
}

function drawFaces(ctx, canvas) {
  ctx.lineWidth = 3;
  ctx.font = "600 18px Space Grotesk, sans-serif";
  ctx.textBaseline = "top";

  for (const face of state.faces) {
    const box = face.box;
    const x = state.mirror ? canvas.width - box.x - box.width : box.x;
    const y = box.y;
    const label = face.known
      ? `${face.name} ${Math.round(face.confidence * 100)}%`
      : `Unknown ${face.expression.label}`;
    const color = face.known ? "#b9d86b" : "#d84f3f";

    ctx.strokeStyle = color;
    ctx.fillStyle = "rgba(23, 22, 20, 0.72)";
    ctx.strokeRect(x, y, box.width, box.height);

    const labelWidth = Math.min(ctx.measureText(label).width + 18, canvas.width - 12);
    const labelY = Math.max(8, y - 32);
    ctx.fillRect(x, labelY, labelWidth, 28);
    ctx.fillStyle = "#fffaf0";
    ctx.fillText(label, x + 9, labelY + 5);
  }
}

function drawHands(ctx, canvas) {
  for (const hand of state.hands) {
    const color = hand.wave ? "#d84f3f" : "#007c78";
    ctx.lineWidth = 4;
    ctx.strokeStyle = color;
    ctx.fillStyle = "#fffaf0";

    for (const [from, to] of handConnections) {
      const a = mapPoint(hand.landmarks[from], canvas);
      const b = mapPoint(hand.landmarks[to], canvas);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    for (const point of hand.landmarks) {
      const mapped = mapPoint(point, canvas);
      ctx.beginPath();
      ctx.arc(mapped.x, mapped.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const wrist = mapPoint(hand.landmarks[0], canvas);
    const label = `${hand.label}: ${hand.fingerCount}${hand.wave ? ` ${hand.wave}` : ""}`;
    ctx.font = "600 17px Space Grotesk, sans-serif";
    const labelWidth = ctx.measureText(label).width + 18;
    ctx.fillStyle = "rgba(23, 22, 20, 0.72)";
    ctx.fillRect(wrist.x + 10, wrist.y + 10, labelWidth, 28);
    ctx.fillStyle = "#fffaf0";
    ctx.fillText(label, wrist.x + 19, wrist.y + 15);
  }
}

function mapPoint(point, canvas) {
  return {
    x: (state.mirror ? 1 - point.x : point.x) * canvas.width,
    y: point.y * canvas.height,
  };
}

async function enrollCurrentFace() {
  const name = dom.personName.value.trim();
  if (!name) {
    log("Enter a name before adding a face.");
    dom.personName.focus();
    return;
  }

  const candidate = largestFace(state.faces);
  if (!candidate) {
    log("No face is visible enough to add.");
    return;
  }

  await store.upsertSample(name, candidate.descriptor);
  state.people = await store.allPeople();
  faceEngine.rebuildMatcher(state.people);
  renderPeople();
  dom.personName.value = "";
  log(`Added a face sample for ${name}.`);
}

async function burstEnrollFace() {
  const name = dom.personName.value.trim();
  if (!name) {
    log("Enter a name before burst capture.");
    dom.personName.focus();
    return;
  }

  if (!state.running || state.bursting) {
    return;
  }

  state.bursting = true;
  dom.burstCapture.disabled = true;
  dom.captureFace.disabled = true;
  let captured = 0;

  try {
    for (let index = 0; index < 6; index += 1) {
      log(`Burst capture ${index + 1}/6 for ${name}.`);
      const detections = await faceEngine.detect(dom.video);
      const candidate = largestFace(faceEngine.recognize(detections));

      if (candidate) {
        await store.upsertSample(name, candidate.descriptor);
        captured += 1;
      }

      await delay(360);
    }

    state.people = await store.allPeople();
    faceEngine.rebuildMatcher(state.people);
    renderPeople();
    addTimelineEvent(`burst:${name}`, "Burst enrollment", `${captured} samples saved for ${name}.`, "warn", 0);
    log(`Burst saved ${captured} samples for ${name}.`);
  } catch (error) {
    log(error.message);
  } finally {
    state.bursting = false;
    dom.burstCapture.disabled = !state.running;
    dom.captureFace.disabled = !state.running;
  }
}

function saveSnapshot() {
  if (!state.running || !dom.video.videoWidth) {
    log("Start the camera before taking a snapshot.");
    return;
  }

  const canvas = document.createElement("canvas");
  canvas.width = dom.overlay.width;
  canvas.height = dom.overlay.height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#171614";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (state.mirror) {
    ctx.save();
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(dom.video, 0, 0, canvas.width, canvas.height);
    ctx.restore();
  } else {
    ctx.drawImage(dom.video, 0, 0, canvas.width, canvas.height);
  }

  ctx.drawImage(dom.overlay, 0, 0);
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = `vision-frame-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
  link.click();
  addTimelineEvent("snapshot", "Snapshot", "Frame saved with overlays.", "warn", 0);
  log("Snapshot saved.");
}

function largestFace(faces) {
  return [...faces].sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0] ?? null;
}

async function handlePeopleListClick(event) {
  const fillButton = event.target.closest("button[data-fill-person]");
  if (fillButton) {
    dom.personName.value = fillButton.dataset.fillPerson;
    dom.personName.focus();
    log(`Ready to add more samples for ${fillButton.dataset.fillPerson}.`);
    return;
  }

  const button = event.target.closest("button[data-delete-person]");
  if (!button) {
    return;
  }

  await store.deletePerson(button.dataset.deletePerson);
  state.people = await store.allPeople();
  faceEngine.rebuildMatcher(state.people);
  renderPeople();
  log("Person removed from face store.");
}

async function exportFaces() {
  const data = await store.exportData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `face-store-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
  log("Face store exported.");
}

async function importFaces() {
  const [file] = dom.importFile.files;
  if (!file) {
    return;
  }

  try {
    const data = JSON.parse(await file.text());
    await store.importData(data);
    state.people = await store.allPeople();
    faceEngine.rebuildMatcher(state.people);
    renderPeople();
    log("Face store imported.");
  } catch (error) {
    log(error.message);
  } finally {
    dom.importFile.value = "";
  }
}

async function clearFaces() {
  const ok = confirm("Clear every stored face from this browser?");
  if (!ok) {
    return;
  }

  await store.clear();
  state.people = [];
  faceEngine.rebuildMatcher(state.people);
  renderPeople();
  log("Face store cleared.");
}

async function connectSerial() {
  try {
    await arduino.connect(Number(dom.baudRate.value));
    log("Serial bridge connected.");
  } catch (error) {
    setStatus(dom.serialStatus, "Serial unavailable", "bad", "usb");
    log(error.message);
  }
}

async function disconnectSerial() {
  await arduino.disconnect();
  log("Serial bridge disconnected.");
}

async function sendSerialPing() {
  const ok = await arduino.send({ type: "ping", at: new Date().toISOString() });
  log(ok ? "Ping sent." : "Connect serial before sending.");
}

async function sendVisionPayload() {
  if (!arduino.connected) {
    return;
  }

  const payload = buildPayload();
  const hash = JSON.stringify({
    faces: payload.faces.map((face) => [face.name, face.known, face.expression]),
    hands: payload.hands.map((hand) => [hand.label, hand.fingers, hand.wave]),
    signals: payload.signals,
  });

  if (dom.sendChangesOnly.checked && hash === state.lastSerialHash) {
    return;
  }

  state.lastSerialHash = hash;
  await arduino.send(payload);
}

function buildPayload() {
  const detailed = dom.payloadMode?.value === "detailed";
  const signals = deriveSignals();

  return {
    type: "vision-frame",
    at: new Date().toISOString(),
    mode: detailed ? "detailed" : "compact",
    signals,
    faces: state.faces.map((face) => ({
      name: face.name,
      known: face.known,
      confidence: round(face.confidence),
      expression: face.expression.label,
      expressionScore: round(face.expression.score),
      ...(detailed
        ? {
            box: {
              x: round(face.box.x / dom.overlay.width),
              y: round(face.box.y / dom.overlay.height),
              width: round(face.box.width / dom.overlay.width),
              height: round(face.box.height / dom.overlay.height),
            },
            distance: face.distance === null ? null : round(face.distance),
          }
        : {}),
    })),
    hands: state.hands.map((hand) => ({
      label: hand.label,
      fingers: hand.fingerCount,
      extended: hand.extendedFingers,
      wave: hand.wave,
      ...(detailed
        ? {
            landmarks: hand.landmarks.map((point) => ({
              x: round(point.x),
              y: round(point.y),
              z: round(point.z ?? 0),
            })),
          }
        : {}),
    })),
    stats: {
      peopleStored: state.people.length,
      faceCount: state.faces.length,
      handCount: state.hands.length,
    },
  };
}

function renderPeople() {
  const count = state.people.length;
  dom.faceCount.textContent = `${count} ${count === 1 ? "person" : "people"}`;
  const query = dom.personSearch.value.trim().toLowerCase();
  const visiblePeople = query
    ? state.people.filter((person) => person.name.toLowerCase().includes(query))
    : state.people;

  if (!visiblePeople.length) {
    dom.peopleList.innerHTML = `<div class="quiet-line">${query ? "No matching faces." : "No stored faces."}</div>`;
    return;
  }

  dom.peopleList.innerHTML = visiblePeople
    .map(
      (person) => `
        <div class="person-row">
          <div>
            <strong>${escapeHtml(person.name)}</strong>
            <small>${person.descriptors?.length ?? 0} samples</small>
          </div>
          <div class="row-actions">
            <button type="button" title="Use ${escapeHtml(person.name)}" data-fill-person="${escapeHtml(person.name)}">
              <i data-lucide="user-plus"></i>
            </button>
            <button type="button" title="Delete ${escapeHtml(person.name)}" data-delete-person="${person.id}">
              <i data-lucide="x"></i>
            </button>
          </div>
        </div>
      `,
    )
    .join("");

  window.lucide?.createIcons();
}

function renderFaces() {
  if (!state.faces.length) {
    dom.faceMetrics.innerHTML = '<div class="quiet-line">No active face.</div>';
    return;
  }

  dom.faceMetrics.innerHTML = state.faces
    .map(
      (face) => `
        <div class="metric-row">
          <div>
            <strong>${escapeHtml(face.name)}</strong>
            <small>${face.expression.label} ${Math.round(face.expression.score * 100)}%</small>
          </div>
          <span>${face.known ? `${Math.round(face.confidence * 100)}%` : "new"}</span>
        </div>
      `,
    )
    .join("");
}

function renderExpressionBars() {
  dom.expressionBars.innerHTML = expressions
    .map(
      (label) => `
        <div class="expression-bar" data-expression="${label}">
          <span>${label}</span>
          <span class="bar-track"><span class="bar-fill"></span></span>
          <output>0%</output>
        </div>
      `,
    )
    .join("");
}

function renderExpressions() {
  const face = largestFace(state.faces);
  const values = face?.expressions ?? {};
  const top = face?.expression ?? { label: "neutral", score: 0 };
  dom.topExpression.textContent = `${top.label} ${Math.round(top.score * 100)}%`;

  for (const row of dom.expressionBars.querySelectorAll(".expression-bar")) {
    const label = row.dataset.expression;
    const score = values[label] ?? 0;
    row.querySelector(".bar-fill").style.width = `${Math.round(score * 100)}%`;
    row.querySelector("output").value = `${Math.round(score * 100)}%`;
  }
}

function renderHands() {
  const count = state.hands.length;
  dom.handCount.textContent = `${count} ${count === 1 ? "hand" : "hands"}`;

  if (!state.hands.length) {
    dom.handMetrics.innerHTML = '<div class="quiet-line">No hand detected.</div>';
    return;
  }

  dom.handMetrics.innerHTML = state.hands
    .map(
      (hand) => `
        <div class="hand-row">
          <div>
            <strong>${escapeHtml(hand.label)}: ${hand.fingerCount} fingers</strong>
            <small>${hand.extendedFingers.join(", ") || "closed"}${hand.wave ? ` | wave ${hand.wave}` : ""}</small>
          </div>
          <span>${hand.wave ?? "--"}</span>
        </div>
      `,
    )
    .join("");
}

function renderQuality() {
  const face = largestFace(state.faces);

  if (!face) {
    dom.captureQuality.innerHTML = `
      <span>sample quality</span>
      <strong>waiting</strong>
      <meter min="0" max="100" value="0"></meter>
    `;
    return;
  }

  const quality = sampleQuality(face);
  const label = quality >= 72 ? "excellent" : quality >= 45 ? "good" : "weak";
  dom.captureQuality.innerHTML = `
    <span>${face.known ? escapeHtml(face.name) : "sample quality"}</span>
    <strong>${label}</strong>
    <meter min="0" max="100" value="${quality}"></meter>
  `;
}

function renderSignals() {
  const signals = deriveSignals();
  dom.signalCode.textContent = signals.code.toLowerCase();
  dom.signalGrid.innerHTML = [
    ["Face", signals.primaryName || (signals.unknownFace ? "Unknown" : "none")],
    ["Mood", signals.expression],
    ["Fingers", String(signals.maxFingers)],
    ["Wave", signals.wave || "none"],
  ]
    .map(
      ([label, value]) => `
        <div class="signal-pill">
          <span>${label}</span>
          <strong>${escapeHtml(value)}</strong>
        </div>
      `,
    )
    .join("");
}

function renderTimeline() {
  const count = state.timeline.length;
  dom.timelineCount.textContent = `${count} ${count === 1 ? "event" : "events"}`;

  if (!state.timeline.length) {
    dom.eventTimeline.innerHTML = '<div class="quiet-line">No session events yet.</div>';
    return;
  }

  dom.eventTimeline.innerHTML = state.timeline
    .map(
      (event) => `
        <div class="timeline-item">
          <span class="timeline-dot ${event.tone}"></span>
          <div>
            <strong>${escapeHtml(event.title)}</strong>
            <small>${escapeHtml(event.detail)} | ${event.time}</small>
          </div>
        </div>
      `,
    )
    .join("");
}

function captureFaceEvents(faces) {
  for (const face of faces) {
    if (face.known && face.confidence > 0.35) {
      addTimelineEvent(
        `face:${face.id}`,
        "Known face",
        `${face.name} seen at ${Math.round(face.confidence * 100)}%.`,
      );
    }

    if (!face.known) {
      addTimelineEvent("face:unknown", "Unknown face", "Unregistered face in frame.", "hot");
    }

    if (face.expression.label !== "neutral" && face.expression.score > 0.72) {
      addTimelineEvent(
        `expression:${face.expression.label}`,
        "Expression",
        `${face.expression.label} at ${Math.round(face.expression.score * 100)}%.`,
        "warn",
      );
    }
  }
}

function captureHandEvents(hands) {
  for (const hand of hands) {
    if (hand.wave) {
      addTimelineEvent(`wave:${hand.label}:${hand.wave}`, "Wave", `${hand.label} moved ${hand.wave}.`, "hot", 900);
    }

    if (hand.fingerCount > 0) {
      addTimelineEvent(
        `fingers:${hand.label}:${hand.fingerCount}`,
        "Finger count",
        `${hand.label} showing ${hand.fingerCount}.`,
        "",
        3200,
      );
    }
  }
}

function deriveSignals() {
  const knownFaces = state.faces.filter((face) => face.known).sort((a, b) => b.confidence - a.confidence);
  const primaryFace = knownFaces[0] ?? state.faces[0] ?? null;
  const primaryHand = [...state.hands].sort((a, b) => b.fingerCount - a.fingerCount)[0] ?? null;
  const wave = state.hands.map((hand) => hand.wave).find(Boolean) ?? null;
  const maxFingers = primaryHand?.fingerCount ?? 0;
  const totalFingers = state.hands.reduce((sum, hand) => sum + hand.fingerCount, 0);
  const expression = primaryFace?.expression?.label ?? "neutral";
  let code = "IDLE";

  if (wave) {
    code = `WAVE_${wave.toUpperCase()}`;
  } else if (maxFingers > 0) {
    code = `FINGERS_${maxFingers}`;
  } else if (primaryFace?.known) {
    code = "KNOWN_FACE";
  } else if (primaryFace) {
    code = "UNKNOWN_FACE";
  }

  return {
    code,
    knownFace: Boolean(primaryFace?.known),
    unknownFace: Boolean(primaryFace && !primaryFace.known),
    primaryName: primaryFace?.known ? primaryFace.name : null,
    expression,
    expressionScore: round(primaryFace?.expression?.score ?? 0),
    maxFingers,
    totalFingers,
    wave,
    faceCount: state.faces.length,
    handCount: state.hands.length,
  };
}

function renderPayload() {
  dom.payloadPreview.textContent = JSON.stringify(buildPayload(), null, 2);
}

async function copyPayload() {
  try {
    await navigator.clipboard.writeText(JSON.stringify(buildPayload(), null, 2));
    log("Payload copied.");
  } catch {
    log("Clipboard permission was blocked.");
  }
}

function setStatus(element, text, tone = "", icon = "circle") {
  element.className = `status-pill ${tone}`.trim();
  element.innerHTML = `<i data-lucide="${icon}"></i> ${escapeHtml(text)}`;
  window.lucide?.createIcons();
}

function log(message) {
  dom.logOutput.value = message;
}

function addTimelineEvent(key, title, detail, tone = "", cooldownMs = 4200) {
  const now = performance.now();
  const last = state.eventCooldowns.get(key) ?? 0;

  if (cooldownMs && now - last < cooldownMs) {
    return;
  }

  state.eventCooldowns.set(key, now);
  state.timeline.unshift({
    title,
    detail,
    tone,
    time: new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  });
  state.timeline = state.timeline.slice(0, 30);
  renderTimeline();
}

function sampleQuality(face) {
  const frameArea = Math.max(1, dom.overlay.width * dom.overlay.height);
  const faceArea = face.box.width * face.box.height;
  const areaScore = (faceArea / frameArea) * 850;
  const expressionBonus = face.expression.score > 0.55 ? 8 : 0;
  return Math.round(clamp(areaScore + expressionBonus, 0, 100));
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function waitForGlobal(name, timeoutMs = 25000) {
  const started = performance.now();

  return new Promise((resolve, reject) => {
    const tick = () => {
      if (window[name]) {
        resolve(window[name]);
        return;
      }

      if (performance.now() - started > timeoutMs) {
        reject(new Error(`${name} could not be loaded from the CDN.`));
        return;
      }

      requestAnimationFrame(tick);
    };

    tick();
  });
}

function round(value) {
  return Math.round((value || 0) * 1000) / 1000;
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[char],
  );
}
