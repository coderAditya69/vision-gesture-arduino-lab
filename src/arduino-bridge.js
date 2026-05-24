export class ArduinoBridge extends EventTarget {
  constructor() {
    super();
    this.port = null;
    this.writer = null;
    this.encoder = new TextEncoder();
  }

  get available() {
    return Boolean(navigator.serial && window.isSecureContext);
  }

  get connected() {
    return Boolean(this.port && this.writer);
  }

  async connect(baudRate = 115200) {
    if (!this.available) {
      throw new Error("Web Serial requires Chrome or Edge on localhost or HTTPS.");
    }

    this.port = await navigator.serial.requestPort();
    await this.port.open({ baudRate });
    this.writer = this.port.writable.getWriter();
    this.dispatchEvent(new CustomEvent("connected", { detail: { baudRate } }));
  }

  async disconnect() {
    if (this.writer) {
      await this.writer.close();
      this.writer.releaseLock();
      this.writer = null;
    }

    if (this.port) {
      await this.port.close();
      this.port = null;
    }

    this.dispatchEvent(new Event("disconnected"));
  }

  async send(payload) {
    if (!this.connected) {
      return false;
    }

    const line = `${JSON.stringify(payload)}\n`;
    await this.writer.write(this.encoder.encode(line));
    this.dispatchEvent(new CustomEvent("sent", { detail: payload }));
    return true;
  }
}
