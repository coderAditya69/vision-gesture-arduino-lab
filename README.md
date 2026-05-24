# Vision Gesture Arduino Lab

A standalone browser app for:

- Storing many known faces with names in IndexedDB.
- Recognizing enrolled faces from the webcam.
- Showing facial expression probabilities.
- Detecting hands, raised finger count, and wave direction.
- Streaming compact JSON events to future Arduino projects through Web Serial.
- Burst-enrolling multiple face samples for stronger recognition.
- Saving camera snapshots with the live overlay.
- Logging notable session events such as known faces, unknown faces, expressions, waves, and finger counts.
- Switching between compact and detailed payload modes.

## Run

Open `serve.cmd`, then visit:

```text
http://localhost:5173
```

The app loads `face-api.js` and MediaPipe Hands models from CDNs, so the first load needs internet access. Camera access and Web Serial work best from `localhost` in Chrome or Edge.

## Accuracy Notes

- Face recognition uses SSD MobileNet face detection, 68-point landmarks, 128D face descriptors, and expression classification from `face-api.js`.
- Store several samples per person from different angles and lighting. The app keeps up to 30 descriptors per person to improve matching while staying fast.
- The `Match` slider controls recognition strictness. Lower values reduce false matches; higher values recognize more loosely.
- The `Face` slider controls detection strictness. Higher values reduce weak detections.
- Hand finger count uses MediaPipe Hands landmarks plus joint-angle checks, which is usually more stable than only comparing fingertip height.

## Arduino Payload

When `Stream JSON` is enabled and a serial device is connected, each line sent to Arduino looks like:

```json
{
  "type": "vision-frame",
  "at": "2026-05-16T10:00:00.000Z",
  "mode": "compact",
  "signals": {
    "code": "WAVE_LEFT",
    "knownFace": true,
    "unknownFace": false,
    "primaryName": "Alex",
    "expression": "happy",
    "expressionScore": 0.91,
    "maxFingers": 5,
    "totalFingers": 5,
    "wave": "left",
    "faceCount": 1,
    "handCount": 1
  },
  "faces": [
    {
      "name": "Alex",
      "known": true,
      "confidence": 0.84,
      "expression": "happy",
      "expressionScore": 0.91
    }
  ],
  "hands": [
    {
      "label": "Right",
      "fingers": 5,
      "extended": ["thumb", "index", "middle", "ring", "pinky"],
      "wave": "left"
    }
  ]
}
```

Use newline-delimited JSON on the Arduino side. The example sketch in `arduino/vision_serial_example/vision_serial_example.ino` shows the expected serial loop.

`signals.code` is the easiest field for Arduino projects. Possible values include `IDLE`, `KNOWN_FACE`, `UNKNOWN_FACE`, `FINGERS_1` through `FINGERS_5`, and `WAVE_LEFT`, `WAVE_RIGHT`, `WAVE_UP`, or `WAVE_DOWN`.
