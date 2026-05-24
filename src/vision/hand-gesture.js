const HAND_MODEL_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/hands";
const FINGER_NAMES = ["thumb", "index", "middle", "ring", "pinky"];

const fingerJoints = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};

export const handConnections = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));

const angle = (a, b, c) => {
  const ab = { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) };
  const cb = { x: c.x - b.x, y: c.y - b.y, z: (c.z ?? 0) - (b.z ?? 0) };
  const dot = ab.x * cb.x + ab.y * cb.y + ab.z * cb.z;
  const mag = Math.hypot(ab.x, ab.y, ab.z) * Math.hypot(cb.x, cb.y, cb.z);
  return (Math.acos(Math.max(-1, Math.min(1, dot / (mag || 1)))) * 180) / Math.PI;
};

export class HandGestureEngine {
  constructor({ mirrored = true, onResults } = {}) {
    this.mirrored = mirrored;
    this.onResults = onResults;
    this.hands = null;
    this.history = new Map();
    this.lastWaveAt = new Map();
  }

  async load() {
    if (!window.Hands) {
      throw new Error("MediaPipe Hands did not load.");
    }

    this.hands = new window.Hands({
      locateFile: (file) => `${HAND_MODEL_CDN}/${file}`,
    });

    this.hands.setOptions({
      selfieMode: this.mirrored,
      maxNumHands: 2,
      modelComplexity: 1,
      minDetectionConfidence: 0.72,
      minTrackingConfidence: 0.72,
    });

    this.hands.onResults((results) => {
      const hands = this.analyze(results);
      this.onResults?.({ raw: results, hands });
    });
  }

  async send(video) {
    if (!this.hands) {
      return;
    }

    await this.hands.send({ image: video });
  }

  setMirrored(value) {
    this.mirrored = Boolean(value);
    this.hands?.setOptions({ selfieMode: this.mirrored });
  }

  analyze(results) {
    const landmarks = results.multiHandLandmarks ?? [];
    const handedness = results.multiHandedness ?? [];

    return landmarks.map((points, index) => {
      const label = extractHandLabel(handedness[index], index);
      const fingers = detectFingers(points);
      const wave = this.detectWave(label, points[0]);

      return {
        id: `${label}-${index}`,
        label,
        landmarks: points,
        fingerCount: fingers.filter(Boolean).length,
        fingers: Object.fromEntries(FINGER_NAMES.map((name, fingerIndex) => [name, fingers[fingerIndex]])),
        extendedFingers: FINGER_NAMES.filter((_, fingerIndex) => fingers[fingerIndex]),
        wave,
      };
    });
  }

  detectWave(label, wrist) {
    const now = performance.now();
    const key = label;
    const x = this.mirrored ? 1 - wrist.x : wrist.x;
    const y = wrist.y;
    const history = (this.history.get(key) ?? []).filter((point) => now - point.t < 1200);
    history.push({ x, y, t: now });
    this.history.set(key, history);

    if (history.length < 5) {
      return null;
    }

    const oldest = history[0];
    const newest = history[history.length - 1];
    const dx = newest.x - oldest.x;
    const dy = newest.y - oldest.y;
    const cooldown = now - (this.lastWaveAt.get(key) ?? 0);
    const horizontal = Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 0.12;
    const vertical = Math.abs(dy) > 0.14;

    if (cooldown < 850) {
      return null;
    }

    if (horizontal) {
      const direction = dx > 0 ? "right" : "left";
      this.lastWaveAt.set(key, now);
      return direction;
    }

    if (vertical) {
      const direction = dy > 0 ? "down" : "up";
      this.lastWaveAt.set(key, now);
      return direction;
    }

    return null;
  }
}

function detectFingers(points) {
  const wrist = points[0];

  return FINGER_NAMES.map((name) => {
    const [mcpIndex, pipIndex, dipIndex, tipIndex] = fingerJoints[name];
    const mcp = points[mcpIndex];
    const pip = points[pipIndex];
    const dip = points[dipIndex];
    const tip = points[tipIndex];

    if (name === "thumb") {
      const thumbAngle = angle(mcp, pip, tip);
      return thumbAngle > 135 && distance(wrist, tip) > distance(wrist, pip) * 1.08;
    }

    const straightness = angle(mcp, pip, tip);
    const tipAwayFromPalm = distance(wrist, tip) > distance(wrist, pip) * 1.08;
    const tipPastDip = distance(wrist, tip) > distance(wrist, dip);
    return straightness > 150 && tipAwayFromPalm && tipPastDip;
  });
}

function extractHandLabel(info, index) {
  const raw = info?.label ?? info?.classification?.[0]?.label ?? info?.categories?.[0]?.categoryName;
  return raw || `Hand ${index + 1}`;
}
