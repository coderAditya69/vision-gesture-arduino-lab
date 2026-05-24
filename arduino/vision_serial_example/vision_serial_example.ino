/*
  Vision Gesture Arduino Lab serial starter.

  Install ArduinoJson from Library Manager before uploading:
  https://arduinojson.org/

  The browser sends one JSON object per line over Web Serial.
*/

#include <ArduinoJson.h>

StaticJsonDocument<1024> doc;

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  if (!Serial.available()) {
    return;
  }

  String line = Serial.readStringUntil('\n');
  DeserializationError error = deserializeJson(doc, line);

  if (error) {
    return;
  }

  const char* type = doc["type"] | "";

  if (strcmp(type, "ping") == 0) {
    digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
    Serial.println("{\"type\":\"pong\"}");
    return;
  }

  if (strcmp(type, "vision-frame") == 0) {
    const char* code = doc["signals"]["code"] | "IDLE";
    int fingers = doc["signals"]["maxFingers"] | 0;
    bool knownFace = doc["signals"]["knownFace"] | false;

    if (strcmp(code, "WAVE_LEFT") == 0 || strcmp(code, "WAVE_RIGHT") == 0) {
      blinkFast();
      return;
    }

    digitalWrite(LED_BUILTIN, knownFace || fingers >= 5 ? HIGH : LOW);
  }
}

void blinkFast() {
  for (int i = 0; i < 3; i++) {
    digitalWrite(LED_BUILTIN, HIGH);
    delay(80);
    digitalWrite(LED_BUILTIN, LOW);
    delay(80);
  }
}
