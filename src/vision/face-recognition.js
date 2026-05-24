const DEFAULT_MODEL_URL = "https://justadudewhohacks.github.io/face-api.js/models";

export class FaceRecognitionEngine {
  constructor({ modelUrl = DEFAULT_MODEL_URL, minConfidence = 0.58, threshold = 0.5 } = {}) {
    this.modelUrl = modelUrl;
    this.minConfidence = minConfidence;
    this.threshold = threshold;
    this.matcher = null;
    this.peopleById = new Map();
  }

  async load() {
    const { faceapi } = window;
    if (!faceapi) {
      throw new Error("face-api.js did not load.");
    }

    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(this.modelUrl),
      faceapi.nets.faceLandmark68Net.loadFromUri(this.modelUrl),
      faceapi.nets.faceRecognitionNet.loadFromUri(this.modelUrl),
      faceapi.nets.faceExpressionNet.loadFromUri(this.modelUrl),
    ]);
  }

  setMinConfidence(value) {
    this.minConfidence = Number(value);
  }

  setThreshold(value) {
    this.threshold = Number(value);
    this.rebuildMatcher([...this.peopleById.values()]);
  }

  rebuildMatcher(people) {
    const { faceapi } = window;
    this.peopleById = new Map(people.map((person) => [person.id, person]));

    const labeled = people
      .filter((person) => Array.isArray(person.descriptors) && person.descriptors.length)
      .map(
        (person) =>
          new faceapi.LabeledFaceDescriptors(
            person.id,
            person.descriptors.map((descriptor) => new Float32Array(descriptor)),
          ),
      );

    this.matcher = labeled.length ? new faceapi.FaceMatcher(labeled, this.threshold) : null;
  }

  async detect(video) {
    const { faceapi } = window;
    const options = new faceapi.SsdMobilenetv1Options({
      minConfidence: this.minConfidence,
      maxResults: 8,
    });

    return faceapi.detectAllFaces(video, options).withFaceLandmarks().withFaceDescriptors().withFaceExpressions();
  }

  recognize(detections) {
    return detections.map((detection) => {
      const match = this.matcher?.findBestMatch(detection.descriptor);
      const person = match && match.label !== "unknown" ? this.peopleById.get(match.label) : null;
      const expression = topExpression(detection.expressions);
      const distance = match?.distance ?? null;

      return {
        id: person?.id ?? null,
        name: person?.name ?? "Unknown",
        known: Boolean(person),
        distance,
        confidence: distance === null ? 0 : Math.max(0, Math.min(1, 1 - distance / this.threshold)),
        box: detection.detection.box,
        descriptor: Array.from(detection.descriptor),
        expressions: detection.expressions,
        expression,
      };
    });
  }
}

export function topExpression(expressions = {}) {
  const sorted = Object.entries(expressions).sort((a, b) => b[1] - a[1]);
  const [label = "neutral", score = 0] = sorted[0] ?? [];
  return { label, score };
}
